<?php

namespace App\Services\Server\Migrations;

use App\Exceptions\Server\Application\SystemUserMissingException;
use App\Models\Application;
use App\Models\SiteMigration;
use App\Models\WebConfiguration;
use App\Models\WebConfigurationRevision;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\Capabilities\ServerCapabilities;
use App\Services\Server\ServerOps;
use App\Services\Server\WebServers\WebServerManager;
use App\Services\Server\WpCli\WpCli;
use App\Support\LocalizedText;
use Illuminate\Support\Facades\Lang;
use Throwable;

/**
 * Moving a site between web servers (2026-12-15).
 *
 * Which pairs may move:
 *  - the same web server, or Apache ↔ OpenLiteSpeed (both read `.htaccess`): yes, without a
 *    confirmation; OpenLiteSpeed applies only part of a `.htaccess` (a `Redirect` copied from Apache
 *    did nothing there, live), so the files with rules of their own are named;
 *  - Nginx → Apache/OpenLiteSpeed and back: yes, once the user confirms what changes
 *    (`.htaccess` rules stop working on Nginx; Nginx rules are not carried to the others);
 *  - a MERN or Docker server, either end: no (they host no WordPress/PHP sites).
 *
 * The target always writes its own vhost. What the user may lose is described from the SOURCE's
 * facts: the `.htaccess` files with rules of their own (WordPress's own block is not "custom") and
 * whether the vhost was hand-edited on the Web Configuration page.
 */
class MigrationWebServer
{
    public const SAME = 'same';

    /** Apache ↔ OpenLiteSpeed: both read `.htaccess`. */
    public const COMPATIBLE = 'compatible';

    public const NEEDS_CONFIRMATION = 'needs_confirmation';

    public const BLOCKED = 'blocked';

    /** The web servers that serve rules from `.htaccess`. */
    public const HTACCESS = ['apache', 'openlitespeed'];

    /** Stacks that host no WordPress/PHP site. */
    public const NO_PHP_STACKS = ['mern', 'docker'];

    /** How many `.htaccess` files the source looks at, and the largest it reads. */
    private const MAX_FILES = 50;

    private const MAX_KB = 256;

    /** A directive's category, by its name (lower case). */
    private const CATEGORIES = [
        'redirect' => 'redirects', 'redirectmatch' => 'redirects', 'redirectpermanent' => 'redirects', 'redirecttemp' => 'redirects',
        'rewriterule' => 'rewrite',
        'deny' => 'access', 'allow' => 'access', 'order' => 'access', 'require' => 'access', 'satisfy' => 'access',
        'authtype' => 'auth', 'authname' => 'auth', 'authuserfile' => 'auth', 'authgroupfile' => 'auth', 'authbasicprovider' => 'auth',
        'header' => 'headers', 'requestheader' => 'headers',
        'php_value' => 'php_settings', 'php_flag' => 'php_settings', 'php_admin_value' => 'php_settings', 'php_admin_flag' => 'php_settings',
        'expiresactive' => 'caching', 'expiresbytype' => 'caching', 'expiresdefault' => 'caching', 'fileetag' => 'caching',
        'setoutputfilter' => 'caching', 'addoutputfilterbytype' => 'caching',
        'errordocument' => 'error_pages',
        'options' => 'options', 'directoryindex' => 'options', 'indexignore' => 'options',
        'addtype' => 'mime', 'addhandler' => 'mime', 'sethandler' => 'mime', 'forcetype' => 'mime', 'addcharset' => 'mime', 'adddefaultcharset' => 'mime',
    ];

    /** Lines that only switch the engine on or set a base: no rule of their own. */
    private const NEUTRAL = ['rewriteengine', 'rewritebase', 'rewritecond', 'rewriteoptions'];

    public function __construct(
        private ServerOps $serverOps,
        private WebServerManager $webServers,
        private ServerCapabilities $capabilities,
    ) {}

    /**
     * What moving from `$source` to `$target` means.
     */
    public static function pair(string $source, string $target, ?string $sourceStack = null, ?string $targetStack = null): string
    {
        if (in_array($sourceStack, self::NO_PHP_STACKS, true) || in_array($targetStack, self::NO_PHP_STACKS, true)) {
            return self::BLOCKED;
        }

        if ($source === $target) {
            return self::SAME;
        }

        if (in_array($source, self::HTACCESS, true) && in_array($target, self::HTACCESS, true)) {
            return self::COMPATIBLE;
        }

        return in_array('nginx', [$source, $target], true) && array_intersect([$source, $target], self::HTACCESS) !== []
            ? self::NEEDS_CONFIRMATION
            : self::BLOCKED;
    }

