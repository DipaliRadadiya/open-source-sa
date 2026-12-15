<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Services\Server\Applications\WorkerSupervisor;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\MigrationBackgroundJobs;
use Throwable;

/**
 * Which cron jobs and workers the move carries over (`cron_jobs`, `workers` from the source's
 * facts). Never a problem: each is checked by this server's Cron Jobs and Workers rules when it is
 * created, and one it refuses is skipped with a warning. Said here so the user knows before the
 * move: a cron job name already used on this server gets a suffix, one that runs as another account
 * is not copied, and workers need supervisord (installed during the first copy when missing).
 */
class BackgroundJobsCheck implements MigrationCheck
{
    public function __construct(
        private MigrationBackgroundJobs $jobs,
        private WorkerSupervisor $supervisor,
    ) {}

    public function key(): string
    {
        return 'background_jobs';
    }

    public function field(): string
    {
        return 'cron_jobs';
    }

    public function run(array $input): CheckResult
    {
        if (! array_key_exists('cron_jobs', $input) && ! array_key_exists('workers', $input)) {
            return new CheckResult($this->key(), skipped: true);
        }

        try {
            $crons = array_values(array_filter((array) ($input['cron_jobs'] ?? []), 'is_array'));
            $workers = array_values(array_filter((array) ($input['workers'] ?? []), 'is_array'));

            if ($crons === [] && $workers === []) {
                return new CheckResult($this->key(), detail: __('errors/migration.background_none'));
            }

            $lines = [__('errors/migration.background_detail', ['cron_jobs' => count($crons), 'workers' => count($workers)])];

            $otherUser = array_column(array_filter($crons, fn (array $job) => ! ($job['runs_as_site_user'] ?? true)), 'name');

            if ($otherUser !== []) {
                $lines[] = __('errors/migration.background_other_account', ['names' => implode(', ', $otherUser)]);
            }

            $taken = $this->jobs->takenCronNames(array_map('strval', array_column($crons, 'name')));

            if ($taken !== []) {
                $lines[] = __('errors/migration.background_renamed', ['names' => implode(', ', $taken)]);
            }

            if ($workers !== [] && ! $this->supervisor->installed()) {
                $lines[] = __('errors/migration.background_supervisor_missing');
            }

            return new CheckResult($this->key(), detail: implode(' ', $lines));
        } catch (Throwable $e) {
            // Informational only: a hiccup here must not read as a blocker.
            report($e);

            return new CheckResult($this->key(), skipped: true);
        }
    }
}
