<?php

use App\Contracts\DatabaseEngine;
use App\Enums\BackupStatus;
use App\Enums\BackupType;
use App\Enums\RestoreStatus;
use App\Models\Application;
use App\Models\Backup;
use App\Models\BackupTarget;
use App\Models\Database;
use App\Models\Restore;
use App\Models\StorageDestination;
use App\Models\SystemUser;
use App\Services\Server\Backups\BackupRunner;
use App\Services\Server\Backups\BackupScope;
use App\Services\Server\Backups\Storage\DestinationDisk;
use App\Services\Server\Backups\Storage\StorageDriverFactory;
use App\Services\Server\Databases\DatabaseManager;
use App\Services\Server\Disk\SizeEstimate;
use App\Services\Server\Restores\RestoreRunner;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/*
 * The safety copy taken before a restore must hold everything the restore replaces.
 *
 * It used to follow the backup settings of that moment. Restoring an older full backup after the
 * site was switched to "database only" replaced the files with no copy of them, and Undo then
 * reported the site as it was before. tar, mv and find really run here: only the storage and the
 * database engine are stand-ins, so "Undo puts it back" is checked on files.
 */
beforeEach(function () {
    $this->disk = Storage::fake('destination');
    $this->app->bind(DestinationDisk::class, fn () => new DestinationDisk(
        app(StorageDriverFactory::class),
        fn (array $config) => $this->disk,
    ));

    $this->home = sys_get_temp_dir().'/sv-safety-scope-'.Str::random(8);
    $this->siteRoot = $this->home.'/shop/public_html';
    File::makeDirectory($this->siteRoot.'/uploads', 0755, true);

    $user = SystemUser::create(['username' => 'shopowner', 'home_path' => $this->home]);
    $this->application = Application::forceCreate([
        'system_user_id' => $user->id, 'name' => 'Shop', 'slug' => 'shop', 'domain' => 'shop.test',
        'site_type' => 'php', 'serving_profile' => 'php', 'status' => 'active', 'web_root' => '/',
    ]);

    $destination = StorageDestination::create([
        'name' => 'Backups', 'provider' => 's3',
        'config' => ['endpoint' => '', 'region' => 'us-east-1', 'bucket' => 'b', 'access_key' => 'k', 'secret_key' => 's'],
    ]);
    $this->schedule = BackupTarget::create([
        'application_id' => $this->application->id, 'storage_destination_id' => $destination->id,
        'type' => 'full', 'retention_count' => 5, 'enabled' => true, 'frequency' => 'daily',
    ]);

    // The site's databases, by name, as the server would hold them.
    $this->live = new ArrayObject;
    foreach (['shop', 'shop_logs'] as $name) {
        Database::create([
            'application_id' => $this->application->id, 'name' => $name, 'engine' => 'mysql',
            'charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci',
        ]);
    }

    $engine = Mockery::mock(DatabaseEngine::class);
    $engine->shouldIgnoreMissing();
    $engine->shouldReceive('dump')->andReturnUsing(function (string $name, string $path): void {
        file_put_contents($path, $this->live[$name]."\n-- Dump completed on 2026-12-21\n");
    });
    $engine->shouldReceive('dropDatabase')->andReturnUsing(function (string $name): void {
        unset($this->live[$name]);
    });
    $engine->shouldReceive('restore')->andReturnUsing(function (string $name, string $path): void {
        $this->live[$name] = strtok((string) file_get_contents($path), "\n");
    });
    $manager = Mockery::mock(DatabaseManager::class);
    $manager->shouldReceive('engine')->andReturn($engine);
    $manager->shouldReceive('driver')->andReturn('sql');
    $this->app->instance(DatabaseManager::class, $manager);
});

afterEach(fn () => File::deleteDirectory($this->home));

/** The site as it is on a given day: every part of it carries the day's name. */
function siteOn(string $day): void
{
    File::put(test()->siteRoot.'/index.php', $day);
    File::put(test()->siteRoot.'/uploads/photo.txt', $day);
    test()->live['shop'] = $day;
    test()->live['shop_logs'] = $day;
}

