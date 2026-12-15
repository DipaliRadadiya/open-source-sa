<?php

namespace App\Services\Server\Migrations;

use App\Actions\Server\Application\CreateWorker;
use App\Actions\Server\Application\UpdateWorker;
use App\Actions\Server\Cronjob\CreateCronjob;
use App\Actions\Server\Cronjob\DeleteCronjob;
use App\Actions\Server\Cronjob\UpdateCronjob;
use App\Enums\InstallStatus;
use App\Http\Requests\Server\Application\SaveWorkerRequest;
use App\Http\Requests\Server\Cronjob\StoreCronjobRequest;
use App\Jobs\InstallSupervisor;
use App\Models\Application;
use App\Models\Cronjob;
use App\Models\SiteMigration;
use App\Models\Worker;
use App\Services\Runtime\InstallTracker;
use App\Services\Server\Applications\WorkerSupervisor;
use App\Services\Server\Cron\CronPhpBinary;
use App\Services\Server\Php\PhpVersionManager;
use App\Support\LocalizedText;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Throwable;

/**
 * A site's cron jobs and workers, carried from the SOURCE panel to the TARGET one.
 *
 *  - Source: the jobs and workers the panel manages for this site (its Cron Jobs and Workers
 *    screens), in the facts file. Nothing on the source is changed, now or later.
 *  - Target, every copy pass: each one is checked by the same rules as those screens
 *    ({@see StoreCronjobRequest}, {@see SaveWorkerRequest}, with no user: the site's own account and
 *    folders only) and saved through the same actions, so the target's own writers make the cron.d
 *    file and the supervisor program. Paths move from the source's folders to this site's
 *    ({@see SitePaths}); a named PHP version is pointed at this server's binary. **Created switched
 *    off**: a copy being tested must not send the emails or work the queue a second time.
 *  - Target, at cutover, last: the ones that ran on the source are switched on.
 *  - Cancel removes exactly the rows this migration made (their ids are kept in `background_jobs`).
 *
 * One the target refuses is skipped with a warning naming it; nothing here fails a move.
 */
class MigrationBackgroundJobs
{
    /** More than this from one site is not a site; the rest is left out with a warning. */
    public const MAX_ITEMS = 200;

    /** The worker fields carried (`enabled` is the migration's, `user` is mapped). */
    private const WORKER_FIELDS = [
        'command', 'kind', 'directory', 'processes', 'stop_wait_seconds', 'auto_restart',
        'auto_start', 'restart_on_deploy', 'user', 'log_file', 'log_level', 'extra_config',
    ];

    public function __construct(
        private CronPhpBinary $phpBinary,
        private PhpVersionManager $phpVersions,
        private WorkerSupervisor $supervisor,
    ) {}

    /**
     * SOURCE: the site's cron jobs and workers, as the panel stores them. Nothing beyond that (the
     * commands are what the Cron Jobs and Workers screens show).
     *
     * @return array{cron_jobs: list<array<string, mixed>>, workers: list<array<string, mixed>>}
     */
    public function export(Application $application): array
    {
        $siteUser = (string) $application->systemUser?->username;

        return [
            'cron_jobs' => Cronjob::query()
                ->where('application_id', $application->id)
                ->orderBy('name')
                ->limit(self::MAX_ITEMS + 1)
                ->get()
                ->map(fn (Cronjob $job) => [
                    'name' => (string) $job->name,
                    'expression' => (string) $job->expression,
                    'command' => (string) $job->command,
                    'user' => (string) $job->username,
                    'runs_as_site_user' => $siteUser !== '' && $job->username === $siteUser,
                    'active' => (bool) $job->active,
                    'application_owned' => (bool) $job->application_owned,
                ])->values()->all(),
            'workers' => Worker::query()
                ->where('application_id', $application->id)
                ->orderBy('name')
                ->limit(self::MAX_ITEMS + 1)
                ->get()
                ->map(fn (Worker $worker) => [
                    'name' => (string) $worker->name,
                    'command' => (string) $worker->command,
                    'kind' => $worker->kind,
                    'directory' => $worker->directory,
                    'processes' => (int) $worker->processes,
                    'stop_wait_seconds' => $worker->stop_wait_seconds,
                    'auto_restart' => (bool) $worker->auto_restart,
                    'auto_start' => (bool) $worker->auto_start,
                    'restart_on_deploy' => (bool) $worker->restart_on_deploy,
                    'enabled' => (bool) $worker->enabled,
                    'user' => $worker->user ?: $siteUser,
                    'runs_as_site_user' => ($worker->user ?: $siteUser) === $siteUser,
                    'log_file' => $worker->log_file,
                    'log_level' => $worker->log_level,
                    'extra_config' => $worker->extra_config,
                ])->values()->all(),
        ];
    }

