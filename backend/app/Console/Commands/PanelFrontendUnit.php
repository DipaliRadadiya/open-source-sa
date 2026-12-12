<?php

namespace App\Console\Commands;

use App\Services\Panel\FrontendUnit;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Process;

/**
 * Bring the panel's web interface unit up to what install.sh now writes.
 *
 * Two lines, each added by install.sh after servers were already installed:
 * `HOSTNAME=127.0.0.1` (without it the interface listened on every address) and
 * `NoNewPrivileges=yes` (review finding S1: the interface's processes could
 * use the panel account's root-equivalent sudo grant). This adds whichever is
 * missing and reloads systemd. It does not restart the interface: the updater
 * and the deploy runbook both restart it straight after, and that restart is
 * when the change applies.
 *
 * Also gives the interface its branding secret (FrontendUnit): creates the
 * root:{panel} 0640 env file once, keeps an existing secret, and adds the
 * `EnvironmentFile=` line. The interface reads it at that same restart.
 *
 * Runs as root (the unit is root's). Idempotent.
 */
class PanelFrontendUnit extends Command
{
    protected $signature = 'panel:frontend-unit
        {--dry-run : Report whether the unit is current, without writing}';

    protected $description = "Make the panel's web interface listen on 127.0.0.1 only, without sudo";

    public function handle(FrontendUnit $frontend): int
    {
        $path = $frontend->unitPath();

        if (! is_file($path)) {
            $this->warn("{$path} does not exist; nothing to change.");

            return self::SUCCESS;
        }

        $this->ensureSecret($frontend->envFilePath());

        $desired = FrontendUnit::desired((string) file_get_contents($path), $frontend->envFilePath());

        if ($desired === null) {
            $this->info("{$path} is up to date.");

            return self::SUCCESS;
        }

        if ($this->option('dry-run')) {
            $this->line("{$path} would be updated (loopback only, no new privileges, branding secret file).");

            return self::SUCCESS;
        }

        // Temporary file beside the unit and a rename: a half-written unit is
        // an interface systemd will not start.
        $temporary = $path.'.panel-tmp';

        if (file_put_contents($temporary, $desired) === false || ! rename($temporary, $path)) {
            @unlink($temporary);
            $this->error("Could not write {$path}; the interface keeps listening as before.");

            return self::FAILURE;
        }

        $reload = Process::timeout(30)->run(['systemctl', 'daemon-reload']);

        if ($reload->failed()) {
            $this->warn('systemctl daemon-reload failed: '.trim($reload->errorOutput()));
        }

        $this->info("{$path} is updated: loopback only, no new privileges, branding secret file (applies at the next restart of the interface).");

        return self::SUCCESS;
    }

    /**
     * The interface's branding secret, created once. An existing secret is kept (the running
     * interface already has it); other lines in the file are kept too. Never fails the command:
     * without the secret the branding still refreshes, only not at once.
     */
    private function ensureSecret(string $file): void
    {
        $current = is_file($file) ? (string) file_get_contents($file) : '';

        if (FrontendUnit::secretFrom($current) !== null) {
            return;
        }

        if ($this->option('dry-run')) {
            $this->line("{$file} would get the interface's branding secret.");

            return;
        }

        $contents = ($current === '' ? '' : rtrim($current)."\n")
            .FrontendUnit::SECRET_VARIABLE.'='.bin2hex(random_bytes(32))."\n";
        $temporary = $file.'.panel-tmp';

        // 0640 before the secret is in it, and renamed into place: never readable by everyone.
        if (! is_dir(dirname($file)) || @file_put_contents($temporary, '') === false || ! @chmod($temporary, 0640)
            || @file_put_contents($temporary, $contents) === false || ! @rename($temporary, $file)) {
            @unlink($temporary);
            $this->warn("Could not write {$file}; branding changes reach the interface within the hour instead.");

            return;
        }

        // The backend runs as the panel account and reads it to call the interface.
        if (! @chgrp($file, (string) config('panel_update.app_user', 'panel'))) {
            $this->warn("Could not give {$file} to the panel account's group; the backend cannot read it.");
        }

        $this->info("{$file} now holds the interface's branding secret (applies at the next restart of the interface).");
    }
}
