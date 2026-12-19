<?php

namespace App\Services\Panel;

/**
 * The `composer install` lines of the self-updaters, with a longer download limit and retries.
 *
 * Composer gives each file max(default_socket_timeout, 300) seconds. google/apiclient-services is a
 * ~50 MB zip from codeload.github.com, and at the 77-100 KB/s GitHub sometimes gives it needs about
 * ten minutes: installs stopped with "curl error 28". It ships
 * a new version almost weekly, so an update that moves composer.lock downloads it again. install.sh
 * gets the same limit (COMPOSER_DOWNLOAD_TIMEOUT) and retries with its own run_retry.
 *
 * Run through the panel's PHP, not composer's `#!/usr/bin/env php` shebang: `-d` needs the
 * interpreter, and the shebang may pick another PHP.
 */
class ComposerInstall
{
    /** Seconds composer may spend on one download; the same default as install.sh. */
    public const DOWNLOAD_TIMEOUT = 1800;

    /** Tries in all, the last one outside any condition. */
    public const TRIES = 3;

    /**
     * install.sh's composer_stall_guard, byte for byte: stops a composer whose session has read and
     * written nothing for COMPOSER_STALL_SECONDS (120), so a stalled download costs two minutes
     * instead of the whole DOWNLOAD_TIMEOUT. A test keeps the two copies equal.
     */
    public const GUARD = <<<'BASH'
composer_stall_guard() {
    local limit="${COMPOSER_STALL_SECONDS:-120}" every="${COMPOSER_STALL_CHECK:-10}"
    local pid last="" idle=0 now rc=0
    setsid -w "$@" &
    pid=$!
    while kill -0 "$pid" 2>/dev/null; do
        sleep "$every"
        now="$(for p in $(pgrep -s "$pid" 2>/dev/null); do cat "/proc/$p/io" 2>/dev/null; done | awk '/^(rchar|wchar):/ { s += $2; n++ } END { if (n) print s }')" || now=""
        if [ -n "$now" ] && [ "$now" = "$last" ]; then
            idle=$((idle + every))
        else
            idle=0
            last="$now"
        fi
        if [ "$idle" -ge "$limit" ]; then
            echo "composer read and wrote nothing for ${idle}s (a stalled download); stopping it to try again" >&2
            kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
            sleep 2
            kill -KILL -- "-$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
            return 75
        fi
    done
    wait "$pid" || rc=$?
    return "$rc"
}
BASH;

    /**
     * Bash for an update step: up to three tries, and a failure of the last one still trips the
     * script's `trap rollback ERR` under `set -e`.
     *
     * The first tries are `if` conditions, where a failure neither trips ERR nor stops `set -e`. The
     * last is the command after a `||`, which bash does treat as a failure: run as a condition, a
     * broken update would carry on with half a vendor/ instead of rolling back.
     *
     * @param  string  $asUser  `sudo -u panel -H ` (or the dry-run echo), trailing space included
     */
    public static function retrying(string $asUser, string $php, string $directory): string
    {
        $command = self::command($asUser, $php, $directory);
        $early = self::TRIES - 1;
        $tries = self::TRIES;

        $guard = self::GUARD;

        return <<<BASH
        {$guard}
                COMPOSER_BIN="\$(command -v composer || echo /usr/local/bin/composer)"
                COMPOSER_OK=0
                for COMPOSER_TRY in \$(seq 1 {$early}); do
                    if {$command}; then COMPOSER_OK=1; break; fi
                    echo "composer install failed (try \$COMPOSER_TRY of {$tries}), trying again in \$((COMPOSER_TRY * 10))s"
                    sleep \$((COMPOSER_TRY * 10))
                done
                [ "\$COMPOSER_OK" = 1 ] || {$command}
        BASH;
    }

    /**
     * One try, for the rollback path, which appends its own `|| true` (a rollback must finish).
     *
     * @param  string  $asUser  as for {@see retrying()}
     */
    public static function once(string $asUser, string $php, string $directory): string
    {
        return self::GUARD."\n"
            .'COMPOSER_BIN="$(command -v composer || echo /usr/local/bin/composer)"; '
            .self::command($asUser, $php, $directory);
    }

    private static function command(string $asUser, string $php, string $directory): string
    {
        return 'composer_stall_guard '.$asUser.$php.' -d default_socket_timeout='.self::DOWNLOAD_TIMEOUT
            .' "$COMPOSER_BIN" install --no-dev --no-interaction --prefer-dist --optimize-autoloader -d '.$directory;
    }
}
