<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Models\SystemUser;
use App\Services\Server\Backups\LocalSpaceGuard;
use App\Services\Server\Backups\Storage\LocalBackupFolder;
use App\Services\Server\Disk\DiskSpaceCheck;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\Problem;
use Illuminate\Support\Number;

/**
 * Room for the site's files under the homes and its database in the engine's data directory, with
 * 20 % on top (a dump, a second rsync pass, growth while it copies).
 *
 * Kept from v7, which got this right. What is left afterwards must still be the panel's usual
 * reserve (10 % of the disk or 2 GB, {@see LocalSpaceGuard}), the same rule as every other large
 * write ({@see DiskSpaceCheck}). Unlike that check, a disk that cannot be measured is reported, not
 * let through: a move is the largest write the panel makes.
 *
 * Bytes only. Inodes are not checked: the panel has no inode helper, and the source does not send
 * a file count yet.
 */
class DiskCheck implements MigrationCheck
{
    /** Where Ubuntu's MySQL and MariaDB packages both keep their data. */
    public const DATA_DIR = '/var/lib/mysql';

    private const MARGIN = 1.2;

    private const FIELD = 'size_bytes';

    public function __construct(
        private LocalBackupFolder $folder,
        private LocalSpaceGuard $guard,
    ) {}

    public function key(): string
    {
        return 'disk';
    }

    public function field(): string
    {
        return self::FIELD;
    }

    public function run(array $input): CheckResult
    {
        // Where the files land: an existing owner's own home (it may sit on another disk than
        // home_base), a new owner's under home_base.
        $home = rtrim($this->existingOwnerHome($input) ?? (string) config('server.home_base', '/home'), '/') ?: '/';
        $files = (int) ($input['size_bytes']['files'] ?? 0);
        $database = is_array($input['database'] ?? null) ? (int) ($input['size_bytes']['database'] ?? 0) : 0;

        // Bytes per disk: one disk holding both must fit both.
        $needs = [$home => $files];

        if ($database > 0) {
            // Its parent when the engine has not made it yet: the engine check reports that, and the
            // data will land on the parent's disk.
            $dataDir = is_dir(self::DATA_DIR) ? self::DATA_DIR : dirname(self::DATA_DIR);
            $onHomeDisk = $this->folder->sameDisk($home, $dataDir);
            $needs[$onHomeDisk ? $home : $dataDir] = ($onHomeDisk ? $files : 0) + $database;
        }

        $problems = [];
        $details = [];

        foreach ($needs as $path => $bytes) {
            ['free' => $free, 'total' => $total] = $this->folder->space($path);

            if ($free === null || $total === null) {
                $problems[] = Problem::checkFailed(self::FIELD, 'disk', 'disk_unmeasured', ['path' => $path]);

                continue;
            }

            $needed = (int) ceil($bytes * self::MARGIN);
            $usable = max(0, $free - $this->guard->reserve($total));
            $sizes = ['needed' => self::size($needed), 'free' => self::size($usable)];

            if ($needed > $usable) {
                $problems[] = new Problem(self::FIELD, 'disk_space', __('errors/migration.disk_space', $sizes));

                continue;
            }

            $details[] = __('errors/migration.disk_detail', $sizes);
        }

        return new CheckResult($this->key(), $problems, $problems === [] ? implode('; ', $details) : null);
    }

    /**
     * @param  array<string, mixed>  $input
     */
    private function existingOwnerHome(array $input): ?string
    {
        if (($input['system_user']['mode'] ?? null) !== 'existing') {
            return null;
        }

        $home = SystemUser::query()->where('username', (string) ($input['system_user']['username'] ?? ''))->value('home_path');

        return filled($home) ? (string) $home : null;
    }

    /** "15.2 GB", but "0 B" rather than "0.0 B". */
    private static function size(int $bytes): string
    {
        return Number::fileSize($bytes, $bytes >= 1024 ? 1 : 0);
    }
}
