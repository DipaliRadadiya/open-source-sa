<?php

use App\Enums\BackupStatus;
use App\Models\Application;
use App\Models\Backup;
use App\Models\BackupTarget;
use App\Models\Restore;
use App\Models\StorageDestination;
use App\Models\SystemUser;
use App\Services\Server\Applications\SiteRootLock;
use App\Services\Server\Backups\BackupRoot;
use App\Services\Server\Restores\RestoreContext;
use App\Services\Server\Restores\Steps\ExtractArchive;
use App\Services\Server\ServerOps;
use App\Services\Server\ServerOpsResult;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

/*
 * Which archive members a restore unpacks. tar exits 2 when a member pattern matches nothing, so
 * asking a volumes-only backup for a database dump it never had failed every such restore.
 */
beforeEach(function () {
    $this->tmp = sys_get_temp_dir().'/sv-extract-members-'.Str::random(8);
    File::makeDirectory($this->tmp, 0750, true);
    File::put("{$this->tmp}/backup.tar.gz", 'archive bytes');

    $user = SystemUser::create(['username' => 'owner', 'home_path' => "{$this->tmp}/home"]);
    $this->application = Application::forceCreate([
        'system_user_id' => $user->id, 'name' => 'Ghost', 'slug' => 'ghost',
        'domain' => 'ghost.test', 'site_type' => 'ghost', 'serving_profile' => 'docker',
        'status' => 'active', 'web_root' => '/',
    ]);
    $destination = StorageDestination::create([
        'name' => 'dest-'.Str::random(6), 'provider' => 's3',
        'config' => ['endpoint' => '', 'region' => 'us-east-1', 'bucket' => 'b', 'access_key' => 'k', 'secret_key' => 's'],
    ]);
    $this->target = BackupTarget::create([
        'application_id' => $this->application->id, 'storage_destination_id' => $destination->id,
        'type' => 'volumes', 'retention_count' => 2, 'frequency' => 'manual', 'enabled' => true,
    ]);
});

afterEach(function () {
    File::deleteDirectory($this->tmp);
});

/** The tar command the step ran for a restore of this type (state as arguments: `test()` does not resolve in a plain helper). */
function extractCommandFor(Application $application, BackupTarget $target, string $tmp, string $type): array
{
    $backup = Backup::create([
        'backup_target_id' => $target->id, 'application_id' => $application->id,
        'type' => $type, 'status' => BackupStatus::Verified->value,
        'manifest' => ['volumes' => [['name' => 'sv-app-1_data', 'file' => 'volumes/sv-app-1_data.tar']]],
    ]);
    $restore = Restore::create([
        'backup_id' => $backup->id, 'application_id' => $application->id,
        'type' => $type, 'status' => 'running',
    ]);
    $context = new RestoreContext($restore, $backup, $application, $tmp.'/work');
    $context->archivePath = $tmp.'/backup.tar.gz';

    $ran = [];
    $ops = Mockery::mock(ServerOps::class);
    $ops->shouldReceive('run')->andReturnUsing(function (array $command, array $ctx = []) use (&$ran) {
        $ran[] = ['op' => $ctx['op'] ?? '', 'command' => $command];

        return new ServerOpsResult(ok: true, reference: 'r', answered: true);
    });
    $roots = Mockery::mock(BackupRoot::class);
    $roots->shouldReceive('forBackup')->andReturn($tmp.'/home/ghost/public_html');
    $lock = Mockery::mock(SiteRootLock::class);
    $lock->shouldReceive('unlocked')->andReturnUsing(fn ($application, Closure $callback) => $callback());

    try {
        (new ExtractArchive($ops, $roots, $lock))->run($context);
    } catch (RuntimeException) {
        // A whole-archive restore then looks for the site directory the fake did not unpack.
    }

    return collect($ran)->firstWhere('op', 'restore_extract')['command'];
}

it('unpacks only the volumes for a volumes-only restore, never a database dump', function () {
    $command = extractCommandFor($this->application, $this->target, $this->tmp, 'volumes');

    expect($command)->toContain('volumes/*')
        ->and($command)->not->toContain('db-*.sql');
});

it('unpacks the whole archive when the restore needs the compose files', function () {
    $command = extractCommandFor($this->application, $this->target, $this->tmp, 'volumes_config');

    expect($command)->not->toContain('--wildcards')
        ->and($command)->not->toContain('db-*.sql');
});
