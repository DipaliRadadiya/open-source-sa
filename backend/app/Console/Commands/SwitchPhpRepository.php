<?php

namespace App\Console\Commands;

use App\Services\Server\Php\PhpRepository;
use Illuminate\Console\Command;

/**
 * Move PHP off the deprecated ondrej/php PPA onto packages.sury.org ({@see PhpRepository}).
 *
 * Run by the panel's updater, so a server installed before install.sh switched gets there too.
 * Idempotent. A failure reports and exits 1, and the updater carries on: PHP keeps running from
 * wherever it came from.
 */
class SwitchPhpRepository extends Command
{
    protected $signature = 'runtimes:switch-php-repository';

    protected $description = 'Move PHP from the deprecated ondrej/php PPA to packages.sury.org, and upgrade the packages it built';

    public function handle(PhpRepository $repository): int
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

            return self::FAILURE;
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

            return self::FAILURE;
        }

        return self::SUCCESS;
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
