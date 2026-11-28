<?php

namespace App\Console\Commands;

use App\Services\Panel\NginxAccessLog;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Process;

/**
 * Give the panel's nginx traffic its own access log, as install.sh now does, on a server
 * installed before it did. Until then every panel request landed in /var/log/nginx/access.log,
 * which the Logs screen shows as the sites' access log.
 *
 * Writes the panel's location snippets, tests the whole config and reloads nginx; a failed test
 * puts the snippets back as they were. Nothing to do without nginx, or when already done.
 *
 * Runs as root (the snippets are root's). Idempotent.
 */
class PanelNginxAccessLog extends Command
{
    protected $signature = 'panel:nginx-access-log
        {--dry-run : Report whether the panel logs to its own file, without writing}';

    protected $description = "Log the panel's own nginx traffic to a file of its own";

    public function handle(NginxAccessLog $log): int
    {
        if (! is_file($log->apiSnippet())) {
            $this->info($log->apiSnippet().' does not exist (not an nginx server); nothing to change.');

            return self::SUCCESS;
        }

        $single = NginxAccessLog::singleHost((string) @file_get_contents($log->siteConfig()));
        $files = $single ? [$log->apiSnippet()] : [$log->apiSnippet(), $log->webSnippet()];

        $changes = [];
        foreach ($files as $path) {
            $current = is_file($path) ? (string) file_get_contents($path) : null;
            $desired = $current === null ? null : $log->desired($current);

            if ($desired !== null) {
                $changes[$path] = [$current, $desired];
            }
        }

        if ($changes === []) {
            $this->info('The panel already logs to a file of its own.');

            return self::SUCCESS;
        }

        if ($this->option('dry-run')) {
            $this->line('Would add "'.$log->line().'" to '.implode(', ', array_keys($changes)).'.');

            return self::SUCCESS;
        }

        foreach ($changes as $path => [, $desired]) {
            if (! $this->write($path, $desired)) {
                $this->restore($changes);
                $this->error("Could not write {$path}; nothing changed.");

                return self::FAILURE;
            }
        }

        // Tested before the reload: a config nginx refuses would take the panel down with it.
        if (Process::run(['nginx', '-t'])->failed()) {
            $this->restore($changes);
            $this->error('nginx refused the new config; the snippets were put back as they were.');

            return self::FAILURE;
        }

        Process::run(['systemctl', 'reload', 'nginx']);

        $this->info('The panel now logs to /var/log/nginx/'.$log->slug().'-access.log.');

        return self::SUCCESS;
    }

    /** Temporary file and a rename, so nginx never reads a half-written snippet. */
    private function write(string $path, string $contents): bool
    {
        $temporary = $path.'.panel-tmp';

        if (file_put_contents($temporary, $contents) === false || ! chmod($temporary, 0644) || ! rename($temporary, $path)) {
            @unlink($temporary);

            return false;
        }

        return true;
    }

    /** @param  array<string, array{0: string, 1: string}>  $changes */
    private function restore(array $changes): void
    {
        foreach ($changes as $path => [$original]) {
            $this->write($path, $original);
        }
    }
}
