<?php

namespace App\Console\Commands;

use App\Services\Panel\UpdateRestarts;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Process;

/**
 * Apply Ubuntu's library updates to PHP-FPM and the web server once and gently, as install.sh now
 * sets up, on a server installed before (see UpdateRestarts).
 *
 * Writes needrestart's exception, the refresh script, its unit and the apt hook, and gives the
 * panel's own PHP-FPM master a reload grace. Writes only what differs; the grace applies when the
 * updater restarts the panel straight after. Runs as root. Idempotent; never fatal.
 */
class PanelUpdateRestarts extends Command
{
    protected $signature = 'panel:update-restarts
        {--dry-run : Report what would be written, without changing anything}';

    protected $description = 'Refresh PHP-FPM and the web server once after Ubuntu updates, without 502s';

    public function handle(): int
    {
        $slug = (string) config('panel_update.slug', 'panel');
        // '' on a server; a temporary directory in tests.
        $root = rtrim((string) config('panel_update.update_restarts_root', ''), '/');

        if (preg_match('/\A[a-z0-9][a-z0-9-]*\z/', $slug) !== 1) {
            $this->warn("PANEL_SLUG '{$slug}' is not a plain name; nothing changed.");

            return self::SUCCESS;
        }

        $files = [
            $root.UpdateRestarts::scriptPath($slug) => [UpdateRestarts::script($slug), 0755],
            $root.UpdateRestarts::unitPath($slug) => [UpdateRestarts::unit($slug), 0644],
            $root.UpdateRestarts::aptHookPath($slug) => [UpdateRestarts::aptHook($slug), 0644],
        ];

        // A server without needrestart has nothing restarting services after each package.
        if (is_dir(dirname($root.UpdateRestarts::needrestartConfPath($slug)))) {
            $files[$root.UpdateRestarts::needrestartConfPath($slug)] = [UpdateRestarts::needrestartConf($slug), 0644];
        }

        $master = $root.UpdateRestarts::masterConfPath((string) config('panel_update.php_version', '8.4'), $slug);
        $graced = is_file($master) ? UpdateRestarts::masterWithGrace((string) file_get_contents($master)) : null;

        if ($graced !== null) {
            $files[$master] = [$graced, fileperms($master) & 0777];
        }

        $changed = array_filter($files, fn (array $file, string $path) => ! is_file($path) || file_get_contents($path) !== $file[0], ARRAY_FILTER_USE_BOTH);

        if ($changed === []) {
            $this->info('PHP-FPM and the web server are already refreshed once after Ubuntu updates.');

            return self::SUCCESS;
        }

        if ($this->option('dry-run')) {
            $this->line('Would write: '.implode(', ', array_keys($changed)).'.');

            return self::SUCCESS;
        }

        $written = 0;

        foreach ($changed as $path => [$contents, $mode]) {
            // Beside the target and renamed: a half-written apt hook would break every apt run.
            $temporary = $path.'.panel-tmp';

            if (! is_dir(dirname($path)) || file_put_contents($temporary, $contents) === false || ! chmod($temporary, $mode) || ! rename($temporary, $path)) {
                @unlink($temporary);
                $this->warn("Could not write {$path}.");

                continue;
            }

            $written++;
        }

        if (isset($changed[$root.UpdateRestarts::unitPath($slug)])) {
            Process::run(['systemctl', 'daemon-reload']);
        }

        // An apt run already going read its hooks before ours existed: refresh once now. The script
        // waits until apt is done and does nothing when no service is on an old library.
        if ($written > 0) {
            Process::run(['systemctl', 'start', '--no-block', "{$slug}-apply-updates.service"]);
        }

        $this->info("Updated {$written} file(s): PHP-FPM and the web server are refreshed once after Ubuntu updates.");

        return self::SUCCESS;
    }
}
