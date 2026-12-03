<?php

namespace App\Services\Server\WebConfig;

use App\Models\Application;
use App\Services\Server\WebServers\WebServerManager;

/**
 * Refuses vhost lines that would give whoever edits the vhost more than this site.
 *
 * The web server reads its configuration as root: `access_log /etc/cron.d/x` writes a root-owned
 * file anywhere, `alias /etc/;` serves any file, `load_module` / `LoadModule` loads code, a piped
 * log runs a command, `include` reads any file into the config, and a FastCGI or proxy socket of
 * another site runs PHP as that site's user. So editing a vhost is server-administrator power, and
 * the permission is Administrator-only by default; this is the seatbelt on top, not a sandbox.
 *
 * Only lines that differ from what the panel itself would write are checked: the panel's own
 * vhost always passes, whatever it contains.
 */
class DirectiveGuard
{
    public function __construct(private WebServerManager $webServers) {}

    /**
     * @param  array<string, string>  $files  what the user wants to write
     * @param  array<string, string>  $generated  what the panel would write (its lines always pass)
     * @return array<int, array{path: string, line: int, text: string, reason: string}>
     */
    public function refusals(Application $application, array $files, array $generated): array
    {
        $server = $this->webServers->driver()->name();
        $known = [];

        foreach ($generated as $contents) {
            foreach (preg_split('/\R/', $contents) ?: [] as $line) {
                $known[self::normalise($line)] = true;
            }
        }

        $context = [
            'home' => rtrim((string) $application->systemUser?->home_path, '/'),
            'logs' => array_values(array_unique(array_map(
                fn (string $path) => rtrim(dirname($path), '/'),
                array_values(array_filter($this->webServers->driver()->logPaths($application))),
            ))),
        ];

        $refusals = [];

        foreach ($files as $path => $contents) {
            foreach (preg_split('/\R/', $contents) ?: [] as $index => $line) {
                $normalised = self::normalise($line);

                if ($normalised === '' || isset($known[$normalised]) || str_starts_with($normalised, '#')) {
                    continue;
                }

                // nginx and OpenLiteSpeed allow several statements on one line
                // (`location /x { alias /etc/; }`); each is checked. Apache has one per line.
                $statements = $server === 'apache'
                    ? [$normalised]
                    : array_filter(array_map('trim', preg_split('/[;{}]/', $normalised) ?: []), fn (string $s) => $s !== '');

                $reason = null;

                foreach ($statements as $statement) {
                    $reason = match ($server) {
                        'apache' => $this->apache($statement, $context),
                        'openlitespeed' => $this->openLiteSpeed($statement, $context),
                        default => $this->nginx($statement, $context),
                    };

                    if ($reason !== null) {
                        break;
                    }
                }

                if ($reason !== null) {
                    $refusals[] = ['path' => $path, 'line' => $index + 1, 'text' => trim($line), 'reason' => $reason];
                }
            }
        }

        return $refusals;
    }

    /** @param  array{home: string, logs: array<int, string>}  $context */
    private function nginx(string $line, array $context): ?string
    {
        [$directive, $value] = self::split($line);

        return match (true) {
            $directive === 'load_module' => 'load_module',
            $directive === 'include' => 'include',
            str_contains($directive, 'lua') || str_starts_with($directive, 'perl') || str_starts_with($directive, 'js_') => 'scripting',
            in_array($directive, ['access_log', 'error_log'], true) => $this->logTarget($value, $context),
            in_array($directive, ['root', 'alias'], true) => $this->insideHome($value, $context),
            str_ends_with($directive, '_temp_path') => 'temp_path',
            in_array($directive, ['fastcgi_pass', 'proxy_pass', 'uwsgi_pass', 'scgi_pass', 'grpc_pass'], true)
                && str_contains($value, 'unix:') => 'socket',
            $directive === 'fastcgi_param' && preg_match('/^PHP_(ADMIN_)?VALUE\b/i', $value) === 1 => 'php_value',
            in_array($directive, ['ssl_certificate', 'ssl_certificate_key', 'ssl_trusted_certificate'], true) => $this->certificatePath($value),
            default => null,
        };
    }

