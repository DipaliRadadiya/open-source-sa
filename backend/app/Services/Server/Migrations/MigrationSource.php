<?php

namespace App\Services\Server\Migrations;

use App\Actions\Server\Application\DisableApplication;
use App\Actions\Server\Application\EnableApplication;
use App\Exceptions\Server\MigrationFailed;
use App\Models\Application;
use App\Models\Database;
use App\Models\SiteMigration;
use App\Services\Server\Applications\EngineVersionSupport;
use App\Services\Server\Applications\PanelDirectory;
use App\Services\Server\Databases\DatabaseManager;
use App\Services\Server\ServerOps;
use App\Services\Server\Settings\SecuritySettings;
use App\Services\Server\SshKeyManager;
use App\Support\ServerTimezone;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Everything the SOURCE panel does for a migration. It never changes the site itself, except
 * maintenance mode while Central cuts over (turned off again on revoke, if the migration turned it
 * on).
 *
 *  - authorize: one restricted line in the site owner's authorized_keys — read-only rsync of that
 *    one site folder (`rrsync -ro`), only from the target's address, with an expiry, no shell, no
 *    forwarding — and the host keys the target pins.
 *  - dump: a consistent database dump (`--single-transaction --routines --triggers`, password in a
 *    0600 defaults file) plus a small facts file, both in `.panel/migration/`, readable by the
 *    site owner only (root-owned, group = owner, 0640), so the restricted key can fetch them.
 *  - dump also exports the site's PHP settings, cron jobs and workers (facts file;
 *    {@see MigrationBackgroundJobs}) and its certificate with key (next to the dump, same
 *    protection; {@see MigrationCertificate}). None of them is changed here: the source's cron jobs
 *    and workers keep running after the move.
 *  - revoke: the line, the dump, the certificate and maintenance mode go; automatic at expiry too.
 */
class MigrationSource
{
    /** Where Debian/Ubuntu's rsync package installs the restricted-rsync helper. */
    public const RRSYNC = '/usr/bin/rrsync';

    public const MAX_MINUTES = 1440;

    private const HOST_KEYS = [
        '/etc/ssh/ssh_host_ed25519_key.pub',
        '/etc/ssh/ssh_host_ecdsa_key.pub',
        '/etc/ssh/ssh_host_rsa_key.pub',
    ];

    public function __construct(
        private ServerOps $serverOps,
        private MigrationAuthorizedKeys $authorizedKeys,
        private SshKeyManager $keys,
        private DatabaseManager $databases,
        private SecuritySettings $security,
        private MigrationCertificate $certificates,
        private MigrationPhpSettings $phpSettings,
    ) {}

    /**
     * @param  array{migration_id: string, public_key: string, allow_from: list<string>, expires_in_minutes?: int}  $data
     */
    public function authorize(Application $application, array $data): SiteMigration
    {
        $application->loadMissing('systemUser');
        $user = $application->systemUser;
        $uuid = strtolower($data['migration_id']);
        $publicKey = trim($data['public_key']);

        $existing = SiteMigration::query()->where('uuid', $uuid)->where('role', SiteMigration::ROLE_SOURCE)->first();

        if ($existing !== null) {
            // The same request again is the access already granted (Central retrying a timeout).
            if ($existing->status === SiteMigration::AUTHORIZED
                && $existing->application_id === $application->id
                && $existing->key_fingerprint === $this->keys->fingerprint($publicKey)) {
                return $existing;
            }

            throw MigrationFailed::conflict('migration_id_used');
        }

        if ($user === null) {
            throw new MigrationFailed('source_owner_missing', ['name' => (string) $application->name]);
        }

        $this->assertLoginPossible($user->username, $data['allow_from']);

        $root = $application->rootPath();

        // The path goes into the forced command between quotes; nothing but plain path characters.
        if (preg_match('#\A/[A-Za-z0-9._/-]+\z#', $root) !== 1 || str_contains($root, '..')) {
            throw new MigrationFailed('source_path_unsupported', ['path' => $root]);
        }

        $expiresAt = Carbon::now()->addMinutes(min(self::MAX_MINUTES, (int) ($data['expires_in_minutes'] ?? 360)));

        $migration = SiteMigration::create([
            'uuid' => $uuid,
            'role' => SiteMigration::ROLE_SOURCE,
            'status' => SiteMigration::AUTHORIZED,
            'application_id' => $application->id,
            'public_key' => $publicKey,
            'key_fingerprint' => $this->keys->fingerprint($publicKey),
            'allowed_from' => array_values($data['allow_from']),
            'expires_at' => $expiresAt,
        ]);

        try {
            $this->authorizedKeys->add($user, $uuid, self::keyLine($publicKey, $root, $data['allow_from'], $expiresAt, $uuid));
        } catch (Throwable $failure) {
            $migration->delete();

            throw $failure;
        }

        $this->log('info', 'transfer key authorized', $migration, [
            'fingerprint' => $migration->key_fingerprint,
            'allow_from' => $migration->allowed_from,
            'expires_at' => $expiresAt->toIso8601String(),
        ]);

        return $migration;
    }

