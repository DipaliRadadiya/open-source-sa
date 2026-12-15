<?php

namespace App\Services\Server\Migrations;

use App\Enums\ApplicationStatus;
use App\Enums\DomainType;
use App\Exceptions\Server\Application\UnsupportedWebServerException;
use App\Exceptions\Server\MigrationFailed;
use App\Models\Application;
use App\Models\Database;
use App\Services\Server\Applications\EngineVersionSupport;
use App\Services\Server\Migrations\Checks\RuntimeCheck;
use App\Services\Server\WebServers\WebServerManager;

/**
 * What the SOURCE panel tells Central about one of its sites, shaped so Central can send it
 * straight on as the target's preflight body (plus the names the user picks there).
 *
 * `blockers` lists what stops this site from moving at all in this version (type, more than one
 * database, a database engine other than MySQL/MariaDB), each as a code plus message, so Central
 * can say so before asking the user to pick a target.
 */
class SourceFacts
{
    public function __construct(
        private WebServerManager $webServers,
        private EngineVersionSupport $versions,
        private MigrationPhpSettings $phpSettings,
        private MigrationCertificate $certificates,
        private MigrationBackgroundJobs $backgroundJobs,
        private MigrationWebServer $webServerMoves,
    ) {}

    /**
     * @return array<string, mixed>
     */
    public function of(Application $application): array
    {
        $application->loadMissing(['systemUser', 'domains', 'phpSettings', 'certificate']);

        $databases = Database::query()->where('application_id', $application->id)->with('users')->get();
        $database = $databases->first();
        $blockers = [];

        if (! in_array($application->site_type, RuntimeCheck::SITE_TYPES, true)) {
            $blockers[] = $this->blocker('site_type_unsupported', ['type' => (string) $application->site_type]);
        }

        if ($databases->count() > 1) {
            $blockers[] = $this->blocker('multiple_databases', ['count' => $databases->count()]);
        }

        if ($database !== null && ! in_array($database->engine, ['mysql', 'mariadb'], true)) {
            $blockers[] = $this->blocker('db_engine_unsupported', ['engine' => (string) config("server.databases.engines.{$database->engine}.label", $database->engine)]);
        }

        if ($application->status !== ApplicationStatus::Active) {
            $blockers[] = $this->blocker('site_not_active', ['name' => (string) $application->name]);
        }

        try {
            $webServer = $this->webServers->driver()->name();
        } catch (UnsupportedWebServerException) {
            $webServer = null;
        }

        $aliases = $application->domains
            ->filter(fn ($domain) => $domain->type === DomainType::Alias)
            ->pluck('domain')->values()->all();

        return [
            'application_id' => $application->id,
            'site_type' => (string) $application->site_type,
            'web_server' => $webServer,
            // lemp, lamp, ols, mern, docker: a MERN or Docker server cannot take part in a move.
            'stack' => $this->webServerMoves->targetStack(),
            'php_version' => (string) $application->php_version,
            'name' => (string) $application->name,
            'domain' => strtolower((string) $application->domain),
            'aliases' => $aliases,
            'web_root' => (string) $application->web_root,
            'disabled' => $application->disabled_at !== null,
            'system_user' => ['username' => (string) $application->systemUser?->username],
            'database' => $database === null ? null : [
                'engine' => $database->engine,
                'version' => $this->shortVersion($this->versions->version($database->engine)),
                'name' => $database->name,
                'user' => (string) $database->users->first()?->username,
            ],
            'size_bytes' => [
                'files' => (int) ($application->directory_size_bytes ?? 0),
                'database' => (int) ($database?->size_bytes ?? 0),
            ],
            // Copied to the target after it is created (refused values are skipped there with a
            // warning). Central can pass both straight on to the preflight, which lists them.
            'php_settings' => $this->phpSettings->export($application),
            // Copied at cutover when the site keeps this domain. No key, ever.
            'ssl' => $this->certificates->summary($application),
            // Recreated on the target switched off, and switched on at the final move; the ones
            // here keep running. Central passes both on to the preflight, which lists them.
            ...$this->backgroundJobs->export($application),
            // Whether the copy will be able to read the site: it logs in as the site's owner.
            // Central passes it on to the preflight, whose `notes` say what to fix.
            'ssh_login' => $this->sshLogin((string) $application->systemUser?->username),
            // What a move to another web server would lose: `.htaccess` files with rules of their own
            // (Nginx reads none) and a hand-edited vhost (the target always writes its own).
            'htaccess' => $this->webServerMoves->htaccess($application),
            'web_config' => $this->webServerMoves->webConfig($application),
            'blockers' => $blockers,
        ];
    }

    /**
     * An address outside this server for sshd's per-host rules: no target is known yet. The
     * authorize call checks again with the real target address.
     */
    public const OUTSIDE_ADDRESS = '192.0.2.1';

    /**
     * `ok` true, or false with the code and message of what stops the owner logging in; null when
     * it could not be asked.
     *
     * @return array{ok: bool, user: string, code?: string, params?: array<string, string>, message?: string}|null
     */
    private function sshLogin(string $username): ?array
    {
        if ($username === '') {
            return null;
        }

        try {
            $problem = app(MigrationSource::class)->loginProblem($username, self::OUTSIDE_ADDRESS);
        } catch (\Throwable $e) {
            report($e);

            return null;
        }

        return $problem === null
            ? ['ok' => true, 'user' => $username]
            : ['ok' => false, 'user' => $username, 'code' => $problem->failure, 'params' => array_map('strval', $problem->params), 'message' => MigrationFailed::message($problem->failure, $problem->params)];
    }

    /** `10.11.6-MariaDB-0ubuntu0.24.04.1` → `10.11.6`; the preflight compares major.minor. */
    private function shortVersion(?string $version): ?string
    {
        if ($version === null || preg_match('/^(\d+(?:\.\d+){0,2})/', $version, $match) !== 1) {
            return null;
        }

        return $match[1];
    }

    /**
     * @return array{code: string, message: string}
     */
    private function blocker(string $code, array $params): array
    {
        return ['code' => $code, 'message' => __("errors/migration.source.{$code}", $params)];
    }
}
