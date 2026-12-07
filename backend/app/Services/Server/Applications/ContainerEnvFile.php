<?php

namespace App\Services\Server\Applications;

use App\Models\Application;
use Symfony\Component\Yaml\Exception\ParseException;
use Symfony\Component\Yaml\Yaml;

/**
 * Does this container site read its `.env`?
 *
 * The Environment screen edits {@see Application::envPath()}. For a container that is only
 * worth offering when the compose file it runs loads that file through `env_file`; otherwise a
 * save edits a file nothing reads.
 *
 *  - Created from an image: the panel writes the compose file, and its template always loads
 *    the file (`resources/views/server/docker/compose.blade.php`).
 *  - A pasted or edited compose file: only if one of its services names that file.
 *  - One-click apps are their own site types and keep their variables in the compose file;
 *    they never reach this class.
 */
final class ContainerEnvFile
{
    public function loadedBy(Application $application): bool
    {
        if ($application->site_type !== 'docker') {
            return false;
        }

        // Paths need the system user's home; a row without one has no env file to offer.
        return rescue(fn (): bool => $this->references($application), false, report: false);
    }

    private function references(Application $application): bool
    {
        $target = $application->envPath();
        $compose = (string) $application->compose;

        if (trim($compose) === '') {
            return true;
        }

        try {
            // Custom tags allowed: Compose's own `!reset` / `!override` are not YAML errors.
            $document = Yaml::parse($compose, Yaml::PARSE_CUSTOM_TAGS);
        } catch (ParseException) {
            return false;
        }

        // Relative paths are relative to the compose file, which lives in the document root.
        $directory = rtrim($application->documentRoot(), '/');

        foreach ((array) (is_array($document) ? ($document['services'] ?? []) : []) as $service) {
            if (! is_array($service)) {
                continue;
            }

            foreach ((array) ($service['env_file'] ?? []) as $entry) {
                $path = is_array($entry) ? ($entry['path'] ?? null) : $entry;

                if (is_string($path) && $this->resolve($path, $directory) === $target) {
                    return true;
                }
            }
        }

        return false;
    }

    /** An absolute, normalised path; null when it cannot be known without Compose (a variable). */
    private function resolve(string $path, string $directory): ?string
    {
        $path = trim($path);

        if ($path === '' || str_contains($path, '$')) {
            return null;
        }

        $absolute = str_starts_with($path, '/') ? $path : $directory.'/'.$path;
        $parts = [];

        foreach (explode('/', $absolute) as $part) {
            if ($part === '' || $part === '.') {
                continue;
            }

            if ($part === '..') {
                array_pop($parts);

                continue;
            }

            $parts[] = $part;
        }

        return '/'.implode('/', $parts);
    }
}
