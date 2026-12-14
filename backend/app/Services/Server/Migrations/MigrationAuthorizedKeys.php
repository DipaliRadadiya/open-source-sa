<?php

namespace App\Services\Server\Migrations;

use App\Exceptions\Server\MigrationFailed;
use App\Models\SystemUser;
use App\Services\Server\ServerOps;
use App\Services\Server\SshKeyManager;
use Illuminate\Support\Facades\Cache;

/**
 * The SOURCE's half of a migration's transfer key: one line in the site owner's
 * `~/.ssh/authorized_keys`, inside a block of its own (`# BEGIN panel-migration <uuid>`).
 *
 * The block sits outside the panel's managed-keys block, so {@see SshKeyManager::sync()}
 * keeps it when someone adds or removes a key meanwhile, and removing it touches nothing else.
 * Every step runs AS THE USER, never root, for the reason SshKeyManager gives: the user owns
 * `~/.ssh` and could plant a symlink there.
 */
class MigrationAuthorizedKeys
{
    public function __construct(private ServerOps $serverOps) {}

    public static function begin(string $uuid): string
    {
        return "# BEGIN panel-migration {$uuid} (removed automatically)";
    }

    public static function end(string $uuid): string
    {
        return "# END panel-migration {$uuid}";
    }

    public function add(SystemUser $user, string $uuid, string $line): void
    {
        $this->rewrite($user, $uuid, fn (string $current) => $this->without($current, $uuid)
            .self::begin($uuid)."\n".$line."\n".self::end($uuid)."\n", 'authorize');
    }

    public function remove(SystemUser $user, string $uuid): void
    {
        $this->rewrite($user, $uuid, fn (string $current) => $this->without($current, $uuid), 'revoke');
    }

    /**
     * The file without this migration's block; everything else exactly as it was.
     */
    public function without(string $current, string $uuid): string
    {
        $kept = [];
        $inBlock = false;

        foreach (preg_split('/\r?\n/', $current) ?: [] as $line) {
            if (trim($line) === self::begin($uuid)) {
                $inBlock = true;

                continue;
            }

            if ($inBlock) {
                if (trim($line) === self::end($uuid)) {
                    $inBlock = false;
                }

                continue;
            }

            $kept[] = $line;
        }

        $text = rtrim(implode("\n", $kept));

        return $text === '' ? '' : $text."\n";
    }

    /**
     * @param  callable(string): string  $change
     */
    private function rewrite(SystemUser $user, string $uuid, callable $change, string $op): void
    {
        $sshDir = rtrim((string) $user->home_path, '/').'/.ssh';
        $file = $sshDir.'/authorized_keys';
        $asUser = ['runuser', '-u', $user->username, '--'];
        $context = ['feature' => 'site_migration', 'op' => "transfer_key.{$op}", 'migration' => $uuid, 'system_user' => $user->username];

        // One writer at a time per file: two migrations of sites of the same owner would otherwise
        // each write the file without the other's line.
        Cache::lock("authorized_keys:{$user->username}", 30)->block(20, function () use ($asUser, $sshDir, $file, $context, $change, $op): void {
            if ($op === 'authorize') {
                foreach ([['mkdir', '-p', $sshDir], ['chmod', '0700', $sshDir]] as $command) {
                    $result = $this->serverOps->run([...$asUser, ...$command], $context, timeout: 15);

                    if ($result->failed()) {
                        throw new MigrationFailed('source_key_write_failed', [], $result->reference);
                    }
                }
            }

            $current = $this->serverOps->run([...$asUser, 'cat', $file], $context, timeout: 15, expectedExitCodes: [1]);
            $missing = ! $current->denied && $current->exitCode() === 1 && str_contains($current->errorOutput(), 'No such file');

            if ($missing && $op === 'revoke') {
                return;
            }

            // Only a missing file reads as empty: anything else would end in overwriting it.
            if ($current->failed() && ! $missing) {
                throw new MigrationFailed('source_key_write_failed', [], $current->reference);
            }

            $written = $this->serverOps->run(
                [...$asUser, 'tee', $file],
                $context,
                timeout: 15,
                input: $change($current->ok ? $current->output() : ''),
            );

            if ($written->failed()) {
                throw new MigrationFailed('source_key_write_failed', [], $written->reference);
            }

            $mode = $this->serverOps->run([...$asUser, 'chmod', '0600', $file], $context, timeout: 15);

            if ($mode->failed()) {
                throw new MigrationFailed('source_key_write_failed', [], $mode->reference);
            }
        });
    }
}