    /**
     * TARGET, every copy pass: make this site's copies match the source's list, switched off.
     * Never throws.
     *
     * @param  array<string, mixed>  $facts  the source's facts file
     */
    public function apply(SiteMigration $migration, Application $application, array $facts, bool $final): void
    {
        try {
            $application = $application->fresh(['systemUser']);
            $state = (array) $migration->background_jobs;
            $moves = SitePaths::moves((array) ($facts['paths'] ?? []), $application);
            $sourcePhp = (string) ($facts['php_version'] ?? '');

            $crons = $this->items($migration, $facts, 'cron_jobs');
            $workers = $this->items($migration, $facts, 'workers');

            // Kept on the row after each list, so a failure in the second never loses the ids of
            // what the first made (cancel removes by them).
            $state['cron_jobs'] = $this->syncCrons($migration, $application, $crons, (array) ($state['cron_jobs'] ?? []), $moves, $sourcePhp);
            $migration->background_jobs = $state;
            $state['workers'] = $this->syncWorkers($migration, $application, $workers, (array) ($state['workers'] ?? []), $moves, $sourcePhp, $final);
            $migration->background_jobs = $state;
            $state['source'] = [
                'cron_jobs' => count($crons),
                'cron_jobs_active' => count(array_filter($crons, fn (array $job) => (bool) ($job['active'] ?? false))),
                'workers' => count($workers),
                'workers_enabled' => count(array_filter($workers, fn (array $worker) => (bool) ($worker['enabled'] ?? false))),
            ];
            $state['enabled'] = ['cron_jobs' => 0, 'workers' => 0];

            $migration->background_jobs = $state;

            if (! $final && $state['cron_jobs'] + $state['workers'] !== []) {
                $migration->addWarning('background_copied_off', ['cron_jobs' => count($state['cron_jobs']), 'workers' => count($state['workers'])]);
            }
        } catch (Throwable $failure) {
            report($failure);
            $migration->addWarning('background_jobs_failed', [
                'reason' => LocalizedText::capture(fn () => __('errors/migration.php_settings_unexpected')),
            ]);
        }

        $migration->save();
    }

    /**
     * TARGET, at cutover, the last step: switch on the copies of what ran on the source, and say
     * that the source's own are still running. Never throws.
     *
     * @param  array<string, mixed>  $facts
     */
    public function enable(SiteMigration $migration, array $facts): void
    {
        $state = (array) $migration->background_jobs;
        $enabled = ['cron_jobs' => 0, 'workers' => 0];

        foreach ($this->items($migration, $facts, 'cron_jobs', warn: false) as $job) {
            $cronjob = $this->ownCron($migration, $state, (string) $job['name']);

            if ($cronjob === null || ! ($job['active'] ?? false)) {
                continue;
            }

            try {
                if (! $cronjob->active) {
                    app(UpdateCronjob::class)->execute($cronjob, ['active' => true]);
                }

                $enabled['cron_jobs']++;
            } catch (Throwable $failure) {
                $migration->addWarning('cron_job_not_enabled', ['name' => $cronjob->name, 'reference' => $this->reference($failure)]);
            }
        }

        foreach ($this->items($migration, $facts, 'workers', warn: false) as $item) {
            $worker = $this->ownWorker($migration, $state, (string) $item['name']);

            if ($worker === null || ! ($item['enabled'] ?? false)) {
                continue;
            }

            try {
                if (! $worker->enabled) {
                    app(UpdateWorker::class)->execute($worker, ['enabled' => true]);
                }

                $enabled['workers']++;
            } catch (Throwable $failure) {
                $migration->addWarning('worker_not_started', ['name' => $worker->name, 'reference' => $this->reference($failure)]);
            }
        }

        $state['enabled'] = $enabled;
        $migration->background_jobs = $state;

        $running = [
            'cron_jobs' => (int) ($state['source']['cron_jobs_active'] ?? 0),
            'workers' => (int) ($state['source']['workers_enabled'] ?? 0),
        ];

        // The panel never pauses the old site after a move (the user decides): say what is still
        // running there, naming only what there is.
        $code = match (true) {
            $running['cron_jobs'] > 0 && $running['workers'] > 0 => 'source_background_running',
            $running['cron_jobs'] > 0 => 'source_crons_running',
            $running['workers'] > 0 => 'source_workers_running',
            default => null,
        };

        if ($code !== null) {
            $migration->addWarning($code, $running);
        }

        $this->log($migration, 'background jobs enabled', $enabled);
        $migration->save();
    }

