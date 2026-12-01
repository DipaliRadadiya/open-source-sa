<?php

use App\Models\ActivityLog;
use App\Models\Application;
use App\Models\Cronjob;
use App\Models\SystemUser;
use App\Models\User;
use App\Services\Server\Applications\ApplicationArtifacts;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Process;

/*
 * Deleting a site removes every cron job linked to it: the one the panel created
 * (Nextcloud's and Moodle's background job) and the ones made from the site's own
 * Cron Jobs screen. Left behind, they run the deleted site's command and fail
 * every tick. Server-level jobs, not linked to a site, stay.
 */

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();

    $this->su = SystemUser::create(['username' => 'ncuser', 'home_path' => '/home/ncuser', 'shell' => '/bin/bash', 'sudo' => false]);

    $this->site = Application::forceCreate([
        'system_user_id' => $this->su->id, 'name' => 'Files', 'slug' => 'files', 'domain' => 'cloud.example.com',
        'site_type' => 'nextcloud', 'serving_profile' => 'php', 'php_version' => '8.4', 'web_root' => '/',
        'status' => 'active',
    ]);

    $this->logDir = rtrim((string) config('server.cronjob_log_dir'), '/');

    $this->job = fn (array $attributes) => Cronjob::create(array_merge([
        'username' => 'ncuser', 'system_user_id' => $this->su->id, 'application_id' => $this->site->id,
        'expression' => '*/5 * * * *',
    ], $attributes));
});

it('removes the panel\'s own job for the site: file, log and row', function () {
    Process::fake();
    $owned = ($this->job)(['name' => 'Files background jobs #'.$this->site->id, 'slug' => 'files-bg',
        'command' => '/usr/bin/php8.4 -f /home/ncuser/files/public_html/cron.php', 'application_owned' => true]);

    app(ApplicationArtifacts::class)->remove($this->site);

    Process::assertRan(fn ($p) => $p->command === ['rm', '-f', '/etc/cron.d/files-bg']);
    Process::assertRan(fn ($p) => $p->command === ['rm', '-f', "{$this->logDir}/files-bg.log"]);
    expect(Cronjob::find($owned->id))->toBeNull()
        ->and(ActivityLog::where('type', 'cronjob')->where('action', 'deleted')->exists())->toBeTrue();
});

it('removes a job the user added to the site too: it would only fail once the site is gone', function () {
    Process::fake();
    $mine = ($this->job)(['name' => 'My sync', 'slug' => 'my-sync',
        'command' => '/usr/bin/php8.4 -f /home/ncuser/files/public_html/cron.php']);

    app(ApplicationArtifacts::class)->remove($this->site);

    Process::assertRan(fn ($p) => $p->command === ['rm', '-f', '/etc/cron.d/my-sync']);
    expect(Cronjob::find($mine->id))->toBeNull();
});

it('leaves a server-level job alone, even one naming the site\'s files', function () {
    Process::fake();
    $server = ($this->job)(['name' => 'Server task', 'slug' => 'server-task', 'application_id' => null,
        'command' => '/usr/bin/php8.4 -f /home/ncuser/files/public_html/cron.php']);

    app(ApplicationArtifacts::class)->remove($this->site);

    Process::assertNotRan(fn ($p) => in_array('/etc/cron.d/server-task', $p->command, true));
    expect(Cronjob::find($server->id))->not->toBeNull();
});

it('removes the site\'s jobs whether or not its files are deleted', function (bool $removeFiles) {
    Process::fake();
    $mine = ($this->job)(['name' => 'My sync', 'slug' => 'my-sync', 'command' => 'echo hi']);

    $this->actingAs($this->admin)
        ->deleteJson("/api/applications/{$this->site->id}", ['remove_files' => $removeFiles])
        ->assertSuccessful();

    expect(Cronjob::find($mine->id))->toBeNull();
})->with([false, true]);

it('leaves another site\'s own job alone', function () {
    Process::fake();
    $other = Application::forceCreate([
        'system_user_id' => $this->su->id, 'name' => 'Other', 'slug' => 'other', 'domain' => 'other.example.com',
        'site_type' => 'nextcloud', 'serving_profile' => 'php', 'php_version' => '8.4', 'web_root' => '/',
        'status' => 'active',
    ]);
    $theirs = ($this->job)(['name' => 'Other background jobs #'.$other->id, 'slug' => 'other-bg',
        'application_id' => $other->id, 'command' => '/usr/bin/php8.4 -f /home/ncuser/other/public_html/cron.php',
        'application_owned' => true]);

    app(ApplicationArtifacts::class)->remove($this->site);

    expect(Cronjob::find($theirs->id))->not->toBeNull();
});

it('does it through the delete endpoint, before the record goes', function () {
    Process::fake();
    $owned = ($this->job)(['name' => 'Files background jobs #'.$this->site->id, 'slug' => 'files-bg',
        'command' => '/usr/bin/php8.4 -f /home/ncuser/files/public_html/cron.php', 'application_owned' => true]);

    $this->actingAs($this->admin)->deleteJson("/api/applications/{$this->site->id}")->assertSuccessful();

    expect(Cronjob::find($owned->id))->toBeNull();
});

it('hands the job to the user once they edit its command', function () {
    Process::fake();
    $owned = ($this->job)(['name' => 'Files background jobs #'.$this->site->id, 'slug' => 'files-bg',
        'command' => '/usr/bin/php8.4 -f /home/ncuser/files/public_html/cron.php', 'application_owned' => true]);

    $this->actingAs($this->admin)->putJson("/api/cronjobs/{$owned->id}", [
        'command' => '/usr/bin/php8.4 -f /home/ncuser/files/public_html/cron.php --verbose',
    ])->assertOk();

    expect($owned->fresh()->application_owned)->toBeFalse();
});

it('cannot be marked as the panel\'s through the API', function () {
    Process::fake();

    $this->actingAs($this->admin)->postJson('/api/cronjobs', [
        'name' => 'Sneaky', 'system_user_id' => $this->su->id, 'application_id' => $this->site->id,
        'command' => 'echo hi', 'expression' => '* * * * *', 'application_owned' => true,
    ])->assertCreated();

    expect(Cronjob::where('name', 'Sneaky')->sole()->application_owned)->toBeFalse();
});