    /** @param  array{home: string, logs: array<int, string>}  $context */
    private function apache(string $line, array $context): ?string
    {
        [$directive, $value] = self::split(ltrim($line, '<'));
        $directive = rtrim($directive, '>');

        return match (true) {
            in_array($directive, ['loadmodule', 'loadfile'], true) => 'load_module',
            in_array($directive, ['include', 'includeoptional'], true) => 'include',
            in_array($directive, ['customlog', 'errorlog', 'transferlog', 'globallog', 'forensiclog'], true) => $this->logTarget($value, $context),
            in_array($directive, ['documentroot', 'alias', 'aliasmatch', 'scriptalias', 'scriptaliasmatch', 'directory', 'directorymatch'], true) => $this->insideHome(self::lastPath($value), $context),
            in_array($directive, ['rewritemap', 'extfilterdefine', 'action', 'php_admin_value', 'php_admin_flag', 'php_value', 'php_flag'], true) => 'directive',
            (in_array($directive, ['sethandler', 'proxypass', 'proxypassmatch', 'proxypassreverse'], true)) && str_contains($value, 'unix:') => 'socket',
            in_array($directive, ['sslcertificatefile', 'sslcertificatekeyfile', 'sslcertificatechainfile', 'sslcacertificatefile'], true) => $this->certificatePath($value),
            default => null,
        };
    }

    /** @param  array{home: string, logs: array<int, string>}  $context */
    private function openLiteSpeed(string $line, array $context): ?string
    {
        [$directive, $value] = self::split($line);

        return match (true) {
            in_array($directive, ['path', 'cmd', 'include', 'extuser', 'extgroup', 'setuidmode', 'chrootmode', 'chrootpath', 'allowsetuid'], true) => 'directive',
            str_starts_with($directive, 'php_admin') => 'php_value',
            in_array($directive, ['vhroot', 'docroot'], true) => $this->insideHome($value, $context),
            $directive === 'filename' => $this->logTarget($value, $context),
            // `certChain` is a 0/1 switch, not a path.
            in_array($directive, ['keyfile', 'certfile', 'cacertfile'], true) => $this->certificatePath($value),
            default => null,
        };
    }

    /** @param  array{home: string, logs: array<int, string>}  $context */
    private function logTarget(string $value, array $context): ?string
    {
        $target = self::firstPath($value);

        if ($target === 'off' || str_starts_with($target, 'syslog:') || $target === 'stderr') {
            return null;
        }

        if (str_contains($value, '|')) {
            return 'piped_log';
        }

        foreach ([...$context['logs'], $context['home'] !== '' ? $context['home'].'/' : null] as $allowed) {
            if ($allowed !== null && $allowed !== '' && self::under($target, $allowed)) {
                return null;
            }
        }

        // OpenLiteSpeed's own variables for the site's folders.
        if (str_starts_with($target, '$VH_ROOT/')) {
            return str_contains($target, '..') ? 'log_path' : null;
        }

        return 'log_path';
    }

    /** @param  array{home: string, logs: array<int, string>}  $context */
    private function insideHome(string $value, array $context): ?string
    {
        $path = self::firstPath($value);

        if (preg_match('#^\$(VH_ROOT|DOC_ROOT)(/|$)#', $path) === 1 && ! str_contains($path, '..')) {
            return null;
        }

        return $context['home'] !== '' && self::under($path, $context['home'].'/') ? null : 'outside_home';
    }

    private function certificatePath(string $value): ?string
    {
        $path = self::firstPath($value);

        foreach (['/etc/letsencrypt/', '/etc/ssl/'] as $allowed) {
            if (self::under($path, $allowed)) {
                return null;
            }
        }

        return 'certificate_path';
    }

    /** No `..`, no variables, and inside the directory (or the directory itself). */
    private static function under(string $path, string $directory): bool
    {
        if ($path === '' || str_contains($path, '..') || str_contains($path, '$') || ! str_starts_with($path, '/')) {
            return false;
        }

        return str_starts_with(rtrim($path, '/').'/', rtrim($directory, '/').'/');
    }

    /** @return array{0: string, 1: string} lower-cased directive, the rest */
    private static function split(string $line): array
    {
        $parts = preg_split('/\s+/', $line, 2) ?: [''];

        return [strtolower($parts[0]), rtrim(trim($parts[1] ?? ''), ';{ ')];
    }

    private static function firstPath(string $value): string
    {
        $first = preg_split('/\s+/', trim($value), 2)[0] ?? '';

        return trim($first, "\"';");
    }

    private static function lastPath(string $value): string
    {
        $parts = preg_split('/\s+/', trim(rtrim($value, '>')));

        return trim((string) end($parts), "\"';");
    }

    private static function normalise(string $line): string
    {
        return trim(preg_replace('/\s+/', ' ', $line) ?? $line);
    }
}
