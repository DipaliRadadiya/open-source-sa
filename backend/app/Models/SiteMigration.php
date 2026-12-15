<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One end of a site migration between two servers (see the create migration for the columns).
 *
 * TARGET statuses, in order: creating → created → connected → syncing → synced → cutting_over →
 * completed. `failed` keeps everything it made so the step can be retried; `cancelling` →
 * `cancelled` removes it. SOURCE statuses: authorized → revoked.
 */
#[Fillable([
    'uuid', 'role', 'status', 'step', 'application_id',
    'system_user_id', 'created_system_user', 'database_id', 'request', 'source',
    'host_keys', 'public_key', 'private_key', 'warnings', 'background_jobs',
    'connected_at', 'synced_at', 'cancel_requested_at',
    'key_fingerprint', 'allowed_from', 'expires_at', 'revoked_at', 'maintenance_by_migration',
    'dump_status', 'dump_bytes', 'dump_sha256', 'dump_frozen', 'dumped_at',
    'error_code', 'error_reference', 'error_params', 'finished_at',
])]
class SiteMigration extends Model
{
    public const ROLE_TARGET = 'target';

    public const ROLE_SOURCE = 'source';

    public const CREATING = 'creating';

    public const CREATED = 'created';

    public const CONNECTED = 'connected';

    public const SYNCING = 'syncing';

    public const SYNCED = 'synced';

    public const CUTTING_OVER = 'cutting_over';

    public const COMPLETED = 'completed';

    public const FAILED = 'failed';

    public const CANCELLING = 'cancelling';

    public const CANCELLED = 'cancelled';

    public const AUTHORIZED = 'authorized';

    public const REVOKED = 'revoked';

    /** A queued step is running: the job owns the row until it ends. */
    public const BUSY = [self::CREATING, self::SYNCING, self::CUTTING_OVER, self::CANCELLING];

    /** Nothing more will happen to it. */
    public const FINAL = [self::COMPLETED, self::CANCELLED, self::REVOKED];

    protected $hidden = ['private_key'];

    protected function casts(): array
    {
        return [
            'request' => 'array',
            'source' => 'array',
            'warnings' => 'array',
            'background_jobs' => 'array',
            'allowed_from' => 'array',
            'error_params' => 'array',
            // The target's half of the transfer key; it opens read access to the source site.
            'private_key' => 'encrypted',
            'created_system_user' => 'boolean',
            'maintenance_by_migration' => 'boolean',
            'dump_frozen' => 'boolean',
            'connected_at' => 'datetime',
            'synced_at' => 'datetime',
            'cancel_requested_at' => 'datetime',
            'expires_at' => 'datetime',
            'revoked_at' => 'datetime',
            'dumped_at' => 'datetime',
            'finished_at' => 'datetime',
        ];
    }

    public function getRouteKeyName(): string
    {
        return 'uuid';
    }

    public function application(): BelongsTo
    {
        return $this->belongsTo(Application::class);
    }

    public function systemUser(): BelongsTo
    {
        return $this->belongsTo(SystemUser::class);
    }

    public function database(): BelongsTo
    {
        return $this->belongsTo(Database::class);
    }

    public function isBusy(): bool
    {
        return in_array($this->status, self::BUSY, true);
    }

    public function isFinal(): bool
    {
        return in_array($this->status, self::FINAL, true);
    }

    public function addWarning(string $code, array $params = []): void
    {
        $warnings = (array) $this->warnings;
        $warnings[] = ['code' => $code, 'params' => $params];
        $this->warnings = $warnings;
    }

    /** The folder under the source site's `.panel` where the dump and its facts are written. */
    public const SOURCE_DIRECTORY = 'migration';
}