    /**
     * The source's `.htaccess` files whose rules may stop working on this move: all of them on
     * Nginx (it reads none), and on OpenLiteSpeed coming from Apache (it applies only part).
     *
     * @param  array<string, mixed>  $facts  `htaccess`
     * @return list<array<string, mixed>>
     */
    public static function rulesAtRisk(string $source, string $target, array $facts): array
    {
        $htaccess = array_values(array_filter((array) ($facts['htaccess'] ?? []), 'is_array'));

        $atRisk = ($target === 'nginx' && in_array($source, self::HTACCESS, true))
            || ($source === 'apache' && $target === 'openlitespeed');

        return $atRisk ? $htaccess : [];
    }

    /**
     * Whether creating the migration needs `confirm_web_server_change`: Nginx ↔ the others, and
     * Apache → OpenLiteSpeed when the site has `.htaccess` rules of its own (Dipali, 2026-12-15).
     *
     * @param  array<string, mixed>  $facts
     */
    public static function confirmationNeeded(string $pair, string $source, string $target, array $facts): bool
    {
        return $pair === self::NEEDS_CONFIRMATION
            || ($pair === self::COMPATIBLE && $source === 'apache' && $target === 'openlitespeed' && self::rulesAtRisk($source, $target, $facts) !== []);
    }

    /** This server's web server (driver name), or null when it cannot be told. */
    public function target(): ?string
    {
        try {
            return $this->webServers->driver()->name();
        } catch (Throwable) {
            return null;
        }
    }

    /** This server's stack as recorded at install (lemp, lamp, ols, mern, docker), or null. */
    public function targetStack(): ?string
    {
        return rescue(fn () => $this->capabilities->recordedStack(), null, false);
    }

    public static function label(string $webServer): string
    {
        return (string) config("server.web_server_drivers.{$webServer}.label", $webServer);
    }

    /**
     * SOURCE: the site's `.htaccess` files that hold rules of their own, relative to the site's
     * folder, each with the kinds of rules in it. Read as the site's owner (never root: a file can
     * be a link anywhere). Empty when there are none or they cannot be read.
     *
     * @return list<array{path: string, rules: list<string>, lines: int}>
     */
    public function htaccess(Application $application): array
    {
        try {
            $root = rtrim($application->rootPath(), '/');
        } catch (SystemUserMissingException) {
            return [];
        }

        $owner = (string) $application->systemUser?->username;
        $context = ['feature' => 'site_migration', 'role' => 'source', 'op' => 'htaccess_scan', 'application' => $application->id];

        // `-P`: never follows a link; regular files only, of a readable size, not in dependency trees.
        $found = $this->serverOps->run([
            'find', '-P', $root.'/public_html', '-maxdepth', '8',
            '(', '-name', 'node_modules', '-o', '-name', 'vendor', '-o', '-name', '.git', ')', '-prune', '-o',
            '-type', 'f', '-name', '.htaccess', '-size', '-'.self::MAX_KB.'k', '-print',
        ], $context, timeout: 60);

        if ($found->failed() || $owner === '') {
            return [];
        }

        $paths = array_slice(array_values(array_filter(preg_split('/\R/', trim($found->output())) ?: [])), 0, self::MAX_FILES);
        sort($paths);
        $files = [];

        foreach ($paths as $path) {
            if (! str_starts_with($path, $root.'/')) {
                continue;
            }

            $read = $this->serverOps->run(['runuser', '-u', $owner, '--', 'cat', $path], $context, timeout: 15, expectedExitCodes: [1]);

            if (! $read->ok || $read->exitCode() !== 0) {
                continue;
            }

            $summary = self::classify($read->output());

            if ($summary['lines'] > 0) {
                $files[] = ['path' => substr($path, strlen($root) + 1), 'rules' => $summary['rules'], 'lines' => $summary['lines']];
            }
        }

        return $files;
    }

