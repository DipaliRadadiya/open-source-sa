<?php

namespace App\Services\Panel;

/**
 * The panel's web interface unit, and the lines it must carry.
 *
 * Loopback: Next's standalone server binds `process.env.HOSTNAME || '0.0.0.0'`, so without
 * `HOSTNAME` the interface answers on every address. Every web server reaches it on 127.0.0.1.
 *
 * `NoNewPrivileges=yes`: the unit runs as the panel account, whose sudo grant is root-equivalent;
 * the interface never needs sudo, so a code-execution bug in Next must not reach root.
 *
 * Strict asset copy: a trailing `|| true` covered the whole `&&` chain, so a failed copy of
 * `.next/static` started an interface with no CSS or JS. Only the optional `public/` may be skipped.
 *
 * `EnvironmentFile=-/etc/{slug}-frontend.env`: the secret the backend sends when it tells the
 * interface to drop its copy of the branding (`POST /api/internal/branding-revalidate`). Kept out
 * of the unit, which every account can read: the file is root:{panel} 0640, so the backend reads
 * it and site users do not. The `-` lets the interface start without it (no instant refresh then).
 */
class FrontendUnit
{
    public const LISTEN = 'Environment=HOSTNAME=127.0.0.1';

    public const NO_NEW_PRIVILEGES = 'NoNewPrivileges=yes';

    public const ASSET_COPY = "ExecStartPre=/bin/sh -c 'mkdir -p .next/standalone/.next && rm -rf .next/standalone/.next/static .next/standalone/public && cp -a .next/static .next/standalone/.next/static && if [ -d public ]; then cp -a public .next/standalone/public; fi'";

    /** The line install.sh wrote before the strict copy, the only one replaced. */
    public const LEGACY_ASSET_COPY = "ExecStartPre=/bin/sh -c 'mkdir -p .next/standalone/.next && rm -rf .next/standalone/.next/static .next/standalone/public && cp -a .next/static .next/standalone/.next/static && cp -a public .next/standalone/public 2>/dev/null || true'";

    /** The variable the interface reads the secret from; the frontend names it. */
    public const SECRET_VARIABLE = 'BRANDING_REVALIDATE_SECRET';

    /** Next's own default when a unit sets no PORT, and install.sh's FRONTEND_PORT. */
    public const DEFAULT_PORT = 3100;

    public function service(): string
    {
        return (string) config('panel_update.services.frontend', 'panel-frontend.service');
    }

    public function unitPath(): string
    {
        return rtrim((string) config('server.applications.systemd_dir', '/etc/systemd/system'), '/').'/'.$this->service();
    }

    /** `/etc/panel-frontend.env` for `panel-frontend.service`; install.sh writes the same path. */
    public function envFilePath(): string
    {
        return rtrim((string) config('panel_update.frontend_env_dir', '/etc'), '/').'/'.basename($this->service(), '.service').'.env';
    }

    public static function envFileLine(string $path): string
    {
        return 'EnvironmentFile=-'.$path;
    }

    /**
     * The secret in an env file's contents, or null when it has none of at least 32 characters.
     * The last assignment, as systemd reads the file: the backend must send what the interface got.
     */
    public static function secretFrom(string $contents): ?string
    {
        if (preg_match_all('/^'.self::SECRET_VARIABLE.'=(.*)$/m', $contents, $m) < 1) {
            return null;
        }

        $last = rtrim((string) end($m[1]), " \t\r");

        return preg_match('/\A[A-Za-z0-9]{32,128}\z/', $last) === 1 ? $last : null;
    }

    /** The port the unit gives the interface. */
    public static function portFrom(string $unit): int
    {
        return preg_match('/^\s*Environment=["\']?PORT=(\d{1,5})\b/m', $unit, $m) === 1 && (int) $m[1] > 0 && (int) $m[1] < 65536
            ? (int) $m[1]
            : self::DEFAULT_PORT;
    }