    /**
     * TARGET, on cancel: remove exactly the cron jobs and workers this migration made.
     */
    public function discard(SiteMigration $migration): void
    {
        $state = (array) $migration->background_jobs;

        foreach (array_keys((array) ($state['cron_jobs'] ?? [])) as $name) {
            $this->attempt($migration, 'discard_cron_job', function () use ($migration, $state, $name) {
                if (($cronjob = $this->ownCron($migration, $state, (string) $name)) !== null) {
                    app(DeleteCronjob::class)->execute($cronjob);
                }
            });
        }

        foreach (array_keys((array) ($state['workers'] ?? [])) as $name) {
            $this->attempt($migration, 'discard_worker', function () use ($migration, $state, $name) {
                if (($worker = $this->ownWorker($migration, $state, (string) $name)) !== null) {
                    $this->removeWorker($worker);
                }
            });
        }

        $migration->background_jobs = array_merge($state, ['cron_jobs' => [], 'workers' => []]);
        $migration->save();
    }

    /**
     * For the preflight: which cron job names are taken here (they get a suffix).
     *
     * @param  list<string>  $names
     * @return list<string>
     */
    public function takenCronNames(array $names): array
    {
        return Cronjob::query()->whereIn('name', $names)->orderBy('name')->pluck('name')->all();
    }

    /**
     * @param  list<array<string, mixed>>  $crons
     * @param  array<string, int>  $map  source name → id of this migration's copy
     * @param  array<string, string>  $moves
     * @return array<string, int>
     */
    private function syncCrons(SiteMigration $migration, Application $application, array $crons, array $map, array $moves, string $sourcePhp): array
    {
        $next = [];

        foreach ($crons as $job) {
            $name = (string) $job['name'];
            $existing = $this->ownCron($migration, ['cron_jobs' => $map], $name);

            try {
                if (! ($job['runs_as_site_user'] ?? false)) {
                    // Another account (root, another site's user) is not this site's to give.
                    $this->skipCron($migration, $name, LocalizedText::capture(fn () => __('errors/migration.background_other_user', ['user' => (string) ($job['user'] ?? '')])), $existing);

                    continue;
                }

                $command = $this->repoint(SitePaths::move((string) ($job['command'] ?? ''), $moves), $sourcePhp, (string) $application->php_version, cron: true);
                $expression = trim((string) ($job['expression'] ?? ''));

                if ($existing !== null && $existing->command === $command && $existing->expression === $expression) {
                    $next[$name] = $existing->id;

                    continue;
                }

                // Changed on the source since the last pass: the copy is made again from it.
                if ($existing !== null) {
                    app(DeleteCronjob::class)->execute($existing);
                    $existing = null;
                }

                $data = [
                    'name' => $this->freeCronName($name),
                    'system_user_id' => $application->system_user_id,
                    'application_id' => $application->id,
                    'command' => $command,
                    'expression' => $expression,
                    'active' => false,
                ];

                if (StoreCronjobRequest::check($data)->errors()->isNotEmpty()) {
                    $this->skipCron($migration, $name, LocalizedText::capture(fn () => (string) StoreCronjobRequest::check($data)->errors()->first()), null);

                    continue;
                }

                $cronjob = app(CreateCronjob::class)->execute($data + ['application_owned' => (bool) ($job['application_owned'] ?? false)]);
                $next[$name] = $cronjob->id;

                if ($cronjob->name !== $name) {
                    $migration->addWarning('cron_job_renamed', ['name' => $name, 'new_name' => $cronjob->name]);
                }
            } catch (ValidationException $refused) {
                $this->skipCron($migration, $name, LocalizedText::capture(fn () => (string) collect($refused->errors())->flatten()->first()), null);
            } catch (Throwable $failure) {
                report($failure);
                $this->skipCron($migration, $name, LocalizedText::capture(fn () => __('errors/migration.background_unexpected', ['reference' => $this->reference($failure)])), null);
            }
        }

        // Gone from the source since the last pass (or skipped on this one).
        foreach (array_keys(array_diff_key($map, $next)) as $name) {
            if (($cronjob = $this->ownCron($migration, ['cron_jobs' => $map], (string) $name)) !== null) {
                $this->attempt($migration, 'remove_cron_job', fn () => app(DeleteCronjob::class)->execute($cronjob));
            }
        }

        return $next;
    }

