<?php

namespace App\Services\Server\Migrations;

use App\Exceptions\Server\MigrationFailed;
use App\Models\SiteMigration;
use App\Services\Server\ServerOps;
use App\Services\Server\ServerOpsResult;
use Illuminate\Support\Facades\File;

/**
 * The TARGET's end of the transfer: rsync pulling over SSH from the source with the migration's
 * own key, through the restricted `rrsync -ro` the source installed.
 *
 *  - The host key is pinned: a known_hosts file of this migration only, written from what the
 *    source's panel returned, `StrictHostKeyChecking=yes`, the global file ignored. A server
 *    answering with any other key is refused before a byte is read.
 *  - The site's files are received **as this site's own system user** (`runuser -u <owner> --
 *    rsync -rlpt`), never as root: the sender is a process the source site's owner controls (their
 *    own `authorized_keys`), and a receiving root would trust it with every path on this server.
 *    No `-o`/`-g`/`--chown` (the user owns what it writes), no devices or specials. For each pass
 *    the key and the pinned host keys are copied into a root-owned folder of this migration under
 *    `/run` (folder root:<owner> 0750, files root:<owner> 0640: readable by that user only, not
 *    writable by it) and removed when the pass ends ({@see pass()}).
 *  - The facts file, dump and certificate are single files pulled without `-r` into the
 *    panel-only folder, as root, as before.
 *  - Everything else for one migration lives in its own directory under storage (key 0600, the
 *    pinned host keys, the pulled dump); {@see forget()} removes it.
 */
class TransferChannel
{
    /** Never worth copying: caches the site rebuilds on its own. */
    public const EXCLUDES = ['wp-content/cache/', 'wp-content/upgrade/'];

    public function __construct(private ServerOps $serverOps) {}

    public function directory(SiteMigration $migration): string
    {
        return storage_path('app/site-migrations/'.$migration->uuid);
    }

