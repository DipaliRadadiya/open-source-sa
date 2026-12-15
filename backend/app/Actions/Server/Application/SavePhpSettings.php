<?php

namespace App\Actions\Server\Application;

use App\Exceptions\Server\PhpSettingsRefused;
use App\Http\Requests\Server\Application\SavePhpSettingsRequest;
use App\Models\Application;
use App\Models\ApplicationPhpSettings;
use App\Services\Server\Php\PoolIsolator;
use App\Services\Server\Php\PoolManager;

/**
 * Put a site's PHP settings in force: the pool file on PHP-FPM, the site's own ini (written with
 * the vhost) on OpenLiteSpeed. The PHP Settings screen and a site migration both save through
 * here, so a moved site's settings pass the same pool test and land in the same files as a
 * setting typed on the screen.
 *
 * `$data` must already be validated ({@see SavePhpSettingsRequest}).
 */
class SavePhpSettings
{
    public function __construct(
        private PoolManager $pools,
        private PoolIsolator $isolator,
    ) {}

    /**
     * The values in force before and after (an unset limit is the pool's default) come back for
     * the caller's activity entry.
     *
     * @param  array<string, mixed>  $data
     * @return array{before: array<string, mixed>, after: array<string, mixed>, keys: list<string>}
     *
     * @throws PhpSettingsRefused
     */
    public function execute(Application $application, array $data): array
    {
        $version = $data['php_version'] ?? null;
        unset($data['php_version']);

        // True when the settings live somewhere other than a pool file: OpenLiteSpeed has no pools,
        // so each site gets its own ini written with its vhost. {@see SitePhpIni}
        $appliedWithoutPool = ! $this->isolator->supported();

        // These values are enforced by the pool file. Without a pool or another carrier they would
        // be stored and never applied, so refuse. The version is exempt: the vhost carries it.
        if ($data !== [] && $application->isolated_at === null && ! $appliedWithoutPool) {
            throw new PhpSettingsRefused('needs_isolation');
        }

        $settings = $application->phpSettings ?? new ApplicationPhpSettings([
            'application_id' => $application->id,
        ]);
        $inForce = fn () => ['php_version' => $application->php_version]
            + array_intersect_key($settings->effective(), $data)
            + $settings->only(array_keys($data));
        $before = $inForce();
        $settings->fill($data);

        // The version lives on the application (the vhost and the pool path depend on it). Nothing
        // is persisted until the pool for the new version is live: a failed `apply()` must leave
        // the site on the version it was already serving, with its old pool.
        $previousVersion = $application->php_version;
        $versionChanged = $version !== null && $version !== $previousVersion;

        if ($versionChanged) {
            // In memory only — `apply()` derives the pool path from it.
            $application->php_version = $version;
        }

        if ($application->isolated_at !== null) {
            $result = $this->pools->apply($application, $settings);

            if (! $result['ok']) {
                $application->php_version = $previousVersion;

                throw new PhpSettingsRefused((string) $result['reason'], $result['reference'] ?? null);
            }
        }

        if ($versionChanged) {
            $application->forceFill(['php_version' => $version])->save();

            // Only now: a version change moves the pool between directories, so the old one goes,
            // but never before its replacement exists.
            if ($application->isolated_at !== null && $previousVersion !== null) {
                $this->pools->remove($application, $previousVersion);
            }
        }

        $settings->save();
        $application->setRelation('phpSettings', $settings);

        // Re-applied whenever anything changed, not only on a version change: on a stack with no
        // pools the driver writes the site's ini while rendering the vhost, so this is the only way
        // the settings reach the server. `post_max_size` is included because the vhost carries the
        // request-body limit too; otherwise the web server would keep refusing uploads at the old value.
        $bodyLimitChanged = array_key_exists('post_max_size', $data);

        if ($version !== null || $bodyLimitChanged || ($appliedWithoutPool && $data !== [])) {
            $this->isolator->republish($application);
        }

        return ['before' => $before, 'after' => $inForce(), 'keys' => ['php_version', ...array_keys($data)]];
    }
}
