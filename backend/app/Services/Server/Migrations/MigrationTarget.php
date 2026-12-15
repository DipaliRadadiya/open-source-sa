<?php

namespace App\Services\Server\Migrations;

use App\Actions\Server\Database\CreateDatabase;
use App\Actions\Server\Database\DeleteDatabase;
use App\Actions\Server\SystemUser\DeleteSystemUser;
use App\Enums\ApplicationStatus;
use App\Enums\DomainType;
use App\Exceptions\Server\MigrationFailed;
use App\Jobs\RunSiteMigration;
use App\Models\Application;
use App\Models\ApplicationDomain;
use App\Models\Database;
use App\Models\SiteMigration;
use App\Models\SystemUser;
use App\Services\ActivityLogger;
use App\Services\Applications\ServingProfile;
use App\Services\Applications\SiteTypeManager;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\Applications\SlugConflict;
use App\Services\Server\Databases\DatabaseManager;
use App\Services\Server\Databases\DatabasePassword;
use App\Services\Server\Migrations\Checks\DatabaseCheck;
use App\Services\Server\SshKeyManager;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use phpseclib3\Crypt\EC;
use Throwable;

/**
 * Everything the TARGET panel does for a migration: create the empty site, pull the files and
 * the database, adapt them, and on cancel remove exactly what it created. It never writes to the
 * source; the only source-side change (maintenance) is the source panel's, through Central.
 *
 * Steps (Central drives them one by one; the heavy ones run on the queue, RunSiteMigration):
 *  1. create   — preflight again, then system user (new, or an existing one chosen on purpose),
 *                site (vhost from THIS server's driver, nothing installed), database + user with
 *                a fresh password, and the migration's own key pair.
 *  2. connect  — the source's SSH details and host keys; a listing proves they work.
 *  3. sync     — files (site stays live on the source), database, credentials, URLs, PHP
 *                settings ({@see MigrationPhpSettings}), cron jobs and workers switched off
 *                ({@see MigrationBackgroundJobs}). Repeatable.
 *  4. cutover  — only with a dump made while the source was in maintenance: final files, checksum
 *                verify (before any fixup), database, credentials, URLs, PHP settings, cron jobs
 *                and workers, the source's certificate when the domain stayed the same, and last
 *                the cron jobs and workers switched on; the migration is done.
 *  cancel      — stop a running copy, then remove what this migration created (its own cron jobs
 *                and workers included, by id).
 */
class MigrationTarget
{
    public function __construct(
        private MigrationPreflight $preflight,
        private SiteTypeManager $siteTypes,
        private ApplicationProvisioner $provisioner,
        private DatabaseManager $databases,
        private TransferChannel $channel,
        private DumpRewriter $rewriter,
        private ConfigFixups $fixups,
        private SshKeyManager $keys,
        private ActivityLogger $activity,
        private MigrationPhpSettings $phpSettings,
        private MigrationCertificate $certificates,
        private MigrationBackgroundJobs $backgroundJobs,
    ) {}

    /**
     * @param  array<string, mixed>  $data  the preflight body plus `source` (host, domain)
     */
    public function create(array $data): SiteMigration
    {
        // Again, here: things change between the wizard's preflight and this call.
        $this->preflight->run($data, starting: true);

        $type = $this->siteTypes->find((string) $data['site_type']);
        $key = EC::createKey('Ed25519');
        $uuid = (string) Str::uuid();
        $publicKey = $key->getPublicKey()->toString('OpenSSH', ['comment' => 'panel-migration-'.$uuid]);

        $migration = DB::transaction(function () use ($data, $type, $key, $uuid, $publicKey): SiteMigration {
            $created = $data['system_user']['mode'] === 'new';
            $username = (string) $data['system_user']['username'];

            $systemUser = $created
                ? SystemUser::create([
                    'username' => $username,
                    'home_path' => rtrim((string) config('server.home_base'), '/').'/'.$username,
                    'shell' => '/bin/bash',
                    'sudo' => false,
                    'ssh_access' => false,
                ])
                : SystemUser::query()->where('username', $username)->firstOrFail();

            $application = Application::forceCreate([
                'slug' => Application::uniqueSlug(
                    (string) $data['name'],
                    alsoTaken: fn (string $slug): bool => app(SlugConflict::class)->for($slug) !== null,
                ),
                'site_type' => $type->name(),
                'serving_profile' => ServingProfile::resolve($type, []),
                'status' => ApplicationStatus::Pending,
                'system_user_id' => $systemUser->id,
                'name' => $data['name'],
                'domain' => $data['domain'],
                'php_version' => $data['php_version'],
                'web_root' => $data['web_root'] ?? $type->defaultWebRoot() ?? '/',
            ]);

            $application->domains()->create([
                'domain' => $data['domain'],
                'type' => DomainType::Primary,
                'is_test' => ApplicationDomain::looksTemporary((string) $data['domain']),
            ]);

            foreach ((array) ($data['aliases'] ?? []) as $alias) {
                $application->domains()->create([
                    'domain' => $alias,
                    'type' => DomainType::Alias,
                    'is_test' => ApplicationDomain::looksTemporary((string) $alias),
                ]);
            }

            return SiteMigration::create([
                'uuid' => $uuid,
                'role' => SiteMigration::ROLE_TARGET,
                'status' => SiteMigration::CREATING,
                'step' => 'provisioning',
                'application_id' => $application->id,
                'system_user_id' => $systemUser->id,
                'created_system_user' => $created,
                // The source's cron jobs and workers are read from its facts file when copied.
                'request' => collect($data)->except(['source', 'cron_jobs', 'workers'])->all(),
                'source' => ['host' => $data['source']['host'], 'domain' => strtolower((string) ($data['source']['domain'] ?? ''))],
                'public_key' => $publicKey,
                'private_key' => $key->toString('OpenSSH'),
                'key_fingerprint' => $this->keys->fingerprint($publicKey),
            ]);
        });

        $this->log('info', 'created', $migration, ['name' => $data['name'], 'domain' => $data['domain'], 'system_user' => $data['system_user']]);

        RunSiteMigration::dispatch($migration->uuid, 'create')->onQueue('default');

        return $migration->fresh();
    }