    /**
     * The authorized_keys line: forced read-only rsync of the site folder, from the target only,
     * until the expiry, with every other SSH feature off (`restrict` plus the explicit `no-*` for
     * an older sshd that ignores what it does not know).
     *
     * The expiry is this server's wall clock without a zone, which every sshd reads as local time.
     * Never with `Z` (UTC): Ubuntu 22.04's OpenSSH 8.9 does not know it and refuses the key. UTC
     * without the `Z` would end the key hours early or late.
     *
     * @param  list<string>  $allowFrom
     */
    public static function keyLine(string $publicKey, string $root, array $allowFrom, Carbon $expiresAt, string $uuid): string
    {
        [$type, $blob] = array_slice(preg_split('/\s+/', trim($publicKey)) ?: [], 0, 2);

        return implode(',', [
            'command="'.self::RRSYNC.' -ro '.$root.'"',
            'from="'.implode(',', $allowFrom).'"',
            'expiry-time="'.$expiresAt->copy()->setTimezone(ServerTimezone::get())->format('YmdHi').'"',
            'restrict',
            'no-pty', 'no-port-forwarding', 'no-agent-forwarding', 'no-X11-forwarding', 'no-user-rc',
        ])." {$type} {$blob} panel-migration-{$uuid}";
    }

    /**
     * What the target needs to connect: user, port, the host keys to pin and the paths inside the
     * restricted folder.
     *
     * @return array<string, mixed>
     */
    public function connection(SiteMigration $migration): array
    {
        $application = $migration->application;
        $root = $application->rootPath();

        return [
            'ssh_user' => (string) $application->systemUser?->username,
            'ssh_port' => $this->security->port(),
            'host_keys' => $this->hostKeys(),
            'files_path' => ltrim(substr($application->publicHtmlPath(), strlen($root)), '/').'/',
            'dump_path' => '.panel/'.SiteMigration::SOURCE_DIRECTORY.'/'.$migration->uuid.'.sql',
            'meta_path' => '.panel/'.SiteMigration::SOURCE_DIRECTORY.'/'.$migration->uuid.'.json',
            'expires_at' => $migration->expires_at?->toIso8601String(),
        ];
    }

    /**
     * @return list<string> `type base64` per host key this server offers
     */
    public function hostKeys(): array
    {
        $keys = [];

        foreach (self::HOST_KEYS as $path) {
            $read = $this->serverOps->run(['cat', $path], ['feature' => 'site_migration', 'op' => 'host_key'], timeout: 10, expectedExitCodes: [1]);

            if ($read->ok && preg_match('/^(ssh-ed25519|ecdsa-sha2-nistp\d+|ssh-rsa)\s+([A-Za-z0-9+\/=]+)/', trim($read->output()), $match) === 1) {
                $keys[] = $match[1].' '.$match[2];
            }
        }

        if ($keys === []) {
            throw new MigrationFailed('source_host_keys_unreadable');
        }

        return $keys;
    }