    /**
     * @param  list<array<string, mixed>>  $workers
     * @param  array<string, int>  $map
     * @param  array<string, string>  $moves
     * @return array<string, int>
     */
    private function syncWorkers(SiteMigration $migration, Application $application, array $workers, array $map, array $moves, string $sourcePhp, bool $final): array
    {
        if ($workers === [] && $map === []) {
            return [];
        }

        if ($workers !== [] && ! $this->supervisorReady($migration, $workers, $final)) {
            return $map;
        }

        $next = [];

        foreach ($workers as $item) {
            $name = (string) $item['name'];
            $existing = $this->ownWorker($migration, ['workers' => $map], $name);

            try {
                $data = $this->workerData($item, $moves, $sourcePhp, (string) $application->php_version);

                if ($existing !== null && $this->sameWorker($existing, $data)) {
                    $next[$name] = $existing->id;

                    continue;
                }

                if ($existing !== null) {
                    $this->removeWorker($existing);
                    $existing = null;
                }

                $data = ['name' => $name] + $data + ['enabled' => false];

                if (SaveWorkerRequest::check($application, $data)->errors()->isNotEmpty()) {
                    $this->skipWorker($migration, $name, LocalizedText::capture(fn () => (string) SaveWorkerRequest::check($application, $data)->errors()->first()));

                    continue;
                }

                $worker = new Worker($data + ['application_id' => $application->id]);
                app(CreateWorker::class)->execute($worker);
                $next[$name] = $worker->id;
            } catch (Throwable $failure) {
                report($failure);
                $this->skipWorker($migration, $name, LocalizedText::capture(fn () => __('errors/migration.background_unexpected', ['reference' => $this->reference($failure)])));
            }
        }

        foreach (array_keys(array_diff_key($map, $next)) as $name) {
            if (($worker = $this->ownWorker($migration, ['workers' => $map], (string) $name)) !== null) {
                $this->attempt($migration, 'remove_worker', fn () => $this->removeWorker($worker));
            }
        }

        return $next;
    }

    /**
     * supervisord runs workers. Missing: installed in the background (as the Workers screen does)
     * so the next pass can copy them; at cutover they are left out with a warning.
     *
     * @param  list<array<string, mixed>>  $workers
     */
    private function supervisorReady(SiteMigration $migration, array $workers, bool $final): bool
    {
        $names = implode(', ', array_column($workers, 'name'));

        try {
            if ($this->supervisor->installed()) {
                return true;
            }

            $installs = app(InstallTracker::class);

            if ($installs->current(InstallSupervisor::RUNTIME, InstallSupervisor::VERSION)?->status !== InstallStatus::Installing) {
                $installs->start(InstallSupervisor::RUNTIME, InstallSupervisor::VERSION);
                InstallSupervisor::dispatch(null);
            }
        } catch (Throwable $failure) {
            report($failure);
        }

        $migration->addWarning($final ? 'workers_not_copied' : 'workers_waiting_for_supervisor', ['names' => $names]);

        return false;
    }

    /**
     * The source's worker as this site's: folders moved, PHP pointed here, the site's own account.
     *
     * @param  array<string, mixed>  $item
     * @param  array<string, string>  $moves
     * @return array<string, mixed>
     */
    private function workerData(array $item, array $moves, string $sourcePhp, string $targetPhp): array
    {
        $data = array_intersect_key($item, array_flip(self::WORKER_FIELDS));

        $data['command'] = $this->repoint(SitePaths::move((string) ($item['command'] ?? ''), $moves), $sourcePhp, $targetPhp, cron: false);

        foreach (['directory', 'log_file', 'extra_config'] as $key) {
            if (is_string($data[$key] ?? null) && $data[$key] !== '') {
                $data[$key] = SitePaths::move($data[$key], $moves);
            }
        }

        // The site's own account here, whatever it is called; another account is checked (and
        // refused, without a user) by the Workers screen's rules.
        $data['user'] = ($item['runs_as_site_user'] ?? false) ? null : ($item['user'] ?? null);

        return array_filter($data, fn ($value) => $value !== null && $value !== '');
    }

    /** @param  array<string, mixed>  $data */
    private function sameWorker(Worker $worker, array $data): bool
    {
        foreach (self::WORKER_FIELDS as $key) {
            $mine = $worker->getAttribute($key);
            $theirs = $data[$key] ?? null;

            if (($mine === null || $mine === '') && $theirs === null) {
                continue;
            }

            if (is_bool($mine) || is_bool($theirs) ? (bool) $mine !== (bool) $theirs : (string) $mine !== (string) $theirs) {
                return false;
            }
        }

        return true;
    }

