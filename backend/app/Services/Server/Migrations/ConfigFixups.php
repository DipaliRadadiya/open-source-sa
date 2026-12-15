<?php

namespace App\Services\Server\Migrations;

use App\Exceptions\Server\MigrationFailed;
use App\Models\Application;
use App\Models\Database;
use App\Models\SiteMigration;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\Applications\Cloning\CloneEnvironment;
use App\Services\Server\Applications\WordPressUrlVariants;
use App\Services\Server\ServerOps;
use App\Services\Server\WpCli\WpCli;

/**
 * After the copy: point the site at its new database and, for WordPress, its new address.
 *
 * Credentials are found, not guessed: the source's facts file lists the database name, user and
 * password the site used there, and only files that contain that password are touched.
 *
 *  - wp-config.php: the `DB_NAME`/`DB_USER`/`DB_PASSWORD` defines are rewritten in place (every
 *    other constant the owner set stays as it was).
 *  - `.env` (any type): values equal to an old credential are replaced (CloneEnvironment).
 *  - A plain PHP site: the usual config files (config.php, configuration.php, …) that contain the
 *    old password get the quoted old values replaced. When none does, a warning tells the user to
 *    update the config by hand (`credentials_not_found`).
 *  - WordPress URLs: serialized-safe `wp search-replace` of every spelling of the source address,
 *    as clone and staging do, only when the domain changed.
 *
 * Every read and write runs as the site's own user, never root (a copied file may be a symlink).
 */
class ConfigFixups
{
    /** Where plain PHP sites usually keep their database settings, relative to the code path. */
    private const PHP_CONFIG_FILES = [
        'config.php', 'configuration.php', 'config.inc.php', 'settings.php', 'db.php', 'database.php',
        'connect.php', 'dbconnect.php', 'db_connect.php', 'conn.php', 'connection.php',
        'includes/config.php', 'include/config.php', 'inc/config.php', 'config/config.php',
        'config/database.php', 'app/config.php', 'sites/default/settings.php', 'admin/config.php',
    ];

    public function __construct(
        private ServerOps $serverOps,
        private ApplicationProvisioner $provisioner,
    ) {}

    /**
     * @param  array<string, mixed>  $facts  the source's facts file (`database` holds the old credentials)
     */
    public function apply(SiteMigration $migration, Application $application, ?Database $database, array $facts): void
    {
        $old = $facts['database'] ?? null;

        if ($database !== null && is_array($old)) {
            $this->credentials($migration, $application, $database, $old);
        }

        $sourceDomain = strtolower((string) ($migration->source['domain'] ?? ''));

        if ($application->site_type === 'wordpress' && $database !== null && $sourceDomain !== '' && $sourceDomain !== strtolower((string) $application->domain)) {
            $this->wordpressUrls($migration, $application, $sourceDomain);
        }
    }

    /**
     * @param  array<string, mixed>  $old
     */
    private function credentials(SiteMigration $migration, Application $application, Database $database, array $old): void
    {
        $user = $database->users->first();
        $oldUser = (array) (($old['users'] ?? [])[0] ?? []);
        $oldPassword = (string) ($oldUser['password'] ?? '');

        $replace = array_filter([
            (string) ($old['name'] ?? '') => $database->name,
            (string) ($oldUser['username'] ?? '') => (string) $user?->username,
            $oldPassword => (string) $user?->password,
        ], fn ($to, $from) => $from !== '' && $to !== '' && $from !== $to, ARRAY_FILTER_USE_BOTH);

        $codePath = $this->provisioner->codePath($application);
        $rewritten = [];

        if ($application->site_type === 'wordpress') {
            $path = $this->provisioner->documentRoot($application).'/wp-config.php';
            $contents = $this->read($application, $migration, $path);

            if ($contents === null) {
                throw new MigrationFailed('wp_config_missing');
            }

            $updated = $this->wpConfig($contents, $database->name, (string) $user?->username, (string) $user?->password);

            if ($updated === null) {
                throw new MigrationFailed('wp_config_unrecognised');
            }

            if ($updated !== $contents) {
                $this->write($application, $migration, $path, $updated);
            }

            $rewritten[] = 'wp-config.php';
        }

        $env = $codePath.'/.env';
        $envContents = $this->read($application, $migration, $env);

        if ($envContents !== null && $replace !== []) {
            $updated = CloneEnvironment::rewrite($envContents, $replace, '', '');

            if ($updated !== $envContents) {
                $this->write($application, $migration, $env, $updated);
                $rewritten[] = '.env';
            }
        }

        if ($application->site_type !== 'wordpress' && $oldPassword !== '' && $replace !== []) {
            foreach (self::PHP_CONFIG_FILES as $relative) {
                $path = $codePath.'/'.$relative;
                $contents = $this->read($application, $migration, $path);

                if ($contents === null || ! str_contains($contents, $oldPassword)) {
                    continue;
                }

                $updated = self::replaceQuoted($contents, $replace);

                if ($updated !== $contents) {
                    $this->write($application, $migration, $path, $updated);
                    $rewritten[] = $relative;
                }
            }

            if ($rewritten === [] && $envContents === null) {
                $migration->addWarning('credentials_not_found', [
                    'database' => $database->name,
                    'user' => (string) $user?->username,
                ]);
            }
        }

        if ($rewritten !== []) {
            $migration->addWarning('credentials_rewritten', ['files' => implode(', ', array_unique($rewritten))]);
        }

        $migration->save();
    }

