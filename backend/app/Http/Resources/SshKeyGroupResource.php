<?php

namespace App\Http\Resources;

use App\Models\SshKey;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Collection;

/**
 * One SSH key (by fingerprint) and every system user that has it.
 *
 * The resource is the rows of one fingerprint, oldest user first. `name` is the most recent
 * row's: the same key can be saved under a different name per user, and each user's own name is
 * in `users[]`.
 *
 * @property Collection<int, SshKey> $resource
 */
class SshKeyGroupResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        /** @var Collection<int, SshKey> $rows */
        $rows = $this->resource;
        $latest = $rows->sortByDesc(fn (SshKey $key) => [$key->created_at?->getTimestamp() ?? 0, $key->id])->first();
        $first = $rows->sortBy(fn (SshKey $key) => [$key->created_at?->getTimestamp() ?? 0, $key->id])->first();

        return [
            'fingerprint' => $latest->fingerprint,
            'name' => $latest->name,
            'public_key' => $latest->public_key,
            'type' => strtok((string) $latest->public_key, " \t") ?: null,
            'users_count' => $rows->count(),
            'users' => $rows->sortBy('system_user_id')->values()->map(fn (SshKey $key) => [
                'id' => $key->systemUser?->id,
                'username' => $key->systemUser?->username,
                // This user's row: what `DELETE /system-users/{id}/ssh-keys/{ssh_key_id}` takes.
                'ssh_key_id' => $key->id,
                'name' => $key->name,
                'created_at' => $key->created_at?->format('d-m-Y H:i:s'),
            ])->all(),
            // When the key first reached this server, and when it was last added to a user.
            'created_at' => $first->created_at?->format('d-m-Y H:i:s'),
            'created_at_human' => $first->created_at?->diffForHumans(),
            'last_added_at' => $latest->created_at?->format('d-m-Y H:i:s'),
        ];
    }
}