    /**
     * A command's PHP pointed at this server's: the site's version here when the command followed
     * the site's version on the source (or names one not installed here), else the same version at
     * this stack's path. Plain `php` follows the server default and is left alone.
     */
    private function repoint(string $command, string $sourcePhp, string $targetPhp, bool $cron): string
    {
        $named = $this->phpBinary->version($command);

        if ($named === null || $named === CronPhpBinary::DEFAULT || $targetPhp === '') {
            return $command;
        }

        $version = ($named === $sourcePhp || ! $this->phpVersions->exists($named)) ? $targetPhp : $named;

        // A worker's typed `php8.3` stays typed (the Workers screen resolves it per stack).
        if (! $cron && preg_match('/^php\d+\.\d+(?=\s|$)/', $command) === 1) {
            return (string) preg_replace('/^php\d+\.\d+/', 'php'.$version, $command);
        }

        return $this->phpBinary->switchTo($command, $version) ?? $command;
    }

    /** `name`, or `name-2`, `name-3`… when a cron job here already has it (names are server-wide). */
    private function freeCronName(string $name): string
    {
        $candidate = $name;

        for ($suffix = 2; Cronjob::query()->where('name', $candidate)->exists() && $suffix < 1000; $suffix++) {
            $tail = '-'.$suffix;
            $candidate = mb_substr($name, 0, 255 - strlen($tail)).$tail;
        }

        return $candidate;
    }

    /**
     * The source's list from the facts file: arrays with a name, each name once.
     *
     * @param  array<string, mixed>  $facts
     * @return list<array<string, mixed>>
     */
    private function items(SiteMigration $migration, array $facts, string $key, bool $warn = true): array
    {
        $items = [];

        foreach ((array) ($facts[$key] ?? []) as $item) {
            $name = is_array($item) ? trim((string) ($item['name'] ?? '')) : '';

            if ($name === '' || array_key_exists($name, $items)) {
                continue;
            }

            $items[$name] = ['name' => $name] + $item;
        }

        if (count($items) > self::MAX_ITEMS && $warn) {
            $migration->addWarning('background_too_many', ['count' => count($items), 'max' => self::MAX_ITEMS]);
        }

        return array_slice(array_values($items), 0, self::MAX_ITEMS);
    }

    /** @param  array<string, mixed>  $state */
    private function ownCron(SiteMigration $migration, array $state, string $name): ?Cronjob
    {
        $id = $state['cron_jobs'][$name] ?? null;

        return $id === null ? null : Cronjob::query()->whereKey((int) $id)->where('application_id', $migration->application_id)->first();
    }

    /** @param  array<string, mixed>  $state */
    private function ownWorker(SiteMigration $migration, array $state, string $name): ?Worker
    {
        $id = $state['workers'][$name] ?? null;

        return $id === null ? null : Worker::query()->whereKey((int) $id)->where('application_id', $migration->application_id)->first();
    }

    /** The Workers screen's delete: units first, then the row. */
    private function removeWorker(Worker $worker): void
    {
        $this->supervisor->remove($worker->load('application.systemUser'));
        $worker->delete();
    }

    /**
     * @param  array<string, string>  $reason  {@see LocalizedText}
     */
    private function skipCron(SiteMigration $migration, string $name, array $reason, ?Cronjob $existing): void
    {
        // A copy of an earlier pass no longer matches what the source has.
        if ($existing !== null) {
            $this->attempt($migration, 'remove_cron_job', fn () => app(DeleteCronjob::class)->execute($existing));
        }

        $migration->addWarning('cron_job_skipped', ['name' => $name, 'reason' => $reason]);
    }

    /** @param  array<string, string>  $reason */
    private function skipWorker(SiteMigration $migration, string $name, array $reason): void
    {
        $migration->addWarning('worker_skipped', ['name' => $name, 'reason' => $reason]);
    }

    private function reference(Throwable $failure): string
    {
        return property_exists($failure, 'reference') && is_string($failure->reference) ? $failure->reference : '-';
    }

    private function attempt(SiteMigration $migration, string $op, callable $work): void
    {
        try {
            $work();
        } catch (Throwable $failure) {
            $this->log($migration, 'background job step failed', ['op' => $op, 'detail' => $failure->getMessage()], 'warning');
        }
    }

    /** @param  array<string, mixed>  $context */
    private function log(SiteMigration $migration, string $message, array $context = [], string $level = 'info'): void
    {
        Log::channel('server-ops')->{$level}("site migration: {$message}", array_merge([
            'feature' => 'site_migration',
            'role' => 'target',
            'migration' => $migration->uuid,
            'application' => $migration->application_id,
        ], $context));
    }
}
