<?php

namespace App\Services\Server\WebConfig;

use App\Models\Application;
use App\Models\WebConfiguration;
use App\Models\WebConfigurationRevision;
use App\Services\Server\WebServers\WebServerManager;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Every version of an application's vhost the panel sees, and whether it is managed or custom.
 *
 * A version is recorded when a user saves, restores or resets one, when another panel screen
 * rewrites the vhost (domain, SSL, web root, PHP, …: {@see recordPanelWrite()}), and when the page
 * is opened or the panel is about to write and the files differ from the last version (an edit
 * over SSH, {@see syncWithDisk()}). Kept to the newest `server.web_config.history_limit` per site.
 *
 * Singleton: {@see quietly()} turns the panel-write hook off for the editor's own writes, which
 * record their own version with the right source.
 */
class WebConfigHistory
{
    private int $quiet = 0;

    public function __construct(
        private WebConfigFiles $files,
        private WebServerManager $webServers,
    ) {}

    /**
     * @param  array<string, string>  $files
     */
    public function record(Application $application, array $files, string $source, ?int $userId = null, ?int $restoredFrom = null): WebConfigurationRevision
    {
        $revision = WebConfigurationRevision::create([
            'application_id' => $application->id,
            'user_id' => $userId,
            'source' => $source,
            'mode' => $this->mode($application),
            'files' => $files,
            'checksum' => WebConfigurationRevision::checksumOf($files),
            'restored_from_id' => $restoredFrom,
            'web_server' => rescue(fn () => $this->webServers->driver()->name(), null, report: false),
        ]);

        $this->prune($application);

        return $revision;
    }

    public function latest(Application $application): ?WebConfigurationRevision
    {
        return WebConfigurationRevision::query()
            ->where('application_id', $application->id)
            ->latest('id')
            ->first();
    }

    /**
     * Record what is on disk when it differs from the last version: the first look (`initial`) or
     * a change the panel did not make (`outside`). Returns the current files, or null when they
     * could not be read.
     *
     * @return array<string, string>|null
     */
    public function syncWithDisk(Application $application, ?int $userId = null): ?array
    {
        $current = $this->files->current($application);

        if ($current === null || $current === []) {
            return $current;
        }

        $latest = $this->latest($application);

        if ($latest === null) {
            $this->record($application, $current, WebConfigurationRevision::SOURCE_INITIAL, $userId);
        } elseif ($latest->checksum !== WebConfigurationRevision::checksumOf($current)) {
            $this->record($application, $current, WebConfigurationRevision::SOURCE_OUTSIDE);
        }

        return $current;
    }

    /**
     * Before another panel screen rewrites the vhost: keep an edit made over SSH, so the panel's
     * write cannot lose it. Never throws; history must not stop a domain or certificate change.
     */
    public function beforePanelWrite(Application $application): void
    {
        if ($this->quiet > 0 || ! $application->hasCustomVhost()) {
            return;
        }

        try {
            $this->syncWithDisk($application);
        } catch (Throwable $e) {
            Log::warning('web config: could not record the vhost before a panel write', ['application' => $application->id, 'error' => $e->getMessage()]);
        }
    }

    /**
     * After another panel screen wrote the vhost: the panel's version is live, so the site is
     * managed again (Dipali, 2026-12-03, option A: the screen asked first; the custom version stays
     * in History). Never throws.
     */
    public function recordPanelWrite(Application $application): void
    {
        if ($this->quiet > 0 || ! $application->exists) {
            return;
        }

        try {
            if ($application->hasCustomVhost()) {
                $this->setMode($application, WebConfiguration::MANAGED, null);
            }

            $current = $this->files->current($application);

            if ($current === null || $current === []) {
                return;
            }

            $latest = $this->latest($application);

            if ($latest === null || $latest->checksum !== WebConfigurationRevision::checksumOf($current)) {
                $this->record($application, $current, WebConfigurationRevision::SOURCE_PANEL);
            }
        } catch (Throwable $e) {
            Log::warning('web config: could not record a panel write', ['application' => $application->id, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Run without the panel-write hook (the editor records its own version).
     *
     * @template T
     *
     * @param  callable(): T  $callback
     * @return T
     */
    public function quietly(callable $callback): mixed
    {
        $this->quiet++;

        try {
            return $callback();
        } finally {
            $this->quiet--;
        }
    }

    public function mode(Application $application): string
    {
        return $application->webConfiguration()->value('mode') ?? WebConfiguration::MANAGED;
    }

    public function setMode(Application $application, string $mode, ?int $userId): void
    {
        WebConfiguration::updateOrCreate(['application_id' => $application->id], ['mode' => $mode, 'updated_by' => $userId]);
        $application->unsetRelation('webConfiguration');
    }

    /** Newest N kept; the newest is never removed. */
    private function prune(Application $application): void
    {
        $limit = max(1, (int) config('server.web_config.history_limit', 50));

        $keep = WebConfigurationRevision::query()
            ->where('application_id', $application->id)
            ->latest('id')
            ->limit($limit)
            ->pluck('id');

        WebConfigurationRevision::query()
            ->where('application_id', $application->id)
            ->whereNotIn('id', $keep)
            ->delete();
    }
}