    /**
     * Provision the empty site and its database (queued).
     */
    public function provision(SiteMigration $migration): void
    {
        $application = $migration->application()->with('systemUser')->firstOrFail();
        $request = (array) $migration->request;

        $this->provisioner->provision($application, skipInstaller: true);
        $this->checkCancelled($migration);

        if (is_array($request['database'] ?? null)) {
            $migration->update(['step' => 'creating_database']);
            $engine = app(DatabaseCheck::class)->targetEngine((string) $request['database']['engine']);

            if ($engine === null) {
                throw new MigrationFailed('db_engine_missing');
            }

            $database = app(CreateDatabase::class)->execute([
                'name' => $request['database']['name'],
                'engine' => $engine,
                'application_id' => $application->id,
                'charset' => 'utf8mb4',
                'create_user' => [
                    'username' => $request['database']['user'],
                    'password' => DatabasePassword::generate(32),
                    'connection_preference' => 'localhost',
                ],
            ]);

            $migration->update(['database_id' => $database->id]);
        }

        $migration->update(['status' => SiteMigration::CREATED, 'step' => null]);
        $this->log('info', 'site created', $migration);
    }

    /**
     * Store how to reach the source and prove it works (synchronous: a listing takes seconds).
     *
     * @param  array<string, mixed>  $data
     */
    public function connect(SiteMigration $migration, array $data): SiteMigration
    {
        if (! in_array($migration->status, [SiteMigration::CREATED, SiteMigration::CONNECTED, SiteMigration::SYNCED, SiteMigration::FAILED], true)
            || $migration->database_id === null && is_array($migration->request['database'] ?? null)) {
            throw MigrationFailed::conflict('wrong_state', ['status' => $migration->status]);
        }

        $migration->update([
            'source' => array_merge((array) $migration->source, [
                'host' => $data['host'],
                'ssh_port' => (int) $data['ssh_port'],
                'ssh_user' => $data['ssh_user'],
                'files_path' => $data['files_path'],
                'dump_path' => $data['dump_path'],
                'meta_path' => $data['meta_path'],
            ]),
            'host_keys' => implode("\n", $data['host_keys']),
        ]);

        try {
            $this->channel->test($migration);
        } catch (MigrationFailed $failure) {
            $this->log('warning', 'connection test failed', $migration, ['code' => $failure->failure, 'reference' => $failure->reference]);

            throw $failure;
        }

        $migration->update([
            'status' => $migration->synced_at !== null ? SiteMigration::SYNCED : SiteMigration::CONNECTED,
            'connected_at' => now(),
            'error_code' => null,
            'error_reference' => null,
        ]);

        $this->log('info', 'connected', $migration, ['host' => $data['host'], 'port' => (int) $data['ssh_port']]);

        return $migration->fresh();
    }