    /**
     * The kinds of rules an `.htaccess` holds beyond WordPress's own block. Comments, blank lines,
     * section tags (`<IfModule>`, `<Files>`) and lines with no effect of their own
     * (`RewriteEngine`, `RewriteBase`, `RewriteCond`) are not rules.
     *
     * @return array{rules: list<string>, lines: int}
     */
    public static function classify(string $contents): array
    {
        $contents = (string) preg_replace('/^\s*#\s*BEGIN\s+WordPress\s*$.*?^\s*#\s*END\s+WordPress\s*$/ims', '', $contents);
        $rules = [];
        $lines = 0;

        foreach (preg_split('/\R/', $contents) ?: [] as $line) {
            $line = trim($line);

            if ($line === '' || $line[0] === '#' || $line[0] === '<') {
                continue;
            }

            $directive = strtolower((string) strtok($line, " \t"));

            if (in_array($directive, self::NEUTRAL, true)) {
                continue;
            }

            $category = self::CATEGORIES[$directive] ?? 'other';

            // A rewrite that sends the visitor elsewhere is a redirect.
            if ($category === 'rewrite' && preg_match('/\[[^\]]*\bR(=\d+)?\b[^\]]*\]\s*$/i', $line) === 1) {
                $category = 'redirects';
            }

            $rules[$category] = true;
            $lines++;
        }

        return ['rules' => array_keys($rules), 'lines' => $lines];
    }

    /**
     * SOURCE: whether the site's vhost was hand-edited on the Web Configuration page, and its files.
     *
     * @return array{custom: bool, files: list<string>}
     */
    public function webConfig(Application $application): array
    {
        $custom = WebConfiguration::query()->where('application_id', $application->id)->value('mode') === WebConfiguration::CUSTOM;

        if (! $custom) {
            return ['custom' => false, 'files' => []];
        }

        $files = WebConfigurationRevision::query()->where('application_id', $application->id)->latest('id')->value('files');

        return ['custom' => true, 'files' => array_values(array_map('strval', array_keys(is_array($files) ? $files : (json_decode((string) $files, true) ?: []))))];
    }

    /**
     * `public_html/.htaccess (redirects, headers), public_html/blog/.htaccess (rewrites)`, in the
     * current language.
     *
     * @param  list<array<string, mixed>>  $files
     */
    public static function listed(array $files): string
    {
        return implode(', ', array_map(function (array $file): string {
            $rules = array_map(
                fn (string $rule) => Lang::has("errors/migration.htaccess_rule.{$rule}") ? __("errors/migration.htaccess_rule.{$rule}") : $rule,
                array_values(array_filter((array) ($file['rules'] ?? []), 'is_string')),
            );

            return (string) ($file['path'] ?? '.htaccess').($rules === [] ? '' : ' ('.implode(', ', $rules).')');
        }, $files));
    }

    /**
     * The sentences that say what this pair changes, from the source's facts (the preflight
     * check's detail, the notes). Empty for the same web server.
     *
     * @param  array<string, mixed>  $facts  `htaccess`, `web_config`
     * @return list<string>
     */
    public static function consequences(string $pair, string $source, string $target, array $facts): array
    {
        $labels = ['source' => self::label($source), 'target' => self::label($target)];
        $htaccess = array_values(array_filter((array) ($facts['htaccess'] ?? []), 'is_array'));
        $webConfig = (array) ($facts['web_config'] ?? []);
        $sentences = [];

        if ($pair === self::COMPATIBLE && $target === 'openlitespeed') {
            // Seen live (2026-12-15): a site's `Redirect` and `RewriteRule … [R=301]` from Apache did
            // nothing on the panel's OpenLiteSpeed vhost, even after a restart. With rules of its own
            // the move needs the user's confirmation ({@see confirmationNeeded()}).
            $sentences[] = $htaccess === []
                ? __('errors/migration.web_server_to_ols', $labels)
                : __('errors/migration.web_server_to_ols_confirm', $labels);
            $sentences[] = $htaccess === []
                ? __('errors/migration.web_server_to_nginx_none')
                : __('errors/migration.web_server_to_nginx_files', ['files' => self::listed($htaccess)]);
        } elseif ($pair === self::COMPATIBLE) {
            $sentences[] = __('errors/migration.web_server_htaccess_both', $labels);

            if ($htaccess !== []) {
                $sentences[] = __('errors/migration.web_server_htaccess_now_applied', ['source' => $labels['source'], 'files' => self::listed($htaccess)]);
            }
        } elseif ($pair === self::NEEDS_CONFIRMATION && $target === 'nginx') {
            $sentences[] = __('errors/migration.web_server_to_nginx', $labels);
            $sentences[] = $htaccess === []
                ? __('errors/migration.web_server_to_nginx_none')
                : __('errors/migration.web_server_to_nginx_files', ['files' => self::listed($htaccess)]);
        } elseif ($pair === self::NEEDS_CONFIRMATION) {
            $sentences[] = __('errors/migration.web_server_from_nginx', $labels);

            if ($htaccess !== []) {
                $sentences[] = __('errors/migration.web_server_htaccess_now_applied', ['source' => $labels['source'], 'files' => self::listed($htaccess)]);
            }
        }

        if ((bool) ($webConfig['custom'] ?? false)) {
            $sentences[] = __('errors/migration.web_server_custom_config', ['files' => implode(', ', (array) ($webConfig['files'] ?? [])) ?: '-']);
        }

        return $sentences;
    }