    /**
     * The dump and its facts file, written where the restricted key can read them. Run by
     * RunMigrationDump off the queue.
     */
    public function dump(SiteMigration $migration): void
    {
        $application = $migration->application()->with('systemUser')->firstOrFail();
        $database = Database::query()->where('application_id', $application->id)->with('users')->first();
        $owner = $application->systemUser->username;
        $directory = $application->panelPath().'/'.SiteMigration::SOURCE_DIRECTORY;
        $work = storage_path('app/site-migrations/'.$migration->uuid);
        $frozen = $application->disabled_at !== null;

        File::ensureDirectoryExists($work, 0700);

        $migration->update(['dump_status' => 'running', 'error_code' => null, 'error_reference' => null, 'error_params' => null]);

        try {
            // Root-owned and world-traversable, like the rest of `.panel`: the owner can read what is
            // put here (group) but cannot swap it or plant a link. `.panel` is secured first (links
            // at its top and in root's folders removed): a site never resynced since `.panel` became
            // root's could still hold a `migration` link, and the chmod/install below follow one.
            app(PanelDirectory::class)->secure($application);
            $this->must(['mkdir', '-p', $directory], $migration, 'dump_directory');
            $this->must(['chown', '-h', 'root:root', $directory], $migration, 'dump_directory');
            $this->must(['chmod', '0755', $directory], $migration, 'dump_directory');

            $meta = [
                'migration_id' => $migration->uuid,
                'created_at' => now()->toIso8601String(),
                // A cutover only accepts a dump made while the site was in maintenance: anything
                // written after an earlier dump would be lost.
                'frozen' => $frozen,
                'database' => null,
                // What the owner set on the PHP Settings screen, and where the site lives so the
                // target can move paths in them.
                'php_settings' => $this->phpSettings->export($application->loadMissing('phpSettings')),
                'paths' => $this->phpSettings->paths($application),
                // The site's cron jobs and workers, and the PHP version their commands may name.
                'php_version' => (string) $application->php_version,
                // The web server it ran on, and what a move to another one loses (target warnings).
                'web_server' => app(MigrationWebServer::class)->target(),
                'htaccess' => app(MigrationWebServer::class)->htaccess($application),
                'web_config' => app(MigrationWebServer::class)->webConfig($application),
                ...app(MigrationBackgroundJobs::class)->export($application),
                // The certificate and its key go next to the dump, with its protection.
                'ssl' => $this->certificates->export($migration, $application, $directory, $owner, $work),
            ];

            if ($database !== null) {
                $temp = $work.'/db.sql';
                $engine = $this->databases->engine($database->engine);

                // GTID statements need SUPER on import and mean nothing on another server.
                $options = ['--hex-blob', '--default-character-set=utf8mb4'];

                if ($database->engine === 'mysql') {
                    $options[] = '--set-gtid-purged=OFF';
                    $options[] = '--no-tablespaces';
                }

                $engine->dump($database->name, $temp, $options);

                // Written by root through sudo: hand it to the panel for the checksum.
                $this->must(['chown', $this->panelAccount().':'.$this->panelAccount(), $temp], $migration, 'dump_chown');

                $meta['database'] = [
                    'engine' => $database->engine,
                    'version' => app(EngineVersionSupport::class)->version($database->engine),
                    'name' => $database->name,
                    'charset' => $database->charset,
                    'collation' => $database->collation,
                    // The credentials the site's config holds today, so the target can find and
                    // replace them. Readable by the site owner only, who already has them.
                    'users' => $database->users->map(fn ($user) => ['username' => $user->username, 'password' => (string) $user->password])->values()->all(),
                    'bytes' => (int) filesize($temp),
                    'sha256' => hash_file('sha256', $temp),
                ];

                $this->must(['install', '-o', 'root', '-g', $owner, '-m', '0640', $temp, $directory.'/'.$migration->uuid.'.sql'], $migration, 'dump_install');
            }

            // Taken out of maintenance while the dump ran: the dump is not of a frozen site.
            $frozen = $frozen && $application->fresh()?->disabled_at !== null;
            $meta['frozen'] = $frozen;

            $metaFile = $work.'/meta.json';
            file_put_contents($metaFile, json_encode($meta, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));
            @chmod($metaFile, 0600);
            $this->must(['install', '-o', 'root', '-g', $owner, '-m', '0640', $metaFile, $directory.'/'.$migration->uuid.'.json'], $migration, 'dump_install');

            $migration->update([
                'dump_status' => 'ready',
                'dump_bytes' => $meta['database']['bytes'] ?? 0,
                'dump_sha256' => $meta['database']['sha256'] ?? null,
                'dump_frozen' => $frozen,
                'dumped_at' => now(),
            ]);

            $this->log('info', 'dump ready', $migration, ['bytes' => $migration->dump_bytes, 'frozen' => $frozen]);
        } catch (Throwable $failure) {
            $migration->update([
                'dump_status' => 'failed',
                'error_code' => $failure instanceof MigrationFailed ? $failure->failure : 'dump_failed',
                'error_reference' => $failure instanceof MigrationFailed ? $failure->reference : (property_exists($failure, 'reference') ? (string) $failure->reference : null),
                'error_params' => $failure instanceof MigrationFailed ? $failure->params : null,
            ]);

            $this->log('error', 'dump failed', $migration, ['detail' => $failure->getMessage()]);

            throw $failure;
        } finally {
            File::deleteDirectory($work);
        }
    }

