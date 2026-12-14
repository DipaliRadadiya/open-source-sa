<?php

namespace App\Console\Commands;

use App\Services\Server\Migrations\MigrationSource;
use Illuminate\Console\Command;

/**
 * Revoke site-migration access past its expiry: the key line, the dump files and maintenance mode
 * the migration turned on. sshd already refuses an expired key (`expiry-time`); this cleans up.
 */
class ExpireMigrationAccess extends Command
{
    protected $signature = 'migrations:expire-access';

    protected $description = 'Revoke expired site-migration transfer keys and remove their dumps';

    public function handle(MigrationSource $source): int
    {
        $count = $source->expire();

        if ($count > 0) {
            $this->info("Revoked {$count} expired migration access grant(s).");
        }

        return self::SUCCESS;
    }
}
