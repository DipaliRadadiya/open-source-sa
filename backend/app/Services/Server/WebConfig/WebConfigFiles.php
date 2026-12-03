<?php

namespace App\Services\Server\WebConfig;

use App\Models\Application;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\ManagedFile;
use App\Services\Server\WebServers\WebServerManager;
use Illuminate\Support\Arr;

/**
 * Which files are an application's own vhost, what is in them now, and what the panel would write.
 *
 * Only the application's own files: on nginx and Apache `{site}.conf` and the HTTPS half that exists
 * (`{site}-le-ssl.conf` or `{site}-ssl.conf`), on OpenLiteSpeed the site's vhost file. Never the
 * rule files in the site's conf folder (the panel's bot blocker, 8G and Force HTTPS live there and
 * have their own screens), never OpenLiteSpeed's v7 wrapper or a shared server file.
 *
 * The set comes from the driver, not from the client: a path in an API request is only ever
 * compared against it.
 */
class WebConfigFiles
{
    public function __construct(
        private WebServerManager $webServers,
        private ApplicationProvisioner $provisioner,
        private ManagedFile $files,
    ) {}

    /**
     * Every path that can be this application's vhost, the ones that should not exist included.
     *
     * @return array<int, string>
     */
    public function candidates(Application $application): array
    {
        $driver = $this->webServers->driver();
        $paths = array_keys($driver->configFiles($application->loadMissing('domains'), $this->provisioner->documentRoot($application)));

        // OpenLiteSpeed: the site's own vhost file only (not v7's wrapper, which only points at it).
        if ($driver->name() === 'openlitespeed') {
            return [$driver->configPath($application)];
        }

        return array_values(array_filter($paths, fn (string $path) => ! $driver->isSiteConfPath($application, $path)));
    }

    /**
     * What is on disk now, for the candidates that exist. Null when a file could not be read for a
     * reason other than "not there": the caller must not treat that as an empty vhost.
     *
     * @return array<string, string>|null
     */
    public function current(Application $application): ?array
    {
        $current = [];

        foreach ($this->candidates($application) as $path) {
            $read = $this->files->get($path, ['feature' => 'web_config', 'application' => $application->id]);

            if ($read->ok) {
                $current[$path] = $read->output();

                continue;
            }

            if (! str_contains($read->errorOutput(), 'No such file')) {
                return null;
            }
        }

        return $current;
    }

    /**
     * What the panel would write for these paths from the application's current settings.
     *
     * @return array<string, string>
     */
    public function generated(Application $application): array
    {
        $rendered = $this->webServers->driver()->configFiles(
            $application->loadMissing('domains'),
            $this->provisioner->documentRoot($application),
        );

        return array_filter(
            Arr::only($rendered, $this->candidates($application)),
            fn (?string $contents) => $contents !== null,
        );
    }

    /** A label the screen can show for a path ("main", "https"). */
    public function label(string $path): string
    {
        return match (true) {
            str_ends_with($path, '-le-ssl.conf'), str_ends_with($path, '-ssl.conf') => 'https',
            default => 'main',
        };
    }
}
