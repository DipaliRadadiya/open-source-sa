<?php

namespace App\Services\Server\Backups;

use App\Enums\BackupType;
use App\Models\Backup;
use App\Models\BackupTarget;

/**
 * What one backup run captures, and what it leaves out.
 *
 * An ordinary run follows its target. The safety copy before a restore must hold everything that
 * restore replaces, and the target may have been narrowed since the backup was made: a site now
 * set to "database only" would lose its files to an older full backup, with no copy for Undo.
 */
final readonly class BackupScope
{
    /**
     * @param  list<string>  $fileExcludes  patterns relative to the site's directory
     * @param  list<string>  $databaseExcludes  names of the site's databases to skip
     */
    public function __construct(
        public BackupType $type,
        public array $fileExcludes,
        public array $databaseExcludes,
    ) {}

    public static function of(BackupTarget $target): self
    {
        return new self(
            $target->type,
            self::patterns($target->file_excludes),
            array_values((array) ($target->database_excludes ?? [])),
        );
    }

    /**
     * The target's scope, widened to everything restoring `$backup` as `$replaced` overwrites.
     * Never narrower than the target, and never saved to it.
     */
    public static function beforeRestore(BackupTarget $target, Backup $backup, BackupType $replaced): self
    {
        $scope = self::of($target);
        $manifest = (array) ($backup->manifest ?? []);
        $files = $scope->fileExcludes;
        $databases = $scope->databaseExcludes;

        // A restore keeps the live copy of what its own backup left out (SwapFiles::keepExcluded),
        // so only that may be missing here. A folder excluded since then is about to be replaced.
        if (in_array($replaced, [BackupType::Filesystem, BackupType::Full, BackupType::Config, BackupType::VolumesConfig], true)) {
            $files = array_values(array_intersect($files, self::patterns($manifest['file_excludes'] ?? $files)));
        }

        // Every dump in the backup is loaded. A manifest without the list cannot say which ones.
        if (in_array($replaced, [BackupType::Database, BackupType::Full], true)) {
            $databases = isset($manifest['databases'])
                ? array_values(array_diff($databases, array_column((array) $manifest['databases'], 'name')))
                : [];
        }

        return new self($scope->type->with($replaced), $files, $databases);
    }

    /** Whether this holds anything `$own`, the target's own scope, leaves out. */
    public function widens(self $own): bool
    {
        return $this->type !== $own->type || $this->addsFiles($own) || $this->addsDatabases($own);
    }

    public function addsFiles(self $own): bool
    {
        $files = [BackupType::Filesystem, BackupType::Full];

        return in_array($this->type, $files, true)
            && (! in_array($own->type, $files, true) || array_diff($own->fileExcludes, $this->fileExcludes) !== []);
    }

    public function addsDatabases(self $own): bool
    {
        $databases = [BackupType::Database, BackupType::Full];

        return in_array($this->type, $databases, true)
            && (! in_array($own->type, $databases, true) || array_diff($own->databaseExcludes, $this->databaseExcludes) !== []);
    }

    /**
     * Whether a finished backup of the same type left out nothing this scope holds, so that its size
     * is a fair guess for this one.
     *
     * @param  list<string>  $siteDatabases  every database the site has now
     */
    public function heldBy(Backup $backup, array $siteDatabases): bool
    {
        $manifest = (array) ($backup->manifest ?? []);

        if ($backup->type !== $this->type || ! isset($manifest['file_excludes'])
            || array_diff(self::patterns($manifest['file_excludes']), $this->fileExcludes) !== []) {
            return false;
        }

        return $this->type->isContainer() || array_diff(
            array_diff($siteDatabases, $this->databaseExcludes),
            array_column((array) ($manifest['databases'] ?? []), 'name'),
        ) === [];
    }

    /**
     * Exclude patterns as tar gets them. A leading "/" or "./" meant the same thing to the user and
     * is dropped.
     *
     * @return list<string>
     */
    private static function patterns(mixed $patterns): array
    {
        return array_values(array_filter(array_map(
            fn ($pattern) => ltrim(preg_replace('#^\./#', '', trim((string) $pattern)) ?? '', '/'),
            (array) ($patterns ?? []),
        ), fn (string $pattern) => $pattern !== ''));
    }
}
