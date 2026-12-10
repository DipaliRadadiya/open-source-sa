<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * A one-time sign-in code issued to Central. Holds the hash, never the code.
 *
 * @property string $code_hash
 * @property int $user_id
 * @property string|null $redirect
 * @property Carbon $expires_at
 */
#[Fillable(['code_hash', 'user_id', 'redirect', 'expires_at'])]
class CentralLoginCode extends Model
{
    protected $hidden = ['code_hash'];

    protected function casts(): array
    {
        return ['expires_at' => 'datetime'];
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
