<?php

namespace App\Services\Panel;

/**
 * The `composer install` lines of the self-updaters, with a longer download limit and retries.
 *
 * Composer gives each file max(default_socket_timeout, 300) seconds. google/apiclient-services is a
 * ~50 MB zip from codeload.github.com, and at the 77-100 KB/s GitHub sometimes gives it needs about
 * ten minutes: installs stopped with "curl error 28" (2026-12-05: 2 of 2 fresh installs). It ships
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

        return <<<BASH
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
        return 'COMPOSER_BIN="$(command -v composer || echo /usr/local/bin/composer)"; '
            .self::command($asUser, $php, $directory);
    }

    private static function command(string $asUser, string $php, string $directory): string
    {
        return $asUser.$php.' -d default_socket_timeout='.self::DOWNLOAD_TIMEOUT
            .' "$COMPOSER_BIN" install --no-dev --no-interaction --prefer-dist --optimize-autoloader -d '.$directory;
    }
}