    /**
     * Maintenance mode for the cutover window. On only marks it as the migration's when the site
     * was live, so turning it off never re-enables a site the owner had disabled themselves.
     */
    public function maintenance(SiteMigration $migration, bool $enabled): SiteMigration
    {
        $application = $migration->application()->with('systemUser')->firstOrFail();

        if ($enabled && $application->disabled_at === null) {
            app(DisableApplication::class)->execute($application);
            $migration->update(['maintenance_by_migration' => true]);
            $this->log('info', 'source in maintenance', $migration);
        }

        if (! $enabled && $migration->maintenance_by_migration) {
            if ($application->fresh()->disabled_at !== null) {
                app(EnableApplication::class)->execute($application->fresh(['systemUser']));
            }

            // A dump made while frozen stops being the whole site the moment it takes writes
            // again: a cutover from it would lose them. It goes; a cutover needs a new one.
            $this->removeExports($migration, $application);

            $migration->update(['maintenance_by_migration' => false, 'dump_status' => null, 'dump_frozen' => false]);
            $this->log('info', 'source out of maintenance', $migration);
        }

        return $migration->fresh();
    }

    /**
     * Take back everything the migration was given: the key line, the dump files and maintenance
     * mode. Safe to repeat; each part is tried even when another fails.
     */
    public function revoke(SiteMigration $migration, string $reason = 'requested'): SiteMigration
    {
        $application = $migration->application()->with('systemUser')->first();
        $failures = [];

        if ($application?->systemUser !== null) {
            try {
                $this->authorizedKeys->remove($application->systemUser, $migration->uuid);
            } catch (Throwable $failure) {
                $failures[] = $failure;
            }

            $this->removeExports($migration, $application);

            try {
                $this->maintenance($migration, false);
            } catch (Throwable $failure) {
                $failures[] = $failure;
            }
        }

        if ($failures !== []) {
            $this->log('error', 'revoke incomplete', $migration, ['reason' => $reason, 'detail' => $failures[0]->getMessage()]);

            throw $failures[0];
        }

        $migration->update([
            'status' => SiteMigration::REVOKED,
            'revoked_at' => now(),
            'finished_at' => now(),
        ]);

        $this->log('info', 'transfer key revoked', $migration, ['reason' => $reason]);

        return $migration->fresh();
    }

    /**
     * The dump, its facts file and the certificate pair. The certificate's key goes with the dump:
     * it must not outlive the access.
     */
    private function removeExports(SiteMigration $migration, Application $application): void
    {
        $directory = $application->panelPath().'/'.SiteMigration::SOURCE_DIRECTORY;
        $certificate = MigrationCertificate::files($directory.'/'.$migration->uuid);

        $this->serverOps->run(
            ['rm', '-f', $directory.'/'.$migration->uuid.'.sql', $directory.'/'.$migration->uuid.'.json', $certificate['certificate'], $certificate['private_key']],
            ['feature' => 'site_migration', 'op' => 'dump_remove', 'migration' => $migration->uuid],
        );
    }

    /**
     * Revoke every grant past its expiry (scheduled). sshd already refuses the key by then
     * (`expiry-time`); this removes the line, the dump and maintenance mode.
     */
    public function expire(): int
    {
        $count = 0;

        SiteMigration::query()
            ->where('role', SiteMigration::ROLE_SOURCE)
            ->where('status', SiteMigration::AUTHORIZED)
            ->where('expires_at', '<', now())
            ->each(function (SiteMigration $migration) use (&$count): void {
                try {
                    $this->revoke($migration, 'expired');
                    $count++;
                } catch (Throwable $failure) {
                    report($failure);
                }
            });

        return $count;
    }

