<?php

namespace App\Http\Resources;

use App\Exceptions\Server\MigrationFailed;
use App\Models\SiteMigration;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * The access this SOURCE panel granted for a migration. `connection` (user, port, host keys,
 * paths) is what Central passes to the target's connect call; it is included while the access is
 * active.
 *
 * @mixin SiteMigration
 */
class SourceMigrationResource extends JsonResource
{
    /** @var array<string, mixed>|null */
    public ?array $connection = null;

    public function withConnection(array $connection): self
    {
        $this->connection = $connection;

        return $this;
    }

    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->uuid,
            'status' => $this->status,
            'application_id' => $this->application_id,
            'key_fingerprint' => $this->key_fingerprint,
            'allow_from' => $this->allowed_from,
            'expires_at' => $this->expires_at?->toIso8601String(),
            'revoked_at' => $this->revoked_at?->toIso8601String(),
            'maintenance' => [
                'enabled_by_migration' => (bool) $this->maintenance_by_migration,
                'site_disabled' => $this->application?->disabled_at !== null,
            ],
            'dump' => [
                'status' => $this->dump_status,
                'bytes' => $this->dump_bytes,
                'sha256' => $this->dump_sha256,
                'frozen' => (bool) $this->dump_frozen,
                'finished_at' => $this->dumped_at?->toIso8601String(),
            ],
            'error' => $this->error_code === null ? null : [
                'code' => $this->error_code,
                'message' => MigrationFailed::message($this->error_code, (array) $this->error_params),
                'reference' => $this->error_reference,
            ],
            'connection' => $this->when($this->connection !== null, $this->connection),
        ];
    }
}
