<?php

namespace App\Http\Requests\Server\Central;

use App\Services\Server\Migrations\MigrationSource;
use App\Services\Server\SshKeyManager;
use Closure;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Grant the TARGET read access to one site on this SOURCE server: the target's public key (from
 * its create call), the address(es) it connects from, and how long the access lasts.
 */
class AuthorizeMigrationRequest extends FormRequest
{
    /** The route is `central.only`: only Central's token reaches this. */
    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'migration_id' => ['required', 'uuid'],
            'public_key' => ['required', 'string', 'max:1000', function (string $attribute, mixed $value, Closure $fail): void {
                $keys = app(SshKeyManager::class);

                // One key, of a kind sshd accepts as strong, and nothing that could carry options.
                if (! is_string($value) || ! $keys->isValidPublicKey($value) || $keys->rejection($value) !== null
                    || preg_match('#^(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|ssh-rsa) [A-Za-z0-9+/=]+( [A-Za-z0-9._@:-]*)?$#', trim($value)) !== 1) {
                    $fail(__('errors/migration.step.invalid_public_key'));
                }
            }],
            'allow_from' => ['required', 'array', 'min:1', 'max:4'],
            'allow_from.*' => ['required', 'string', 'ip', 'distinct'],
            'expires_in_minutes' => ['sometimes', 'integer', 'min:10', 'max:'.MigrationSource::MAX_MINUTES],
        ];
    }
}
