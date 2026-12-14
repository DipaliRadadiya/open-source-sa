<?php

namespace App\Jobs;

use App\Jobs\Concerns\ExpiresUniqueLock;
use App\Models\SiteMigration;
use App\Services\Server\Migrations\MigrationSource;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Throwable;

/**
 * The SOURCE's database dump for a migration, off the queue (a big database takes minutes).
 * The outcome is on the migration (`dump_status`), read by Central through the status endpoint.
 */
class RunMigrationDump implements ShouldBeUnique, ShouldQueue
{
    use ExpiresUniqueLock;
    use Queueable;

    public int $tries = 1;

    public int $timeout = 3600;

    public function __construct(public string $uuid) {}

    public function uniqueId(): string
    {
        return 'site-migration-dump-'.$this->uuid;
    }

    public function handle(MigrationSource $source): void
    {
        $migration = SiteMigration::query()->where('uuid', $this->uuid)->where('role', SiteMigration::ROLE_SOURCE)->first();

        if ($migration === null || $migration->status !== SiteMigration::AUTHORIZED) {
            return;
        }

        try {
            $source->dump($migration);
        } catch (Throwable) {
            // Recorded on the migration (dump_status failed + code) and in server-ops.
        }
    }
}