    /**
     * The unit with every line it is missing, or null when there is nothing
     * to do. $envFile: add the secret file too (panel:frontend-unit passes it).
     */
    public static function desired(string $unit, ?string $envFile = null): ?string
    {
        $changed = false;
        $steps = [self::withLoopback(...), self::withNoNewPrivileges(...), self::withStrictAssetCopy(...)];

        if ($envFile !== null) {
            $steps[] = fn (string $unit) => self::withEnvFile($unit, $envFile);
        }

        foreach ($steps as $apply) {
            $next = $apply($unit);

            if ($next !== null) {
                $unit = $next;
                $changed = true;
            }
        }

        return $changed ? $unit : null;
    }

    /**
     * The unit with the loopback line added after `Environment=PORT=`, or null when there is
     * nothing to do: already there, the unit sets its own HOSTNAME (left alone), or it has no
     * PORT line to anchor on.
     */
    public static function withLoopback(string $unit): ?string
    {
        if (preg_match('/^\s*Environment=["\']?HOSTNAME=/m', $unit) === 1
            || preg_match('/^\s*Environment=["\']?PORT=.*$/m', $unit, $port, PREG_OFFSET_CAPTURE) !== 1) {
            return null;
        }

        $end = $port[0][1] + strlen($port[0][0]);

        return substr($unit, 0, $end)."\n".self::LISTEN.substr($unit, $end);
    }

    /**
     * The unit with `NoNewPrivileges=yes` added at the end of [Service], or
     * null when there is nothing to do: the unit already says either way (an
     * operator's `no` is left alone), or it has no [Service] section.
     */
    public static function withNoNewPrivileges(string $unit): ?string
    {
        if (preg_match('/^\s*NoNewPrivileges\s*=/m', $unit) === 1
            || preg_match('/^\[Service\][ \t]*$/m', $unit, $service, PREG_OFFSET_CAPTURE) !== 1) {
            return null;
        }

        // The end of [Service]: the next section header, or the end of file.
        $from = $service[0][1] + strlen($service[0][0]);
        $end = preg_match('/^\[/m', $unit, $next, PREG_OFFSET_CAPTURE, $from) === 1 ? $next[0][1] : strlen($unit);

        $body = rtrim(substr($unit, 0, $end));
        $rest = substr($unit, $end);

        return $body."\n".self::NO_NEW_PRIVILEGES."\n".($rest === '' ? '' : "\n".$rest);
    }

    /**
     * The unit with `EnvironmentFile=-{path}` added after the PORT (and loopback) line, or null
     * when there is nothing to do: the unit already reads that file, or has no PORT line.
     */
    public static function withEnvFile(string $unit, string $path): ?string
    {
        if (preg_match('/^\s*EnvironmentFile=-?'.preg_quote($path, '/').'\s*$/m', $unit) === 1) {
            return null;
        }

        $anchor = preg_match('/^'.preg_quote(self::LISTEN, '/').'$/m', $unit, $line, PREG_OFFSET_CAPTURE) === 1
            || preg_match('/^\s*Environment=["\']?PORT=.*$/m', $unit, $line, PREG_OFFSET_CAPTURE) === 1;

        if (! $anchor) {
            return null;
        }

        $end = $line[0][1] + strlen($line[0][0]);

        return substr($unit, 0, $end)."\n".self::envFileLine($path).substr($unit, $end);
    }

    /**
     * The unit with install.sh's old asset copy replaced, or null when it does
     * not have that exact line: already current, or changed by an operator
     * (left alone).
     */
    public static function withStrictAssetCopy(string $unit): ?string
    {
        $legacy = '/^'.preg_quote(self::LEGACY_ASSET_COPY, '/').'$/m';

        return preg_match($legacy, $unit) === 1
            ? (string) preg_replace_callback($legacy, fn () => self::ASSET_COPY, $unit, 1)
            : null;
    }
}