    /**
     * wp-config.php with the three database defines set; null when one of them is not there in a
     * form we recognise (a config that reads them from elsewhere must not be guessed at).
     */
    public function wpConfig(string $contents, string $name, string $user, string $password): ?string
    {
        foreach (['DB_NAME' => $name, 'DB_USER' => $user, 'DB_PASSWORD' => $password] as $constant => $value) {
            $pattern = '/(define\(\s*([\'"])'.$constant.'\2\s*,\s*)([\'"])(?:\\\\.|(?!\3).)*\3(\s*\))/s';

            if (preg_match($pattern, $contents) !== 1) {
                return null;
            }

            $literal = "'".addcslashes($value, "\\'")."'";
            $contents = (string) preg_replace_callback($pattern, fn (array $m) => $m[1].$literal.$m[4], $contents, 1);
        }

        return $contents;
    }

    /**
     * Each old value, where it stands quoted on its own (`'shop_db'`, `"p4ss"`), replaced by the
     * new one. Unquoted text is left alone: a database named `shop` must not rename every "shop".
     *
     * @param  array<string, string>  $replace
     */
    public static function replaceQuoted(string $contents, array $replace): string
    {
        foreach ($replace as $from => $to) {
            foreach (["'", '"'] as $quote) {
                $escapedTo = $quote === "'" ? addcslashes($to, "\\'") : addcslashes($to, '\\"$');
                $contents = str_replace($quote.$from.$quote, $quote.$escapedTo.$quote, $contents);
            }
        }

        return $contents;
    }

    private function wordpressUrls(SiteMigration $migration, Application $application, string $sourceDomain): void
    {
        $documentRoot = $this->provisioner->documentRoot($application);
        $this->ensureWpCli($migration);

        foreach (WordPressUrlVariants::between(new Application(['domain' => $sourceDomain]), $application) as $variant) {
            [$search, $replace] = $variant;

            if ($search === $replace) {
                continue;
            }

            $result = $this->serverOps->run(
                [
                    'runuser', '-u', $application->systemUser->username, '--',
                    ...app(WpCli::class)->command($application),
                    'search-replace', $search, $replace,
                    '--path='.$documentRoot,
                    '--all-tables', '--precise', '--recurse-objects',
                    '--skip-columns=guid', '--skip-plugins', '--skip-themes',
                    ...(($variant[2] ?? false) ? ['--regex', '--regex-delimiter='.WordPressUrlVariants::REGEX_DELIMITER] : []),
                ],
                $this->context($migration, 'wp_search_replace'),
                timeout: (int) config('server.migrations.search_replace_timeout', 900),
            );

            if ($result->failed()) {
                throw new MigrationFailed('url_rewrite_failed', [], $result->reference);
            }
        }
    }

    /**
     * wp-cli is fetched on first use, as the WordPress installer does: a server that never
     * installed WordPress itself does not have it. Also called before the certificate import,
     * whose address update (`wp option update home https://…`) needs it when no URL rewrite ran.
     */
    public function ensureWpCli(SiteMigration $migration): void
    {
        $wpCli = app(WpCli::class);

        if ($wpCli->installed()) {
            return;
        }

        foreach ($wpCli->installCommands() as $command) {
            $result = $this->serverOps->run($command, $this->context($migration, 'install_wp_cli'), timeout: 180);

            if ($result->failed()) {
                throw new MigrationFailed('url_rewrite_failed', [], $result->reference);
            }
        }
    }

    private function read(Application $application, SiteMigration $migration, string $path): ?string
    {
        $result = $this->serverOps->run(
            ['runuser', '-u', $application->systemUser->username, '--', 'cat', $path],
            $this->context($migration, 'read_config'),
            timeout: 15,
            expectedExitCodes: [1],
        );

        return $result->ok && $result->exitCode() === 0 ? $result->output() : null;
    }

    private function write(Application $application, SiteMigration $migration, string $path, string $contents): void
    {
        $result = $this->serverOps->run(
            ['runuser', '-u', $application->systemUser->username, '--', 'tee', $path],
            $this->context($migration, 'write_config'),
            timeout: 15,
            input: $contents,
        );

        if ($result->failed()) {
            throw new MigrationFailed('config_write_failed', [], $result->reference);
        }
    }

    private function context(SiteMigration $migration, string $op): array
    {
        return ['feature' => 'site_migration', 'role' => 'target', 'op' => $op, 'migration' => $migration->uuid, 'application' => $migration->application_id];
    }
}
