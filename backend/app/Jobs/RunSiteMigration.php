<?php

namespace App\Jobs;

use App\Exceptions\Server\MigrationFailed;
use App\Jobs\Concerns\ExpiresUniqueLock;
use App\Models\SiteMigration;
use App\Services\Server\Migrations\MigrationTarget;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Throwable;

/**
 * One step of a site migration on the TARGET: `create`, `sync`, `cutover` or `cancel`.
 *
 * Not retried: a step that fails part-way has already changed files or the database, and the
 * user decides (Central: retry the step, or cancel). Unique per migration, so two steps never
 * write the same folder at once; a cancel arriving while a step runs is handled by that step
 * (MigrationTarget::cancel() stops its rsync, the step sees the flag and cleans up).
 */
class RunSiteMigration implements ShouldBeUnique, ShouldQueue
{
    use ExpiresUniqueLock;
    use Queueable;

    /** Above the transfer's own limit (server.migrations.rsync_timeout, 7200 s) plus the import. */
    public const TIMEOUT = 10800;

    public int $tries = 1;

    public int $timeout = self::TIMEOUT;

    public function __construct(
        public string $uuid,
        public string $step,
    ) {}

    public function uniqueId(): string
    {
        return 'site-migration-'.$this->uuid.'-'.($this->step === 'cancel' ? 'cancel' : 'step');
    }

    public function handle(MigrationTarget $target): void
    {
        $migration = SiteMigration::query()->where('uuid', $this->uuid)->where('role', SiteMigration::ROLE_TARGET)->first();

        if ($migration === null || $migration->isFinal()) {
            return;
        }

        if ($this->step === 'cancel') {
            $target->discard($migration);

            return;
        }

        try {
            match ($this->step) {
                'create' => $target->provision($migration),
                'sync' => $target->copy($migration, final: false),
                'cutover' => $target->copy($migration, final: true),
            };
        } catch (Throwable $failure) {
            $this->failedStep($target, $migration->fresh(), $failure);
        }
    }

    private function failedStep(MigrationTarget $target, SiteMigration $migration, Throwable $failure): void
    {
        // Cancelled while it ran: the stopped rsync is the expected failure; clean up.
        if ($migration->cancel_requested_at !== null) {
            $target->discard($migration);

            return;
        }

        $code = $failure instanceof MigrationFailed ? $failure->failure : $this->step.'_failed';
        $reference = $failure instanceof MigrationFailed ? $failure->reference : (property_exists($failure, 'reference') ? (string) $failure->reference : null);

        $target->log('error', "{$this->step} failed", $migration, [
            'code' => $code,
            'reference' => $reference,
            'step' => $migration->step,
            'detail' => $failure->getMessage(),
        ]);

        if (! $failure instanceof MigrationFailed) {
            report($failure);
        }

        // A site that never finished being created is no use to retry: remove it, keep the record.
        if ($this->step === 'create') {
            $target->discard($migration);
            $migration->refresh();
        }

        $migration->update([
            'status' => SiteMigration::FAILED,
            'error_code' => $code,
            'error_reference' => $reference,
            'error_params' => $failure instanceof MigrationFailed ? $failure->params : null,
        ]);
    }
}