    /**
     * The key is useless if sshd will not let the owner in at all: a shell of nologin/false (the
     * forced command runs through it) or an AllowUsers/AllowGroups/Deny* rule. Said up front, with
     * what to change, instead of a "Permission denied" at the first copy.
     *
     * @param  list<string>  $allowFrom
     */
    private function assertLoginPossible(string $username, array $allowFrom): void
    {
        if (($problem = $this->loginProblem($username, $allowFrom[0])) !== null) {
            throw $problem;
        }
    }

    /**
     * Why the owner could not log in over SSH from `$address`, or null when nothing stops it (or
     * sshd could not be asked: the copy then reports a real denial itself). Read-only; the source
     * facts ask it with an outside address before any target is known.
     */
    public function loginProblem(string $username, string $address): ?MigrationFailed
    {
        $context = ['feature' => 'site_migration', 'op' => 'source_login_check', 'system_user' => $username];
        $entry = $this->serverOps->run(['getent', 'passwd', $username], $context, timeout: 10, expectedExitCodes: [2]);

        if ($entry->failed() || trim($entry->output()) === '') {
            return new MigrationFailed('source_owner_missing', ['name' => $username], $entry->reference);
        }

        $shell = (string) (explode(':', trim($entry->output()))[6] ?? '');

        if ($shell === '' || preg_match('#/(nologin|false)$#', $shell) === 1) {
            return new MigrationFailed('source_shell_disabled', ['user' => $username, 'shell' => $shell]);
        }

        $rrsync = $this->serverOps->run(['test', '-x', self::RRSYNC], $context, timeout: 10, expectedExitCodes: [1]);

        if (! $rrsync->ok || $rrsync->exitCode() !== 0) {
            return new MigrationFailed('source_rrsync_missing');
        }

        $effective = $this->serverOps->run(['sshd', '-T', '-C', "user={$username},host={$address},addr={$address}"], $context, timeout: 15);

        // sshd could not be asked: not a reason to refuse (the copy reports a real denial itself).
        if ($effective->failed()) {
            return null;
        }

        $config = [];

        foreach (preg_split('/\r?\n/', $effective->output()) ?: [] as $line) {
            [$key, $value] = array_pad(explode(' ', trim($line), 2), 2, '');
            $config[strtolower($key)][] = $value;
        }

        $groupsResult = $this->serverOps->run(['id', '-nG', $username], $context, timeout: 10);
        $groups = $groupsResult->ok ? (preg_split('/\s+/', trim($groupsResult->output())) ?: []) : [];

        $matches = fn (array $patterns, array $names): bool => collect($patterns)
            ->flatMap(fn (string $value) => preg_split('/\s+/', trim($value)) ?: [])
            ->filter()
            ->contains(fn (string $pattern) => collect($names)->contains(fn (string $name) => fnmatch(explode('@', $pattern)[0], $name)));

        $allowUsers = $config['allowusers'] ?? [];
        $allowGroups = $config['allowgroups'] ?? [];

        $blocked = ($allowUsers !== [] && ! $matches($allowUsers, [$username]))
            || ($allowGroups !== [] && ! $matches($allowGroups, $groups))
            || $matches($config['denyusers'] ?? [], [$username])
            || $matches($config['denygroups'] ?? [], $groups);

        if ($blocked) {
            return new MigrationFailed('source_ssh_not_allowed', ['user' => $username]);
        }

        return null;
    }

    private function must(array $command, SiteMigration $migration, string $op): void
    {
        $result = $this->serverOps->run($command, ['feature' => 'site_migration', 'op' => $op, 'migration' => $migration->uuid], timeout: 60);

        if ($result->failed()) {
            throw new MigrationFailed('dump_failed', [], $result->reference);
        }
    }

    private function panelAccount(): string
    {
        return (string) (function_exists('posix_getpwuid') ? (posix_getpwuid(posix_geteuid())['name'] ?? 'www-data') : 'www-data');
    }

    private function log(string $level, string $message, SiteMigration $migration, array $context = []): void
    {
        Log::channel('server-ops')->{$level}("site migration: {$message}", array_merge([
            'feature' => 'site_migration',
            'role' => 'source',
            'migration' => $migration->uuid,
            'application' => $migration->application_id,
        ], $context));
    }
}
