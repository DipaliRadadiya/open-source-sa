<?php

namespace App\Console\Commands;

use App\Contracts\PhpStack;
use App\Services\Server\Capabilities\ServerCapabilities;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Process;

/**
 * Stop and disable the distro PHP-FPM on a server whose stack hosts no PHP sites (MERN, Docker), as
 * install.sh now does, on a server installed before it did.
 *
 * Nothing uses it there: the panel runs on its own FPM master (panel-fpm), and such a stack cannot
 * have a PHP site. Left running it cost memory and showed in Services as an "Always on" service.
 * Nothing to do on a stack that hosts PHP sites, or when it is already stopped and disabled.
 *
 * Runs as root (it changes system units). Idempotent.
 */
class PanelIdlePhpFpm extends Command
{
    protected $signature = 'panel:idle-php-fpm
        {--dry-run : Report what would be stopped, without changing anything}';

    protected $description = 'Stop the distro PHP-FPM on a stack that hosts no PHP sites';

    public function handle(ServerCapabilities $capabilities, PhpStack $stack): int
    {
        if ($capabilities->hosts('php')) {
            $this->info('This server hosts PHP sites; PHP-FPM stays as it is.');

            return self::SUCCESS;
        }

        $units = array_values(array_filter(array_map(
            fn (string $version) => $stack->serviceName($version),
            $stack->versions(),
        )));

        $busy = array_values(array_filter($units, fn (string $unit) => $this->running($unit) || $this->enabled($unit)));

        if ($busy === []) {
            $this->info('PHP-FPM is already stopped here.');

            return self::SUCCESS;
        }

        if ($this->option('dry-run')) {
            $this->line('Would stop and disable: '.implode(', ', $busy).'.');

            return self::SUCCESS;
        }

        foreach ($busy as $unit) {
            if (Process::run(['systemctl', 'disable', '--now', $unit])->failed()) {
                $this->warn("{$unit} could not be stopped; it keeps running.");

                continue;
            }

            $this->info("Stopped and disabled {$unit} (nothing on this server uses it).");
        }

        return self::SUCCESS;
    }

    private function running(string $unit): bool
    {
        return Process::run(['systemctl', 'is-active', '--quiet', $unit])->successful();
    }

    private function enabled(string $unit): bool
    {
        return Process::run(['systemctl', 'is-enabled', '--quiet', $unit])->successful();
    }
}
