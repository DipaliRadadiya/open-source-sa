<?php

namespace App\Services\Server\Applications;

use App\Enums\ApplicationStatus;
use App\Enums\DeploymentStatus;
use App\Jobs\DeployApplication;
use App\Jobs\ProvisionApplication;
use App\Models\Application;
use App\Models\ApplicationRun;
use App\Models\Deployment;
use App\Services\ActivityLogger;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Closes out a site whose install job is provably gone.
 *
 * A site leaves `provisioning` when the job finishes, fails, or
 * `ProvisionApplication::failed()` runs. None of these happens when the worker
 * dies without warning, or when it cannot write the answer (a full disk,
 * say): the site stays `provisioning` for good. Delete refuses a provisioning site, so the user could never remove one
 * either — "the server is busy", indefinitely, with nothing to do about it.
 *
 * Only a site whose job really started (`provisioning_started_at`), and only
 * once its own time budget plus the unique-lock grace has passed: by then the
 * worker has killed the job and the lock that stops a second one has expired,
 * so nothing can still be writing to the site and Retry setup can run again.
 * A site still waiting in the queue is never touched — installs run one at a
 * time, and a long queue is not a dead job.
 *
 * Marked failed, like `ProvisionApplication::failed()` does, not deleted: the
 * user sees why and chooses between Retry setup and Delete.
 */
class StrandedProvisioning
{
    public function __construct(private ProvisioningBudget $budget, private ActivityLogger $activity) {}

    public function isStranded(Application $application): bool
    {
        if ($application->status !== ApplicationStatus::Provisioning || $application->provisioning_started_at === null) {
            return false;
        }

        if ($this->workerGone($application)) {
            return true;
        }

        // A deploy also holds the site in `provisioning` (a git site's first one from the end of
        // setup), and `provisioning_started_at` is setup's, so the time budget below would call a
        // long build or a long queue a dead install. A deploy still within its own lifetime is
        // not: a dead one is closed by DeployApplication::failed() or DeployQueue.
        if ($this->deployInFlight($application)) {
            return false;
        }

        $deadline = $this->budget->forSiteType($application->site_type) + ProvisionApplication::UNIQUE_LOCK_GRACE;

        return $application->provisioning_started_at->lt(now()->subSeconds($deadline));
    }

    /** A deploy of this site queued or running, and younger than a deploy's own lifetime. */
    private function deployInFlight(Application $application): bool
    {
        $lifetime = (new DeployApplication($application->id))->uniqueFor();

        return Deployment::query()
            ->where('application_id', $application->id)
            ->whereIn('status', [DeploymentStatus::Queued->value, DeploymentStatus::Running->value])
            ->where('created_at', '>=', now()->subSeconds($lifetime))
            ->exists();
    }

    /**
     * The worker that started this install is no longer running (killed, out of memory, restarted
     * by an update), so the job died with it. Known at once, rather than after the time budget,
     * which is half an hour for some types.
     *
     * Only when the job recorded its worker ({@see ProvisionApplication::workerKey()}): no record
     * means it cannot be told, and the time budget decides as before. The worker runs on this
     * machine, so `/proc` answers; the command line guards against a reused process id.
     */
    private function workerGone(Application $application): bool
    {
        // The Redis store hands a number back as a string ("85674"), the array store as an int.
        $pid = filter_var(Cache::get(ProvisionApplication::workerKey($application->id)), FILTER_VALIDATE_INT);

        if ($pid === false || $pid <= 0) {
            return false;
        }

        $cmdline = @file_get_contents("/proc/{$pid}/cmdline");

        return $cmdline === false || ! str_contains($cmdline, 'queue:work');
    }

    /** Mark it failed if it is stranded. True when it was. */
    public function close(Application $application): bool
    {
        if (! $this->isStranded($application)) {
            return false;
        }

        $reference = (string) Str::uuid();

        // Guarded on the same status and start time, so a retry that began a
        // moment ago is not marked failed under it.
        $updated = Application::whereKey($application->id)
            ->where('status', ApplicationStatus::Provisioning->value)
            ->where('provisioning_started_at', $application->provisioning_started_at)
            ->update([
                'status' => ApplicationStatus::Failed->value,
                'failed_step' => 'worker',
                'reference' => $reference,
            ]);

        if ($updated !== 1) {
            return false;
        }

        // The dead run's lock outlives it by its whole time budget, and a dispatch it blocks is
        // dropped without a word: Retry setup would answer "accepted" and run nothing.
        ProvisionApplication::releaseLock($application->id);
        Cache::forget(ProvisionApplication::workerKey($application->id));

        app(ApplicationRuns::class)->failOpen($application->id, ApplicationRun::INSTALL, 'worker', $reference);

        Log::error('provisioning job never finished; marked failed', [
            'reference' => $reference,
            'application_id' => $application->id,
            'started_at' => $application->provisioning_started_at->toIso8601String(),
        ]);

        $application->refresh();

        $this->activity->log('application.provision_failed', $application, [
            'name' => $application->name,
            'step' => 'worker',
        ]);

        return true;
    }

    /** Every stranded site. Returns how many were closed. */
    public function closeAll(): int
    {
        return Application::query()
            ->where('status', ApplicationStatus::Provisioning->value)
            ->whereNotNull('provisioning_started_at')
            ->get()
            ->filter(fn (Application $application) => $this->close($application))
            ->count();
    }
}
