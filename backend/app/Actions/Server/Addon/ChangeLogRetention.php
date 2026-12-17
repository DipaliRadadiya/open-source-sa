<?php

namespace App\Actions\Server\Addon;

use App\Exceptions\Addons\AddonException;
use App\Models\AddonRun;
use App\Services\ActivityLogger;
use App\Services\Addons\AddonInstaller;
use App\Services\Addons\LogMonitoringSuite;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

/**
 * Change how many days of access logs Log Monitoring Suite keeps, in the request: it is one
 * small file and a `daemon-reload`, a few seconds, so there is no run to poll.
 *
 * Holds the same lock as an install or remove, and is refused while one is queued or running,
 * so it never writes a unit an install is about to write or a removal is deleting.
 */
class ChangeLogRetention
{
    public function __construct(
        private AddonInstaller $installer,
        private LogMonitoringSuite $addon,
        private ActivityLogger $log,
    ) {}

    /**
     * @return int the days now kept
     *
     * @throws AddonException
     */
    public function execute(int $days): int
    {
        $lock = Cache::lock('addon-lifecycle:'.$this->addon->name(), 60);

        if (! $lock->get()) {
            throw AddonException::of('addon_busy', $this->addon->label());
        }

        try {
            if (AddonRun::lifecycleInProgress($this->addon->name()) !== null) {
                throw AddonException::of('addon_busy', $this->addon->label());
            }

            $before = $this->addon->retentionDays();
            $after = $this->installer->changeRetention($this->addon, $days, 'retention-'.Str::uuid());
        } finally {
            $lock->release();
        }

        if ($before !== $after) {
            $this->log->log('addon.retention_changed', null, ['addon' => $this->addon->label(), 'days' => $after, 'previous_days' => $before]);
        }

        return $after;
    }
}