/** @return array<string, string|null> */
function siteNow(): array
{
    return [
        'page' => trim((string) @file_get_contents(test()->siteRoot.'/index.php')),
        'upload' => trim((string) @file_get_contents(test()->siteRoot.'/uploads/photo.txt')),
        'shop' => test()->live['shop'] ?? null,
        'shop_logs' => test()->live['shop_logs'] ?? null,
    ];
}

function takeBackup(): Backup
{
    $backup = app(BackupRunner::class)->run(test()->schedule->fresh());
    expect($backup->status)->toBe(BackupStatus::Verified);

    return $backup;
}

function restoreIt(Backup $backup, string $type): Restore
{
    $restore = app(RestoreRunner::class)->run(Restore::create([
        'backup_id' => $backup->id, 'application_id' => test()->application->id, 'type' => $type,
        'status' => RestoreStatus::Pending, 'reference' => (string) Str::uuid(),
    ]));
    expect($restore->status)->toBe(RestoreStatus::Succeeded);

    return $restore;
}

it('brings everything back with Undo after the settings were narrowed', function (string $narrowedTo) {
    siteOn('monday');
    $monday = takeBackup();

    $this->schedule->update(['type' => $narrowedTo]);
    siteOn('wednesday');

    $restore = restoreIt($monday, 'full');
    expect(array_unique(siteNow()))->toBe(['page' => 'monday']);

    $safety = Backup::findOrFail($restore->safety_backup_id);
    expect($safety->type)->toBe(BackupType::Full)->and($safety->is_safety)->toBeTrue();

    restoreIt($safety, 'full');
    expect(array_unique(siteNow()))->toBe(['page' => 'wednesday'])
        // What the schedule backs up stays the user's choice.
        ->and($this->schedule->fresh()->type->value)->toBe($narrowedTo);
})->with(['database only' => 'database', 'files only' => 'filesystem']);

it('copies the files when only they are restored, though the schedule keeps just the database', function () {
    siteOn('monday');
    $monday = takeBackup();
    $this->schedule->update(['type' => 'database']);
    siteOn('wednesday');

    $restore = restoreIt($monday, 'filesystem');
    expect(siteNow())->toMatchArray(['page' => 'monday', 'shop' => 'wednesday']);

    restoreIt(Backup::findOrFail($restore->safety_backup_id), 'filesystem');
    expect(siteNow()['page'])->toBe('wednesday');
});

it('copies a folder and a database that were excluded only after the backup was made', function () {
    siteOn('monday');
    $monday = takeBackup();

    $this->schedule->update(['file_excludes' => ['/uploads'], 'database_excludes' => ['shop_logs']]);
    siteOn('wednesday');

    $restore = restoreIt($monday, 'full');
    expect(siteNow())->toMatchArray(['upload' => 'monday', 'shop_logs' => 'monday']);

    restoreIt(Backup::findOrFail($restore->safety_backup_id), 'full');
    expect(array_unique(siteNow()))->toBe(['page' => 'wednesday']);
});

it('still leaves out what the restore does not touch', function () {
    $this->schedule->update(['file_excludes' => ['uploads'], 'database_excludes' => ['shop_logs']]);
    siteOn('monday');
    $monday = takeBackup();
    siteOn('wednesday');

    $restore = restoreIt($monday, 'full');
    $safety = Backup::findOrFail($restore->safety_backup_id);

    // The restore kept the live folder and database, so copying them again would only cost disk.
    expect(siteNow())->toMatchArray(['page' => 'monday', 'upload' => 'wednesday', 'shop_logs' => 'wednesday'])
        ->and($safety->manifest['file_excludes'])->toBe(['uploads'])
        ->and(array_column($safety->manifest['databases'], 'name'))->toBe(['shop']);

    restoreIt($safety, 'full');
    expect(array_unique(siteNow()))->toBe(['page' => 'wednesday']);
});