    /** Root-owned, per pass: where the site user's rsync reads the key and the pinned host keys. */
    public function passDirectory(SiteMigration $migration): string
    {
        // A uuid by construction; checked again because the path reaches `rm -rf` as root.
        abort_unless(preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', (string) $migration->uuid) === 1, 500);

        return rtrim((string) config('server.migrations.pass_dir', '/run/panel-migrations'), '/').'/'.$migration->uuid;
    }

    /**
     * Write the key and the pinned host keys for this migration's next command.
     */
    public function prepare(SiteMigration $migration): void
    {
        $directory = $this->directory($migration);
        $source = (array) $migration->source;

        File::ensureDirectoryExists($directory, 0700);
        @chmod($directory, 0700);

        $key = $directory.'/id_ed25519';
        file_put_contents($key, rtrim((string) $migration->private_key)."\n");
        @chmod($key, 0600);

        $host = $this->knownHostsName((string) $source['host'], (int) $source['ssh_port']);
        $lines = array_map(fn (string $hostKey) => $host.' '.trim($hostKey), preg_split('/\r?\n/', trim((string) $migration->host_keys)) ?: []);

        file_put_contents($directory.'/known_hosts', implode("\n", $lines)."\n");
        @chmod($directory.'/known_hosts', 0600);
    }

    /**
     * Ask the source for a listing of the site folder: proves the address, the pinned host key,
     * the key and the restriction all work, without copying anything.
     */
    public function test(SiteMigration $migration): void
    {
        $this->prepare($migration);

        $result = $this->rsync($migration, ['--list-only', '--no-recursive', '--dirs', $this->remote($migration, (string) $migration->source['files_path'])], 'test', 60);

        if ($result->failed()) {
            throw $this->failure($result);
        }
    }

    /**
     * Copy the site's files into `$destination`, owned by `$owner`. `--delete` keeps the copy an
     * exact image: the destination is the folder this migration created.
     */
    public function pullFiles(SiteMigration $migration, string $destination, string $owner): void
    {
        $result = $this->pass($migration, $owner, fn () => $this->rsyncAs($migration, $owner, [
            '-rlpt', '--delete',
            ...$this->excludes(),
            $this->remote($migration, (string) $migration->source['files_path']),
            rtrim($destination, '/').'/',
        ], 'pull_files', (int) config('server.migrations.rsync_timeout', 7200)));

        if ($result->failed()) {
            throw $this->failure($result);
        }
    }

    /**
     * Compare every file with the source by checksum (`--checksum --dry-run`): what rsync would
     * still copy or delete is a difference. Run while the source is frozen, before any fixup
     * changes a file on purpose.
     *
     * @return int how many files differ
     */
    public function differences(SiteMigration $migration, string $destination, string $owner): int
    {
        // As the same user and with the same attributes as the pull: ownership is not compared
        // (the user owns everything it wrote), content and names are.
        $result = $this->pass($migration, $owner, fn () => $this->rsyncAs($migration, $owner, [
            '-rlpt', '--delete', '--checksum', '--dry-run', '--itemize-changes',
            ...$this->excludes(),
            $this->remote($migration, (string) $migration->source['files_path']),
            rtrim($destination, '/').'/',
        ], 'verify_files', (int) config('server.migrations.rsync_timeout', 7200)));

        if ($result->failed()) {
            throw $this->failure($result);
        }

        return count(array_filter(
            preg_split('/\r?\n/', $result->output()) ?: [],
            // Content to copy (`>f`), something to create (`cd`, `cL`) or delete. An attribute-only
            // line (`.f..t......`) is not a difference in content.
            fn (string $line) => preg_match('/^(>f|c[dLDS]|\*deleting)/', $line) === 1,
        ));
    }

    /**
     * Fetch the source's facts file (what the dump holds, whether the site was frozen).
     *
     * @return array<string, mixed>
     */
    public function pullMeta(SiteMigration $migration): array
    {
        $this->prepare($migration);

        $directory = $this->directory($migration);
        $account = $this->panelAccount();

        $meta = $this->rsync($migration, [
            '-og', '--chown='.$account.':'.$account, '--chmod=F600',
            $this->remote($migration, (string) $migration->source['meta_path']),
            $directory.'/meta.json',
        ], 'pull_meta', 120);

        if ($meta->failed()) {
            $failure = $this->failure($meta);

            throw $failure->failure === 'source_path_missing' ? new MigrationFailed('source_dump_missing', [], $meta->reference) : $failure;
        }

        $facts = json_decode((string) @file_get_contents($directory.'/meta.json'), true);

        if (! is_array($facts) || ($facts['migration_id'] ?? null) !== $migration->uuid) {
            throw new MigrationFailed('source_dump_unreadable');
        }

        return $facts;
    }

    /**
     * Fetch the dump the facts file describes; null when the site has no database.
     *
     * @param  array<string, mixed>  $facts
     */
    public function pullDump(SiteMigration $migration, array $facts): ?string
    {
        if (! is_array($facts['database'] ?? null)) {
            return null;
        }

        $this->prepare($migration);

        $directory = $this->directory($migration);
        $account = $this->panelAccount();

        $dump = $this->rsync($migration, [
            '-og', '--chown='.$account.':'.$account, '--chmod=F600',
            $this->remote($migration, (string) $migration->source['dump_path']),
            $directory.'/db.sql',
        ], 'pull_dump', (int) config('server.migrations.rsync_timeout', 7200));

        if ($dump->failed()) {
            $failure = $this->failure($dump);

            throw $failure->failure === 'source_path_missing' ? new MigrationFailed('source_dump_missing', [], $dump->reference) : $failure;
        }

        // rsync already checks every transfer; this ties the file to what the source measured when
        // it wrote it (a dump replaced half-way, or a stale one, does not match).
        if (! hash_equals((string) ($facts['database']['sha256'] ?? ''), (string) @hash_file('sha256', $directory.'/db.sql'))) {
            throw new MigrationFailed('dump_checksum_mismatch');
        }

        return $directory.'/db.sql';
    }

    /**
     * Fetch the certificate and key the source exported next to the facts file (same folder,
     * `<uuid>.crt` / `.key`), 0600 and owned by the panel. Derived from the facts path Central
     * passed at connect, never from the facts file, so the source cannot point this anywhere else.
     *
     * @return array{certificate: string, private_key: string} local paths; the caller deletes them
     */
    public function pullCertificate(SiteMigration $migration): array
    {
        $this->prepare($migration);

        $directory = $this->directory($migration);
        $account = $this->panelAccount();
        $remote = MigrationCertificate::files(dirname((string) $migration->source['meta_path']).'/'.$migration->uuid);
        $local = ['certificate' => $directory.'/certificate.pem', 'private_key' => $directory.'/private_key.pem'];

        foreach (['certificate', 'private_key'] as $part) {
            $result = $this->rsync($migration, [
                '-og', '--chown='.$account.':'.$account, '--chmod=F600',
                $this->remote($migration, $remote[$part]),
                $local[$part],
            ], 'pull_certificate', 120);

            if ($result->failed()) {
                @unlink($local['certificate']);

                throw $this->failure($result);
            }
        }

        return $local;
    }

    /**
     * Remove this migration's key, pinned host keys and pulled files.
     */
    public function forget(SiteMigration $migration): void
    {
        $this->closePass($migration);
        File::deleteDirectory($this->directory($migration));
    }

    /**
     * Run `$work` with this migration's key and pinned host keys readable by `$owner` (and root)
     * only, in a root-owned folder it cannot change; the folder goes when the pass ends, however
     * it ends.
     *
     * @param  callable(): ServerOpsResult  $work
     */
    private function pass(SiteMigration $migration, string $owner, callable $work): ServerOpsResult
    {
        $this->prepare($migration);

        $source = $this->directory($migration);
        $pass = $this->passDirectory($migration);
        $context = ['feature' => 'site_migration', 'role' => 'target', 'op' => 'transfer_pass', 'migration' => $migration->uuid, 'application' => $migration->application_id];

        try {
            foreach ([
                ['install', '-d', '-o', 'root', '-g', $owner, '-m', '0750', $pass],
                ['install', '-o', 'root', '-g', $owner, '-m', '0640', $source.'/id_ed25519', $pass.'/id_ed25519'],
                ['install', '-o', 'root', '-g', $owner, '-m', '0640', $source.'/known_hosts', $pass.'/known_hosts'],
            ] as $command) {
                $made = $this->serverOps->run($command, $context, timeout: 30);

                if ($made->failed()) {
                    throw new MigrationFailed('transfer_failed', [], $made->reference);
                }
            }

            return $work();
        } finally {
            $this->closePass($migration);
        }
    }

    private function closePass(SiteMigration $migration): void
    {
        $this->serverOps->run(
            ['rm', '-rf', '--', $this->passDirectory($migration)],
            ['feature' => 'site_migration', 'role' => 'target', 'op' => 'transfer_pass_close', 'migration' => $migration->uuid],
            timeout: 30,
        );
    }

    /**
     * End any rsync of this migration still running (cancel): found by the key path, which is
     * unique to it.
     */
    public function stop(SiteMigration $migration): void
    {
        $markers = [$this->directory($migration).'/id_ed25519', $this->passDirectory($migration).'/id_ed25519'];
        $context = ['feature' => 'site_migration', 'op' => 'stop_transfer', 'migration' => $migration->uuid];
        $listed = $this->serverOps->run(['ps', '-eo', 'pid=,args='], $context, timeout: 15);

        if ($listed->failed()) {
            return;
        }

        $pids = [];

        foreach (preg_split('/\r?\n/', $listed->output()) ?: [] as $line) {
            [$pid, $args] = array_pad(preg_split('/\s+/', trim($line), 2) ?: [], 2, '');

            if (ctype_digit($pid) && (int) $pid > 1 && array_filter($markers, fn (string $marker) => str_contains($args, $marker)) !== []) {
                $pids[] = $pid;
            }
        }

        if ($pids !== []) {
            $this->serverOps->run(['kill', '-TERM', ...$pids], $context, timeout: 15, expectedExitCodes: [1]);
        }
    }

    /**
     * The failure a user can act on, from what ssh/rsync wrote.
     */
    public function failure(ServerOpsResult $result): MigrationFailed
    {
        $error = strtolower($result->errorOutput().' '.$result->output());

        $code = match (true) {
            str_contains($error, 'host key verification failed'),
            str_contains($error, 'remote host identification has changed'),
            str_contains($error, 'host key for') && str_contains($error, 'has changed') => 'source_host_key_mismatch',
            str_contains($error, 'permission denied (publickey') => 'source_key_refused',
            str_contains($error, 'connection refused'),
            str_contains($error, 'timed out'),
            str_contains($error, 'no route to host'),
            str_contains($error, 'network is unreachable'),
            str_contains($error, 'could not resolve hostname') => 'source_unreachable',
            str_contains($error, 'no such file or directory'),
            str_contains($error, 'change_dir') => 'source_path_missing',
            str_contains($error, 'no space left') => 'target_disk_full',
            $result->exitCode() === 20 || str_contains($error, 'terminated') || str_contains($error, 'killed by signal') => 'transfer_stopped',
            default => 'transfer_failed',
        };

        return new MigrationFailed($code, [], $result->reference);
    }

    /**
     * @param  list<string>  $arguments
     */
    private function rsync(SiteMigration $migration, array $arguments, string $op, int $timeout): ServerOpsResult
    {
        return $this->serverOps->run(
            ['rsync', '-e', $this->ssh($migration), ...$arguments],
            ['feature' => 'site_migration', 'role' => 'target', 'op' => $op, 'migration' => $migration->uuid, 'application' => $migration->application_id],
            timeout: $timeout,
        );
    }

    /**
     * rsync as the site's own user, with the key and host keys of the current pass.
     *
     * @param  list<string>  $arguments
     */
    private function rsyncAs(SiteMigration $migration, string $owner, array $arguments, string $op, int $timeout): ServerOpsResult
    {
        return $this->serverOps->run(
            ['runuser', '-u', $owner, '--', 'rsync', '-e', $this->ssh($migration, $this->passDirectory($migration)), ...$arguments],
            ['feature' => 'site_migration', 'role' => 'target', 'op' => $op, 'migration' => $migration->uuid, 'application' => $migration->application_id],
            timeout: $timeout,
        );
    }

    /**
     * The ssh command rsync runs. Paths are the panel's own (storage or `/run` + uuid), so no
     * quoting is needed; `-F /dev/null` keeps any ssh_config of the running user's out of it.
     */
    private function ssh(SiteMigration $migration, ?string $directory = null): string
    {
        $directory ??= $this->directory($migration);

        return implode(' ', [
            'ssh', '-F', '/dev/null',
            '-i', $directory.'/id_ed25519',
            '-p', (string) (int) $migration->source['ssh_port'],
            '-o', 'IdentitiesOnly=yes',
            '-o', 'BatchMode=yes',
            '-o', 'StrictHostKeyChecking=yes',
            '-o', 'UserKnownHostsFile='.$directory.'/known_hosts',
            '-o', 'GlobalKnownHostsFile=/dev/null',
            '-o', 'ConnectTimeout=20',
            '-o', 'ServerAliveInterval=15',
            '-o', 'ServerAliveCountMax=4',
        ]);
    }

    private function remote(SiteMigration $migration, string $path): string
    {
        $host = (string) $migration->source['host'];

        if (str_contains($host, ':')) {
            $host = '['.$host.']';
        }

        return $migration->source['ssh_user'].'@'.$host.':'.$path;
    }

    private function knownHostsName(string $host, int $port): string
    {
        return $port === 22 ? $host : '['.$host.']:'.$port;
    }

    /** @return list<string> */
    private function excludes(): array
    {
        $arguments = [];

        foreach (self::EXCLUDES as $pattern) {
            $arguments[] = '--exclude';
            $arguments[] = $pattern;
        }

        return $arguments;
    }

    private function panelAccount(): string
    {
        return (string) (function_exists('posix_getpwuid') ? (posix_getpwuid(posix_geteuid())['name'] ?? 'www-data') : 'www-data');
    }
}
