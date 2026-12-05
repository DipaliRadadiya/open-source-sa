<?php

namespace App\Actions\Server\SystemUser;

use App\Models\SystemUser;
use App\Services\Server\SshKeyManager;
use phpseclib3\Crypt\EC;
use phpseclib3\Crypt\RSA;

/**
 * A new key pair whose public half goes onto system users, for someone who has no key yet.
 *
 * Made in PHP (phpseclib), not with `ssh-keygen`: the private key never touches the disk, a
 * command line or the server-ops log. It is returned to the caller once and kept nowhere,
 * neither in a row nor in the activity log (which names the key, as for a pasted one).
 *
 * The public half is installed by {@see DeploySshKey}, so the key checks, the per-user results
 * and the warnings are those of a pasted key.
 */
class GenerateSshKey
{
    /** Bits for an RSA key; the minimum the panel accepts is {@see SshKeyManager::MIN_RSA_BITS}. */
    public const RSA_BITS = 4096;

    public function __construct(
        private DeploySshKey $deploy,
        private SshKeyManager $keys,
    ) {}

    /**
     * @param  iterable<SystemUser>  $systemUsers
     * @return array{private_key: string|null, public_key: string, fingerprint: string, type: string, results: list<array<string, mixed>>, warnings: list<string>}
     */
    public function execute(string $name, iterable $systemUsers, string $type = 'ed25519', ?string $passphrase = null): array
    {
        $private = $type === 'rsa' ? RSA::createKey(self::RSA_BITS) : EC::createKey('Ed25519');

        if ($passphrase !== null && $passphrase !== '') {
            $private = $private->withPassword($passphrase);
        }

        // Collapsed whitespace: the comment is the label, and the label is already one line.
        $comment = trim((string) preg_replace('/\s+/', ' ', $name));
        $publicKey = $private->getPublicKey()->toString('OpenSSH', ['comment' => $comment]);

        $deployed = $this->deploy->execute(['name' => $name, 'public_key' => $publicKey], $systemUsers);

        // A key installed nowhere would be a private key that opens nothing: not handed out.
        $installed = collect($deployed['results'])->contains(fn (array $row): bool => $row['status'] !== 'failed');

        return [
            // OpenSSH wants the trailing newline; some clients refuse the file without it.
            'private_key' => $installed ? rtrim($private->toString('OpenSSH', ['comment' => $comment]))."\n" : null,
            'public_key' => $publicKey,
            'fingerprint' => $this->keys->fingerprint($publicKey),
            'type' => $type,
            'results' => $deployed['results'],
            'warnings' => $deployed['warnings'],
        ];
    }
}