it('covers what is replaced without dropping what the schedule covers', function (string $schedule, string $restored, string $copied) {
    $this->schedule->update(['type' => $schedule]);
    $backup = new Backup(['manifest' => []]);

    $scope = BackupScope::beforeRestore($this->schedule->fresh(), $backup, BackupType::from($restored));

    expect($scope->type->value)->toBe($copied);
})->with([
    'the same type' => ['database', 'database', 'database'],
    'a schedule that covers more' => ['full', 'database', 'full'],
    'files over a database schedule' => ['database', 'filesystem', 'full'],
    'a full restore over a files schedule' => ['filesystem', 'full', 'full'],
    'a container whose schedule keeps only its configuration' => ['config', 'volumes', 'volumes_config'],
    'a container whose schedule keeps only its volumes' => ['volumes', 'volumes_config', 'volumes_config'],
    'a container that already keeps both' => ['volumes_config', 'config', 'volumes_config'],
]);

it('copies every database when an old backup does not say which ones it holds', function () {
    $this->schedule->update(['database_excludes' => ['shop_logs']]);

    $scope = BackupScope::beforeRestore($this->schedule->fresh(), new Backup(['manifest' => ['key' => 'x']]), BackupType::Full);

    expect($scope->databaseExcludes)->toBe([]);
});

describe('the disk space check', function () {
    beforeEach(function () {
        $this->application->forceFill(['directory_size_bytes' => 900])->save();
        $this->application->databases()->where('name', 'shop')->update(['size_bytes' => 100]);
        $this->sizes = app(SizeEstimate::class);
    });

    /** A finished backup of the schedule, of a given stored size. */
    function finished(string $type, int $bytes, array $excluded = [], bool $isSafety = false): Backup
    {
        return Backup::create([
            'backup_target_id' => test()->schedule->id, 'application_id' => test()->application->id,
            'storage_destination_id' => test()->schedule->storage_destination_id,
            'type' => $type, 'status' => BackupStatus::Verified, 'size_bytes' => $bytes, 'is_safety' => $isSafety,
            'manifest' => ['file_excludes' => $excluded, 'databases' => [['name' => 'shop'], ['name' => 'shop_logs']]],
        ]);
    }

    it('counts what a wider copy adds, not only the last small backup', function () {
        $this->schedule->update(['type' => 'database']);
        finished('database', 7);

        $copy = BackupScope::beforeRestore($this->schedule->fresh(), new Backup, BackupType::Full);

        // The database is in the last backup already; the files are what the copy adds.
        expect($this->sizes->backup($this->schedule->fresh(), $copy))->toBe(7 + 900);
    });

    it('takes the size of a backup that held as much, when there is one', function () {
        $full = finished('full', 400);
        $this->schedule->update(['type' => 'database']);
        finished('database', 7);

        // The download, what it unpacks to, and the safety copy.
        expect($this->sizes->restore($full, 'full', true))->toBe(400 + 1000 + 400)
            ->and($this->sizes->restore($full, 'full', false))->toBe(400 + 1000);
    });

    it('counts a folder the copy brings back in, though the schedule leaves it out', function () {
        $this->schedule->update(['file_excludes' => ['uploads']]);
        finished('full', 50, ['uploads']);

        $copy = BackupScope::beforeRestore($this->schedule->fresh(), new Backup(['manifest' => ['file_excludes' => []]]), BackupType::Filesystem);

        expect($copy->fileExcludes)->toBe([])
            ->and($this->sizes->backup($this->schedule->fresh(), $copy))->toBe(50 + 900);
    });

    it('does not count the whole site again when only the database is added', function () {
        $this->schedule->update(['type' => 'filesystem']);
        finished('filesystem', 60);

        $copy = BackupScope::beforeRestore($this->schedule->fresh(), new Backup, BackupType::Database);

        expect($this->sizes->backup($this->schedule->fresh(), $copy))->toBe(60 + 100);
    });

    it('does not size the next scheduled backup by a large safety copy or an older type', function () {
        finished('full', 400);
        $this->schedule->update(['type' => 'database']);
        finished('database', 7);
        finished('full', 5000, isSafety: true);
        finished('database', 6000, isSafety: true);

        expect($this->sizes->backup($this->schedule->fresh()))->toBe(7);
    });
});
