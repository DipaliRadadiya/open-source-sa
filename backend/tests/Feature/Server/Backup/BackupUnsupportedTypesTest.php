<?php

use App\Jobs\RunBackup;
use App\Models\Application;
use App\Models\BackupTarget;
use App\Models\Database;
use App\Models\StorageDestination;
use App\Models\User;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Queue;

/*
 * phpMyAdmin and Adminer have no backups: their type leaves `app_backup` out of its features, so
 * their sidebar has no Backups screen. The backup API still listed them on the overview (counted
 * as "unprotected") and let a direct API call configure and run backups for them (Dipali,
 * 2026-12-03).
 */
beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->actingAs(User::factory()->admin()->create(), 'sanctum');

    $this->destination = StorageDestination::create([
        'name' => 'Offsite', 'provider' => 's3',
        'config' => ['endpoint' => '', 'region' => 'us-east-1', 'bucket' => 'backups', 'access_key' => 'k', 'secret_key' => 's'],
    ]);

    $this->site = Application::factory()->create(['name' => 'Blog', 'site_type' => 'wordpress', 'domain' => 'blog.example.test']);
    $this->pma = Application::factory()->create(['name' => 'PMA', 'site_type' => 'phpmyadmin', 'domain' => 'pma.example.test']);
    $this->adminer = Application::factory()->create(['name' => 'Adminer', 'site_type' => 'adminer', 'domain' => 'adminer.example.test']);
});

function unsupportedTarget(Application|Database $owner): BackupTarget
{
    return BackupTarget::create([
        $owner instanceof Database ? 'database_id' : 'application_id' => $owner->id,
        'storage_destination_id' => test()->destination->id,
        'type' => $owner instanceof Database ? 'database' : 'full',
        'retention_count' => 7, 'frequency' => 'daily', 'enabled' => true,
    ]);
}

it('leaves phpMyAdmin and Adminer out of the backup overview and its totals', function () {
    $response = $this->getJson('/api/backup-targets')->assertOk();

    expect(collect($response->json('backup_targets'))->pluck('application_name')->all())->toBe(['Blog'])
        ->and($response->json('meta.total'))->toBe(1)
        ->and($response->json('meta.unprotected'))->toBe(1)
        ->and($response->json('meta.matched'))->toBe(1);
});

it('does not count old settings of a type without backups as configured', function () {
    unsupportedTarget($this->pma);

    expect($this->getJson('/api/backup-targets')->assertOk()->json('meta.configured'))->toBe(0);
});

// Already true before this fix: CheckPermission 404s an `app_` route the site type lacks (Aug 2026).
// Kept so it stays true.
it('answers 404 on the backup screens of a type without backups', function (string $method, string $suffix) {
    foreach ([$this->pma, $this->adminer] as $app) {
        $this->json($method, "/api/applications/{$app->id}{$suffix}", $method === 'PUT' ? [
            'storage_destination_id' => $this->destination->id, 'type' => 'full', 'retention_count' => 7, 'frequency' => 'daily', 'enabled' => true,
        ] : [])->assertNotFound();
    }

    expect(BackupTarget::count())->toBe(0);
})->with([
    'settings' => ['GET', '/backup-target'],
    'save settings' => ['PUT', '/backup-target'],
    'run now' => ['POST', '/backups'],
    'list backups' => ['GET', '/backups'],
]);

it('still serves the backup screens of a site that has backups', function () {
    $this->getJson("/api/applications/{$this->site->id}/backup-target")->assertOk();
    $this->getJson("/api/applications/{$this->site->id}/backups")->assertOk();
    $this->putJson("/api/applications/{$this->site->id}/backup-target", [
        'storage_destination_id' => $this->destination->id, 'type' => 'full', 'retention_count' => 7, 'frequency' => 'daily', 'enabled' => true,
    ])->assertOk();
});

it('lets old settings of a type without backups be deleted', function () {
    unsupportedTarget($this->pma);

    $this->deleteJson("/api/applications/{$this->pma->id}/backup-target")->assertSuccessful();

    expect(BackupTarget::count())->toBe(0);
});

it('never runs old scheduled settings of a type without backups, and still runs the rest', function () {
    Queue::fake();
    $site = unsupportedTarget($this->site);
    $pma = unsupportedTarget($this->pma);
    $database = unsupportedTarget(Database::create(['name' => 'shop', 'engine' => 'mysql']));

    $this->artisan('backups:run-due')->assertSuccessful();

    $pushed = Queue::pushed(RunBackup::class)->map(fn (RunBackup $job) => $job->backupTargetId)->sort()->values()->all();

    expect($pushed)->toBe(collect([$site->id, $database->id])->sort()->values()->all())
        ->and($pushed)->not->toContain($pma->id);
});