    /**
     * TARGET, every copy pass, after the config fixups: say what changed with the web server, and
     * keep WordPress's pretty links working where they come from `.htaccess`. Never throws.
     *
     * @param  array<string, mixed>  $facts  the source's facts file (`web_server`, `htaccess`, `web_config`)
     */
    public function afterCopy(SiteMigration $migration, Application $application, array $facts, bool $hasDatabase): void
    {
        try {
            $source = (string) ($facts['web_server'] ?? '');
            $target = (string) $this->target();
            $htaccess = array_values(array_filter((array) ($facts['htaccess'] ?? []), 'is_array'));
            $webConfig = (array) ($facts['web_config'] ?? []);

            if ($source !== '' && $target !== '' && $source !== $target) {
                $migration->addWarning('web_server_changed', ['source' => self::label($source), 'target' => self::label($target)]);

                if ($target === 'nginx' && $htaccess !== []) {
                    $migration->addWarning('htaccess_not_applied', ['files' => LocalizedText::capture(fn () => self::listed($htaccess))]);
                }

                // Rules the source's web server ignored now apply: Nginx reads no .htaccess, and
                // OpenLiteSpeed only part of one.
                if (($source === 'nginx' || ($source === 'openlitespeed' && $target === 'apache')) && $htaccess !== []) {
                    $migration->addWarning('htaccess_now_applied', ['source' => self::label($source), 'files' => LocalizedText::capture(fn () => self::listed($htaccess))]);
                }

                if ($target === 'openlitespeed' && $source !== 'nginx' && $htaccess !== []) {
                    $migration->addWarning('htaccess_partly_applied', ['files' => LocalizedText::capture(fn () => self::listed($htaccess))]);
                }
            }

            if ((bool) ($webConfig['custom'] ?? false)) {
                $migration->addWarning('web_config_not_copied', ['files' => implode(', ', (array) ($webConfig['files'] ?? [])) ?: '-']);
            }

            if ($application->site_type === 'wordpress' && $hasDatabase && in_array($target, self::HTACCESS, true)) {
                $this->wordpressHtaccess($migration, $application, $target);
            }
        } catch (Throwable $failure) {
            report($failure);
        }

        $migration->save();
    }

    /**
     * Apache and OpenLiteSpeed serve WordPress's pretty links from its `.htaccess` block, which a
     * site coming from Nginx usually lacks (WordPress writes it only where it sees mod_rewrite).
     * Written the way the installer and staging do (`wp rewrite flush --hard` with the panel's
     * mod_rewrite hint), as the site user, only when the block is missing.
     */
    private function wordpressHtaccess(SiteMigration $migration, Application $application, string $target): void
    {
        $user = $application->systemUser->username;
        $documentRoot = app(ApplicationProvisioner::class)->documentRoot($application);
        $path = rtrim($documentRoot, '/').'/.htaccess';
        $context = ['feature' => 'site_migration', 'role' => 'target', 'op' => 'wordpress_htaccess', 'migration' => $migration->uuid, 'application' => $application->id];

        if ($this->hasWordPressBlock($user, $path, $context)) {
            return;
        }

        app(ConfigFixups::class)->ensureWpCli($migration);

        $this->serverOps->run([
            'runuser', '-u', $user, '--',
            ...app(WpCli::class)->htaccessPrefix(),
            ...app(WpCli::class)->command($application),
            'rewrite', 'flush', '--hard', '--path='.$documentRoot, '--skip-plugins', '--skip-themes',
        ], $context, timeout: 120);

        $migration->addWarning(
            $this->hasWordPressBlock($user, $path, $context) ? 'htaccess_wordpress_added' : 'htaccess_wordpress_missing',
            ['target' => self::label($target)],
        );
    }

    /** @param  array<string, mixed>  $context */
    private function hasWordPressBlock(string $user, string $path, array $context): bool
    {
        $read = $this->serverOps->run(['runuser', '-u', $user, '--', 'cat', $path], $context, timeout: 15, expectedExitCodes: [1]);

        return $read->ok && $read->exitCode() === 0 && preg_match('/^\s*#\s*BEGIN\s+WordPress\b/im', $read->output()) === 1;
    }
}
