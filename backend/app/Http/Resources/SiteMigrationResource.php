<?php

namespace App\Http\Resources;

use App\Exceptions\Server\MigrationFailed;
use App\Models\SiteMigration;
use App\Support\LocalizedText;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * A migration as the TARGET panel reports it to Central. Never the private key; the public key
 * only until the copy is done (Central passes it to the source's authorize call).
 *
 * @mixin SiteMigration
 */
class SiteMigrationResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->uuid,
            'status' => $this->status,
            'step' => $this->step,
            'application_id' => $this->application_id,
            'database_id' => $this->database_id,
            'system_user_id' => $this->system_user_id,
            'created_system_user' => $this->created_system_user,
            'public_key' => in_array($this->status, SiteMigration::FINAL, true) ? null : $this->public_key,
            'source' => [
                'host' => $this->source['host'] ?? null,
                'domain' => $this->source['domain'] ?? null,
                'ssh_port' => $this->source['ssh_port'] ?? null,
                'ssh_user' => $this->source['ssh_user'] ?? null,
            ],
            'error' => $this->error_code === null ? null : [
                'code' => $this->error_code,
                'message' => MigrationFailed::message($this->error_code, (array) $this->error_params),
                'reference' => $this->error_reference,
            ],
            'warnings' => collect((array) $this->warnings)->map(fn (array $warning) => [
                'code' => $warning['code'],
                // A param can be a text captured in every locale (another screen's validation
                // message, LocalizedText): the reader's language is picked here.
                'message' => __("errors/migration.warning.{$warning['code']}", array_map(
                    fn ($param) => LocalizedText::pick($param),
                    (array) ($warning['params'] ?? []),
                )),
            ])->values()->all(),
            'background_jobs' => $this->backgroundJobs(),
            'connected_at' => $this->connected_at?->toIso8601String(),
            'synced_at' => $this->synced_at?->toIso8601String(),
            'cancel_requested_at' => $this->cancel_requested_at?->toIso8601String(),
            'finished_at' => $this->finished_at?->toIso8601String(),
            'created_at' => $this->created_at?->toIso8601String(),
            'updated_at' => $this->updated_at?->toIso8601String(),
        ];
    }

    /**
     * The site's cron jobs and workers: how many the source has (and runs), how many copies this
     * server made, and how many of those are switched on (only after the final move). The source's
     * keep running after the move; `running_on_source` is what Central tells the user to stop there
     * if the old site stays online. Null until the first copy.
     *
     * @return array<string, mixed>|null
     */
    private function backgroundJobs(): ?array
    {
        $state = (array) $this->background_jobs;

        if (! array_key_exists('source', $state)) {
            return null;
        }

        return [
            'cron_jobs' => [
                'source' => (int) ($state['source']['cron_jobs'] ?? 0),
                'copied' => count((array) ($state['cron_jobs'] ?? [])),
                'enabled' => (int) ($state['enabled']['cron_jobs'] ?? 0),
            ],
            'workers' => [
                'source' => (int) ($state['source']['workers'] ?? 0),
                'copied' => count((array) ($state['workers'] ?? [])),
                'enabled' => (int) ($state['enabled']['workers'] ?? 0),
            ],
            'running_on_source' => [
                'cron_jobs' => (int) ($state['source']['cron_jobs_active'] ?? 0),
                'workers' => (int) ($state['source']['workers_enabled'] ?? 0),
            ],
        ];
    }
}
