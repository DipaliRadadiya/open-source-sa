<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One version of an application's vhost files, as the panel saw it.
 */
class WebConfigurationRevision extends Model
{
    /** A user's save in the editor. */
    public const SOURCE_USER = 'user';

    /** A user restored an earlier version. */
    public const SOURCE_RESTORE = 'restore';

    /** A user went back to the panel's generated vhost. */
    public const SOURCE_RESET = 'reset';

    /** Another panel screen rewrote the vhost (domain, SSL, web root, PHP, …). */
    public const SOURCE_PANEL = 'panel';

    /** The files changed without the panel (an edit over SSH), seen at the next look. */
    public const SOURCE_OUTSIDE = 'outside';

    /** The first version recorded for this application. */
    public const SOURCE_INITIAL = 'initial';

    public const UPDATED_AT = null;

    protected $table = 'application_web_configuration_revisions';

    protected $fillable = ['application_id', 'user_id', 'source', 'mode', 'files', 'checksum', 'restored_from_id', 'web_server'];

    protected function casts(): array
    {
        return [
            'files' => 'array',
        ];
    }

    public function application(): BelongsTo
    {
        return $this->belongsTo(Application::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @param  array<string, string>  $files */
    public static function checksumOf(array $files): string
    {
        ksort($files);

        return hash('sha256', json_encode($files, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    }
}
