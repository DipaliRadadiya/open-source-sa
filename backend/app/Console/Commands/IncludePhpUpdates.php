<?php

namespace App\Console\Commands;

use App\Services\Server\Php\PhpUpdateOrigins;
use Illuminate\Console\Command;

/**
 * Put PHP's repository into the automatic security updates ({@see PhpUpdateOrigins}).
 *
 * Run by the panel's updater (`include_php_updates`, after `switch_php_repository`), so a server
 * installed before install.sh wrote the drop-in gets it too. Idempotent. A failure reports and
 * exits 1, and the updater carries on: the automatic updates keep covering Ubuntu's own packages.
 */
class IncludePhpUpdates extends Command
{
    protected $signature = 'runtimes:include-php-updates';

    protected $description = "Let the automatic security updates install PHP's security releases (within each installed PHP version)";

    public function handle(PhpUpdateOrigins $origins): int
    {
        $outcome = $origins->apply();

        $repository = $outcome['source'] === 'litespeed'
            ? "LiteSpeed's repository (lsphp; the openlitespeed web server stays a manual upgrade)"
            : 'packages.sury.org';

        if ($outcome['status'] === PhpUpdateOrigins::FAILED) {
            $this->error(sprintf(
                '%s could not be written (reference %s). PHP updates still need a manual upgrade; the next panel update tries again.',
                $outcome['path'],
                $outcome['reference'] ?? 'none',
            ));

            return self::FAILURE;
        }

        $this->info($outcome['status'] === PhpUpdateOrigins::WRITTEN
            ? "The automatic security updates now include PHP from {$repository} ({$outcome['path']})."
            : "The automatic security updates already include PHP from {$repository}. Nothing to do.");

        return self::SUCCESS;
    }
}