    /**
     * Queue a copy pass (`sync`) or the final one (`cutover`).
     */
    public function queue(SiteMigration $migration, string $step): SiteMigration
    {
        $allowed = $step === 'sync'
            ? [SiteMigration::CONNECTED, SiteMigration::SYNCED, SiteMigration::FAILED]
            : [SiteMigration::SYNCED, SiteMigration::FAILED];

        if (! in_array($migration->status, $allowed, true) || $migration->connected_at === null) {
            throw MigrationFailed::conflict('wrong_state', ['status' => $migration->status]);
        }

        if ($step === 'cutover' && $migration->synced_at === null) {
            throw MigrationFailed::conflict('not_synced');
        }

        $updated = SiteMigration::query()
            ->whereKey($migration->id)
            ->where('status', $migration->status)
            ->update([
                'status' => $step === 'sync' ? SiteMigration::SYNCING : SiteMigration::CUTTING_OVER,
                'step' => 'queued',
                'error_code' => null,
                'error_reference' => null,
                'error_params' => null,
                'warnings' => null,
                'updated_at' => now(),
            ]);

        // Two calls at once: only one moves the row.
        if ($updated === 0) {
            throw MigrationFailed::conflict('wrong_state', ['status' => $migration->fresh()->status]);
        }

        RunSiteMigration::dispatch($migration->uuid, $step)->onQueue('default');

        return $migration->fresh();
    }

    /**
     * One copy pass (queued). `$final` is the cutover: it requires a frozen source and verifies
     * every file by checksum before anything is changed on purpose.
     */
    public function copy(SiteMigration $migration, bool $final): void
    {
        $application = $migration->application()->with('systemUser')->firstOrFail();
        $owner = $application->systemUser->username;
        $destination = $application->publicHtmlPath();

        // The facts first: on cutover a dump made while the site was live is refused before a
        // single file is copied.
        $migration->update(['step' => 'reading_source']);
        $facts = $this->channel->pullMeta($migration);

        if ($final && ($facts['frozen'] ?? false) !== true) {
            throw new MigrationFailed('source_not_frozen');
        }

        $dump = $this->channel->pullDump($migration, $facts);

        $this->checkCancelled($migration);
        $migration->update(['step' => 'copying_files']);
        $this->channel->pullFiles($migration, $destination, $owner);
        $this->checkCancelled($migration);

        if ($final) {
            $migration->update(['step' => 'verifying_files']);
            $differences = $this->channel->differences($migration, $destination, $owner);

            if ($differences > 0) {
                throw new MigrationFailed('verify_failed', ['count' => $differences]);
            }
        }

        $database = $migration->database()->with('users')->first();

        if ($database !== null) {
            if ($dump === null) {
                throw new MigrationFailed('source_dump_missing');
            }

            $migration->update(['step' => 'importing_database']);
            $this->import($migration, $database, $dump, (string) $facts['database']['engine']);
            $this->checkCancelled($migration);
        }

        $migration->update(['step' => 'updating_config']);
        $migration->warnings = null;
        $this->fixups->apply($migration, $application, $database, $facts);

        // Another web server: say what changed, and keep WordPress's pretty links working.
        app(MigrationWebServer::class)->afterCopy($migration, $application, $facts, $database !== null);

        // Every pass, from the facts of that pass: the copy runs with the source's limits while
        // it is tested, and the warnings describe the latest pass.
        $migration->update(['step' => 'applying_php_settings']);
        $this->phpSettings->apply($migration, $application, $facts);

        // Cron jobs and workers, switched off: a copy being tested must not send the emails or
        // work the queue a second time.
        $migration->update(['step' => 'copying_background_jobs']);
        $this->backgroundJobs->apply($migration, $application, $facts, $final);

        if ($application->status !== ApplicationStatus::Active) {
            $application->status = ApplicationStatus::Active;
            $application->save();
        }

        if ($final) {
            // Last, once the site is complete: the upload rewrites the vhost and, for WordPress,
            // the address to https. Only when the site kept the source's domain.
            $migration->update(['step' => 'installing_certificate']);
            $this->certificates->import($migration, $application->fresh(['systemUser', 'domains', 'certificate']), $facts, $this->channel);
            $migration->save();

            // The very last step: from here on the copy is the site, and its cron jobs and workers
            // run. The source's own keep running (the panel never pauses the old site); a warning
            // says so.
            $migration->update(['step' => 'enabling_background_jobs']);
            $this->backgroundJobs->enable($migration, $facts);
        }

        $migration->update([
            'status' => $final ? SiteMigration::COMPLETED : SiteMigration::SYNCED,
            'step' => null,
            'synced_at' => now(),
            'finished_at' => $final ? now() : null,
        ]);

        if ($final) {
            // The key opens the source; nothing needs it any more.
            $this->channel->forget($migration);
            $migration->update(['private_key' => null]);
            $this->activity->log('application.migrated', $application, ['name' => $application->name, 'source' => $migration->source['host'] ?? null]);
        } else {
            @unlink($this->channel->directory($migration).'/db.sql');
        }

        $this->log('info', $final ? 'cutover complete' : 'sync complete', $migration, ['database' => $database?->name]);
    }

