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

        // A source whose database and user share one name (`shop` / `shop`) is common: those
        // values cannot be mapped by value alone, so they are decided by the key they stand under.
        [$replace, $ambiguous] = self::credentialMap([
            'name' => [(string) ($old['name'] ?? ''), $database->name],
            'user' => [(string) ($oldUser['username'] ?? ''), (string) $user?->username],
            'password' => [$oldPassword, (string) $user?->password],
        ]);
        $unresolved = [];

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

        if ($envContents !== null && ($replace !== [] || $ambiguous !== [])) {
            $updated = CloneEnvironment::rewrite(self::envByKey($envContents, $ambiguous, $unresolved, '.env'), $replace, '', '');

            if ($updated !== $envContents) {
                $this->write($application, $migration, $env, $updated);
                $rewritten[] = '.env';
            }
        }

        if ($application->site_type !== 'wordpress' && $oldPassword !== '' && ($replace !== [] || $ambiguous !== [])) {
            foreach (self::PHP_CONFIG_FILES as $relative) {
                $path = $codePath.'/'.$relative;
                $contents = $this->read($application, $migration, $path);

                if ($contents === null || ! str_contains($contents, $oldPassword)) {
                    continue;
                }

                $updated = self::replaceQuoted($contents, $replace, $ambiguous, $unresolved, $relative);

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

        if ($unresolved !== []) {
            $migration->addWarning('credentials_ambiguous', [
                'files' => implode(', ', array_unique($unresolved)),
                'value' => (string) array_key_first($ambiguous),
                'database' => $database->name,
                'user' => (string) $user?->username,
            ]);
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
            // Every define of it: a commented-out or conditional one may come first, and the copy
            // must not keep reading the old name from the one that is in force.
            $contents = (string) preg_replace_callback($pattern, fn (array $m) => $m[1].$literal.$m[4], $contents);
        }

        return $contents;
    }

    /**
     * The old → new credentials as one map, plus the old values that stand for more than one of
     * them with different new values (database `shop` → `shop_2`, user `shop` → `shop_u`).
     *
     * @param  array<string, array{0: string, 1: string}>  $pairs  kind (`name`, `user`, `password`) => [old, new]
     * @return array{0: array<string, string>, 1: array<string, array<string, string>>} [old => new, old => [kind => new]]
     */
    public static function credentialMap(array $pairs): array
    {
        $byOld = [];

        foreach ($pairs as $kind => [$from, $to]) {
            if ($from !== '' && $to !== '') {
                $byOld[$from][$kind] = $to;
            }
        }

        $plain = [];
        $ambiguous = [];

        foreach ($byOld as $from => $targets) {
            $from = (string) $from;

            if (count(array_unique($targets)) > 1) {
                $ambiguous[$from] = $targets;
            } elseif (reset($targets) !== $from) {
                $plain[$from] = (string) reset($targets);
            }
        }

        return [$plain, $ambiguous];
    }

    /**
     * Which credential a setting holds, from its key: `DB_USERNAME`, `'user' =>`, `$db_pass`,
     * `define('DB_NAME', …)`. Null when the key says nothing.
     */
    public static function kindOfKey(string $key): ?string
    {
        $key = strtolower($key);

        return match (true) {
            // Password first: `db_user_password` is a password.
            preg_match('/pass|pwd/', $key) === 1 => 'password',
            str_contains($key, 'user') => 'user',
            // A database key, not any name: `APP_NAME=shop` stays.
            preg_match('/database|schema|db_?name|^db$|_db$|^name$/', $key) === 1 => 'name',
            default => null,
        };
    }

    /**
     * `.env` lines whose value is an ambiguous old credential, set by their key.
     *
     * @param  array<string, array<string, string>>  $ambiguous
     * @param  list<string>  $unresolved  files where one stayed as it was
     */
    public static function envByKey(string $contents, array $ambiguous, array &$unresolved, string $file): string
    {
        if ($ambiguous === []) {
            return $contents;
        }

        return (string) preg_replace_callback(
            '/^(\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*)(?:"([^"\n]*)"|\'([^\'\n]*)\'|([^\s#\'"]*))/m',
            function (array $m) use ($ambiguous, &$unresolved, $file): string {
                [$quote, $value] = match (true) {
                    $m[3] !== null => ['"', $m[3]],
                    $m[4] !== null => ["'", $m[4]],
                    default => ['', (string) $m[5]],
                };

                if (! array_key_exists($value, $ambiguous)) {
                    return $m[0];
                }

                $kind = self::kindOfKey($m[2]);

                // A key that is not a credential (`APP_NAME`) keeps its value.
                if ($kind === null) {
                    return $m[0];
                }

                $to = $ambiguous[$value][$kind] ?? null;

                if ($to === null) {
                    $unresolved[] = $file;

                    return $m[0];
                }

                return $m[1].$quote.$to.$quote;
            },
            $contents,
            flags: PREG_UNMATCHED_AS_NULL,
        );
    }

    /**
     * Each old value, where it stands quoted on its own (`'shop_db'`, `"p4ss"`), replaced by the
     * new one, in one pass (a new value is never replaced again). Unquoted text is left alone: a
     * database named `shop` must not rename every "shop". An ambiguous old value is set by the key
     * it stands under (`'username' => 'shop'`, `$db_name = 'shop'`, `define('DB_USER', 'shop')`);
     * positional (`new mysqli('localhost', 'shop', …)`) it stays as it was and the file is named.
     *
     * @param  array<string, string>  $replace
     * @param  array<string, array<string, string>>  $ambiguous
     * @param  list<string>  $unresolved
     */
    public static function replaceQuoted(string $contents, array $replace, array $ambiguous = [], array &$unresolved = [], string $file = ''): string
    {
        $olds = array_map('strval', array_merge(array_keys($replace), array_keys($ambiguous)));

        if ($olds === []) {
            return $contents;
        }

        usort($olds, fn (string $a, string $b) => strlen($b) <=> strlen($a));
        $alternatives = implode('|', array_map(fn (string $old) => preg_quote($old, '/'), $olds));

        return (string) preg_replace_callback(
            '/([\'"])('.$alternatives.')\1/',
            function (array $m) use ($contents, $replace, $ambiguous, &$unresolved, $file): string {
                [$quote, $offset] = $m[1];
                $old = $m[2][0];

                if (array_key_exists($old, $ambiguous)) {
                    $line = substr($contents, 0, $offset);
                    $line = substr($line, (int) strrpos("\n".$line, "\n"));
                    $key = self::keyBefore($line);
                    $kind = $key === null ? null : self::kindOfKey($key);

                    // Under a key that is not a credential (`'title' => 'shop'`): kept as it is.
                    if ($key !== null && $kind === null) {
                        return $m[0][0];
                    }

                    $to = $kind === null ? null : ($ambiguous[$old][$kind] ?? null);

                    // No key at all (a positional argument): it cannot be decided, so say so.
                    if ($to === null) {
                        $unresolved[] = $file;

                        return $m[0][0];
                    }
                } else {
                    $to = $replace[$old];
                }

                $escaped = $quote === "'" ? addcslashes($to, "\\'") : addcslashes($to, '\\"$');

                return $quote.$escaped.$quote;
            },
            $contents,
            flags: PREG_OFFSET_CAPTURE,
        );
    }

    /**
     * The key a quoted value is assigned to, from the text before it on its line: an array key
     * (`'user' =>`, `"user":`), a `define('DB_USER',`, or a variable/property (`$db_user =`).
     */
    private static function keyBefore(string $before): ?string
    {
        $patterns = [
            '/define\(\s*([\'"])([^\'"]+)\1\s*,\s*$/i',
            '/([\'"])([^\'"]+)\1\s*(?:=>|:)\s*$/',
            '/()([A-Za-z_$][\w$]*(?:->\w+|\[[\'"]?\w+[\'"]?\])*)\s*[:=]\s*$/',
        ];

        foreach ($patterns as $pattern) {
            if (preg_match($pattern, $before, $m) === 1) {
                return $m[2];
            }
        }

        return null;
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
