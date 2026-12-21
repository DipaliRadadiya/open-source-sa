<?php

namespace App\Console\Commands;

use App\Services\Server\Php\PhpRepository;
use App\Services\Server\Php\PhpUpdateOrigins;
use Illuminate\Console\Command;

/**
 * Move PHP off the deprecated ondrej/php PPA onto packages.sury.org ({@see PhpRepository}), and put
 * PHP's repository into the automatic security updates ({@see PhpUpdateOrigins}).
 *
 * Run by the panel's updater, so a server installed before install.sh did both gets there too.
 *
 * One command, not a second update step: the update script is rendered by the release being
 * updated FROM, so a step added to UpdateScript::STEPS runs only from the update after the one that
 * brings it. This command runs on the first update as well, through `panel:configure-services`
 * (`panel_update.update_repairs`), which every release's update script since v8.0.20 calls.
 *
 * Idempotent. The two halves are independent: the automatic-updates file is written whether or not
 * the move happened (on OpenLiteSpeed there is nothing to move). A failure in either reports and
 * exits 1, and the updater carries on: PHP keeps running from wherever it came from.
 */
class SwitchPhpRepository extends Command
{
    protected $signature = 'runtimes:switch-php-repository';

    protected $description = "Move PHP from the deprecated ondrej/php PPA to packages.sury.org, upgrade the packages it built, and let the automatic security updates install PHP's security releases";

    public function handle(PhpRepository $repository, PhpUpdateOrigins $origins): int
    {
        $switched = $this->switchRepository($repository);
        $included = $this->includeInUpdates($origins);

        return $switched && $included ? self::SUCCESS : self::FAILURE;
    }

    /**
     * PHP's repository in the automatic security updates; true unless the file could not be written.
     */
    private function includeInUpdates(PhpUpdateOrigins $origins): bool
    {
        $outcome = $origins->apply();

        $repository = $outcome['source'] === 'litespeed'
            ? "LiteSpeed's repository (lsphp; the openlitespeed web server stays a manual upgrade)"
            : 'packages.sury.org';

        if ($outcome['status'] === PhpUpdateOrigins::FAILED) {
            $this->error(sprintf(
                "PHP's security releases were not added to the automatic updates: %s could not be written (reference %s). PHP updates still need a manual upgrade; the next panel update tries again.",
                $outcome['path'],
                $outcome['reference'] ?? 'none',
            ));

            return false;
        }

        $this->info($outcome['status'] === PhpUpdateOrigins::WRITTEN
            ? "The automatic security updates now include PHP from {$repository} ({$outcome['path']})."
            : "The automatic security updates already include PHP from {$repository}.");

        return true;
    }

    /** The move off the PPA; true unless it failed. */
    private function switchRepository(PhpRepository $repository): bool
    {
        $outcome = $repository->switchFromPpa();

        if ($outcome['status'] === PhpRepository::FAILED) {
            $reference = $outcome['reference'] !== null ? " (reference {$outcome['reference']})" : '';

            $this->error($outcome['reason'] === 'retire_failed'
                ? "packages.sury.org was added for PHP, but the PPA's files could not all be moved{$reference}. The next panel update finishes the move."
                : sprintf(
                    'PHP was not moved off the deprecated ondrej/php PPA: %s%s. Nothing was changed; PHP still comes from the PPA.',
                    $this->explain((string) $outcome['reason']),
                    $reference,
                ));

            if ($outcome['reason'] === 'not_published') {
                $this->line('Asked apt about: '.implode(', ', $outcome['unpublished']));
            }

            return false;
        }

        if ($outcome['status'] === PhpRepository::SWITCHED) {
            $this->info(sprintf(
                'PHP now comes from packages.sury.org. The deprecated ondrej/php PPA was moved to %s.',
                (string) config('server.runtimes.php.repository.retired_dir'),
            ));

            foreach ($outcome['unpublished'] as $package) {
                $this->warn("packages.sury.org does not publish {$package} for this release; it stays as installed.");
            }
        } elseif ($outcome['upgraded'] === [] && $outcome['upgrade_failed'] === null) {
            $this->info('No ondrej/php PPA on this server, and no PHP package left on its build. Nothing to do.');
        }

        if ($outcome['upgraded'] !== []) {
            $this->info(sprintf('Upgraded %d PHP package(s) to the current packages.sury.org build.', count($outcome['upgraded'])));
        }

        if ($outcome['upgrade_failed'] !== null) {
            $this->error("Upgrading the PHP packages failed (reference {$outcome['upgrade_failed']}). The next panel update tries again.");

            return false;
        }

        return true;
    }

    private function explain(string $reason): string
    {
        return match ($reason) {
            'inspect_failed' => 'the panel could not look at the server\'s apt sources',
            'codename_unknown' => 'the Ubuntu release could not be read from /etc/os-release',
            'key_download_failed' => 'packages.sury.org\'s signing key could not be downloaded',
            'key_unexpected' => 'the downloaded signing key is not the pinned one',
            'keyring_failed' => 'the signing key could not be installed',
            'list_failed' => 'the repository list could not be written',
            'not_published' => 'apt does not offer the installed PHP from packages.sury.org',
            default => $reason,
        };
    }
}