    /**
     * Replace the copy's database with the dump: dropped and created again (grants survive a drop
     * in MySQL and MariaDB), then imported as the site's own database user with client commands
     * off (`importAs`), never as the admin.
     */
    private function import(SiteMigration $migration, Database $database, string $dump, string $sourceEngine): void
    {
        $fixed = $dump.'.import.sql';
        $engine = $this->databases->engine($database->engine);
        $user = $database->users->first();

        try {
            $stats = $this->rewriter->rewrite($dump, $fixed, $sourceEngine, $database->engine);
            $this->log('info', 'dump adapted', $migration, ['from' => $sourceEngine, 'to' => $database->engine, 'lines' => $stats['lines'], 'changed' => $stats['changed']]);

            $engine->dropDatabase($database->name);
            $engine->createDatabase($database->name, $database->charset, $database->collation);

            try {
                $engine->importAs($database->name, $fixed, (string) $user->username, (string) $user->password);
            } catch (Throwable $failure) {
                throw new MigrationFailed('db_import_failed', [], property_exists($failure, 'reference') ? (string) $failure->reference : null);
            }
        } finally {
            @unlink($fixed);
        }
    }

    /**
     * Ask for a cancel: a running copy is stopped (its job then removes everything), an idle one
     * is removed right away (queued).
     */
    public function cancel(SiteMigration $migration): SiteMigration
    {
        if ($migration->status === SiteMigration::COMPLETED) {
            // The moved site is a real site now; deleting it is the Delete Site button's job.
            throw MigrationFailed::conflict('already_completed');
        }

        if (in_array($migration->status, [SiteMigration::CANCELLED, SiteMigration::CANCELLING], true)) {
            return $migration;
        }

        $running = in_array($migration->status, [SiteMigration::SYNCING, SiteMigration::CUTTING_OVER, SiteMigration::CREATING], true);
        // A job that died (time limit, worker restart) would never notice the flag.
        $stale = $running && $migration->updated_at?->lt(now()->subSeconds(RunSiteMigration::TIMEOUT + 300));

        $migration->update(['cancel_requested_at' => now(), 'status' => SiteMigration::CANCELLING]);
        $this->log('info', 'cancel requested', $migration, ['while' => $running ? 'running' : 'idle']);

        if ($running && ! $stale) {
            $this->channel->stop($migration);
        } else {
            RunSiteMigration::dispatch($migration->uuid, 'cancel')->onQueue('default');
        }

        return $migration->fresh();
    }

    /**
     * Remove what this migration created here — database, site (vhost, pool, folder) and the
     * system user if it made one and nothing else uses it — and its key. Never the source.
     */
    public function discard(SiteMigration $migration): void
    {
        $this->channel->stop($migration);

        // The cron jobs and workers it made, by id: never another site's, never one of the same name.
        $this->attempt($migration, 'discard_background_jobs', fn () => $this->backgroundJobs->discard($migration));

        $database = $migration->database()->with('users')->first();

        if ($database !== null) {
            $this->attempt($migration, 'discard_database', fn () => app(DeleteDatabase::class)->execute($database));
        }

        $application = $migration->application()->with('systemUser')->first();

        if ($application !== null) {
            // Databases made for it outside the migration's own record (none expected) go too: the
            // site is the migration's alone.
            foreach (Database::where('application_id', $application->id)->with('users')->get() as $other) {
                $this->attempt($migration, 'discard_database', fn () => app(DeleteDatabase::class)->execute($other));
            }

            $this->attempt($migration, 'discard_site', fn () => $this->provisioner->deprovision(
                $application,
                removeFiles: filled($application->slug) && $application->systemUser !== null,
            ));

            $application->domains()->delete();
            $application->delete();
        }

        $systemUser = $migration->systemUser()->first();

        if ($migration->created_system_user && $systemUser !== null && ! $systemUser->applications()->exists()) {
            $this->attempt($migration, 'discard_system_user', fn () => app(DeleteSystemUser::class)->execute($systemUser, endSessions: true));
        }

        $this->channel->forget($migration);

        $migration->update([
            'status' => SiteMigration::CANCELLED,
            'step' => null,
            'private_key' => null,
            'finished_at' => now(),
        ]);

        $this->log('info', 'cancelled; target cleaned up', $migration);
    }

    public function checkCancelled(SiteMigration $migration): void
    {
        if ($migration->fresh()?->cancel_requested_at !== null) {
            throw new MigrationFailed('cancelled');
        }
    }

    private function attempt(SiteMigration $migration, string $op, callable $work): void
    {
        try {
            $work();
        } catch (Throwable $failure) {
            // Cleanup goes on: one leftover is better than stopping with all of them.
            $this->log('warning', 'cleanup step failed', $migration, ['op' => $op, 'detail' => $failure->getMessage()]);
        }
    }

    public function log(string $level, string $message, SiteMigration $migration, array $context = []): void
    {
        Log::channel('server-ops')->{$level}("site migration: {$message}", array_merge([
            'feature' => 'site_migration',
            'role' => 'target',
            'migration' => $migration->uuid,
            'application' => $migration->application_id,
        ], $context));
    }
}
