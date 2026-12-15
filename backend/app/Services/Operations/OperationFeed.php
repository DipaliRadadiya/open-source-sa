<?php

namespace App\Services\Operations;

use App\Models\ApplicationRun;
use App\Models\Backup;
use App\Models\DatabaseExport;
use App\Models\DatabaseImport;
use App\Models\Deployment;
use App\Models\PanelUpdate;
use App\Models\Restore;
use App\Models\RuntimeInstall;
use App\Models\SecurityUpdateRun;
use App\Models\SiteClone;
use App\Models\StagingRun;
use App\Models\SyncRun;
use App\Models\User;
use BackedEnum;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Collection;

/**
 * Every long job the panel runs, in one list.
 *
 * Backups, restores, clones, staging runs, deployments, installs, imports, exports, syncs,
 * security updates and panel updates live in their own tables and share a shape (status,
 * reference, start, end), so this is a read over them, not a new tracking system.
 *
 * "Done" is spelled six ways across their enums, so each row carries a normalised `state`
 * (`waiting` | `running` | `done` | `failed`) beside the kind's own `status`. Only the kinds
 * the user's role can already see are included: the list must not name sites or databases a
 * role cannot open.
 */
class OperationFeed
{
    /** Rows per kind, and in the whole answer. */
    public const PER_KIND = 50;

    public const LIMIT = 100;

    /**
     * Statuses that mean "in the queue, not started". `uploading` also reads as waiting, but it is
     * the user's own upload, not a place in line.
     */
    private const IN_LINE = ['pending', 'queued'];

    /** Kinds the panel's queue worker does not run (the panel update runs in its own unit). */
    private const OFF_WORKER = ['panel_update'];

    private const STATE = [
        'pending' => 'waiting', 'queued' => 'waiting', 'uploading' => 'waiting',
        'running' => 'running', 'verifying' => 'running', 'installing' => 'running', 'removing' => 'running',
        'succeeded' => 'done', 'completed' => 'done', 'verified' => 'done', 'ready' => 'done',
        'failed' => 'failed',
    ];

    /**
     * @return Collection<int, array<string, mixed>>
     */
    public function for(User $user, bool $activeOnly, CarbonInterface $since, ?CarbonInterface $finishedAfter = null): Collection
    {
        return collect($this->kinds())
            ->filter(fn (array $kind) => $this->allowed($user, $kind['permission']))
            ->flatMap(function (array $kind) use ($activeOnly, $since, $finishedAfter) {
                $model = $kind['model'];
                $active = array_keys(array_filter(self::STATE, fn ($state) => in_array($state, ['waiting', 'running'], true)));

                $query = $model::query()->with($kind['with'] ?? []);

                // Not ->when(): it calls a closure value itself before passing it on.
                if (isset($kind['scope'])) {
                    $kind['scope']($query);
                }

                $rows = $query
                    ->where(fn (Builder $query) => $activeOnly
                        ? $query->whereIn('status', $active)
                            // And what ended since the caller last looked.
                            ->when($finishedAfter !== null, fn (Builder $query) => $query->orWhere('finished_at', '>', $finishedAfter))
                        : $query->whereIn('status', $active)->orWhere('created_at', '>=', $since))
                    ->latest('id')
                    ->limit(self::PER_KIND)
                    ->get();

                return $rows->map(fn (Model $row) => $this->row($kind, $row));
            })
            ->sortByDesc('created_at_sort')
            ->take(self::LIMIT)
            ->pipe(fn (Collection $rows) => $this->withPlaceInLine($user, $rows))
            ->map(fn (array $row) => collect($row)->except(['created_at_sort', 'started_at_sort', 'line_key'])->all())
            ->values();
    }

    /**
     * Where each waiting job is in line, and what the worker is busy with.
     *
     * There is one queue worker on purpose (QueueWorker), so a job waits for everything queued
     * before it. The list said only "waiting"; a 6-minute n8n install left a phpMyAdmin install
     * looking stuck. Counted over every kind, including ones this user cannot see, since those
     * hold the line too; but a job the user cannot see is never named.
     *
     * The place is by the order jobs were asked for. It is approximate: a certificate goes to the
     * priority queue and can pass, and work outside this list (a database engine install) can
     * hold the worker without being named.
     *
     * @param  Collection<int, array<string, mixed>>  $rows
     * @return Collection<int, array<string, mixed>>
     */
    private function withPlaceInLine(User $user, Collection $rows): Collection
    {
        $blank = ['queue_position' => null, 'waiting_for' => null];

        if (! $rows->contains(fn (array $row) => $row['line_key'] !== null)) {
            return $rows->map(fn (array $row) => $row + $blank);
        }

        $line = collect();
        $busy = collect();

        foreach ($this->kinds() as $kind) {
            if (in_array($kind['kind'], self::OFF_WORKER, true)) {
                continue;
            }

            $query = $kind['model']::query()->with($kind['with'] ?? []);

            if (isset($kind['scope'])) {
                $kind['scope']($query);
            }

            $running = array_keys(array_filter(self::STATE, fn ($state) => $state === 'running'));

            foreach ($query->whereIn('status', [...self::IN_LINE, ...$running])->get() as $model) {
                $row = $this->row($kind, $model);

                if ($row['line_key'] !== null) {
                    $line->push($row);
                } elseif ($row['state'] === 'running') {
                    $busy->push($row + ['allowed' => $this->allowed($user, $kind['permission'])]);
                }
            }
        }

        $place = $line->sortBy([['created_at_sort', 'asc'], ['line_key', 'asc']])
            ->values()
            ->mapWithKeys(fn (array $row, int $index) => [$row['line_key'] => $index + 1]);

        // The longest-running one is what the worker is on; any others are leftovers of a stopped worker.
        $current = $busy->sortBy(fn (array $row) => $row['started_at_sort'] ?? PHP_INT_MAX)->first();
        $waitingFor = $current === null ? null : [
            'kind' => $current['kind'],
            'subject' => $current['allowed'] ? $current['subject'] : null,
            'started_at' => $current['started_at'],
        ];

        return $rows->map(fn (array $row) => $row['line_key'] === null ? $row + $blank : $row + [
            'queue_position' => $place[$row['line_key']] ?? null,
            'waiting_for' => $waitingFor,
        ]);
    }

    /** @param array<string, mixed> $kind */
    private function row(array $kind, Model $row): array
    {
        $status = $row->status instanceof BackedEnum ? $row->status->value : (string) $row->status;
        $state = self::STATE[$status] ?? 'running';

        // A staging run or container redeploy whose worker died reports itself failed; an
        // install's is closed with its site by StrandedProvisioning.
        if (($row instanceof StagingRun || $row instanceof ApplicationRun) && $row->isStranded()) {
            $state = 'failed';
        }

        // A PHP or Node install is `installing` from the moment it is asked for; only
        // `picked_up_at` says the worker has started it. Until then it is waiting in line.
        $queued = in_array($status, self::IN_LINE, true)
            || ($row instanceof RuntimeInstall && $row->isQueued());

        if ($row instanceof RuntimeInstall && $row->isQueued()) {
            $state = 'waiting';
        }

        return [
            'kind' => $kind['kind'],
            'id' => $row->getKey(),
            'state' => $state,
            'status' => $status,
            'subject' => $kind['subject']($row),
            'step' => $kind['step'] ? $row->{$kind['step']} : null,
            'reference' => $row->reference ?? null,
            'user_id' => $row->user_id ?? null,
            'created_at' => $row->created_at?->format('d-m-Y H:i:s'),
            'started_at' => $row->started_at?->format('d-m-Y H:i:s'),
            'finished_at' => $row->finished_at?->format('d-m-Y H:i:s'),
            'finished_at_human' => $row->finished_at?->diffForHumans(),
            'created_at_sort' => $row->created_at?->getTimestamp() ?? 0,
            'started_at_sort' => $row->started_at?->getTimestamp(),
            // Set for a job waiting for the queue worker; see withPlaceInLine().
            'line_key' => $state === 'waiting' && $queued && ! in_array($kind['kind'], self::OFF_WORKER, true)
                ? $row::class.':'.$row->getKey()
                : null,
        ];
    }

    private function allowed(User $user, ?string $permission): bool
    {
        return $permission === null ? $user->isAdmin() : $user->canView($permission);
    }

    /** @return array<string, mixed>|null */
    private static function application(?Model $application): ?array
    {
        return $application === null ? null : ['type' => 'application', 'id' => $application->id, 'name' => $application->name];
    }

    /** @return list<array<string, mixed>> */
    private function kinds(): array
    {
        $server = fn () => ['type' => 'server', 'id' => null, 'name' => null];
        $database = fn (?int $id, ?string $name) => $id === null && $name === null ? null : ['type' => 'database', 'id' => $id, 'name' => $name];

        return [
            ['kind' => 'backup', 'model' => Backup::class, 'permission' => 'backup', 'step' => null, 'with' => ['application:id,name'],
                'subject' => fn (Backup $b) => $b->application_id !== null ? self::application($b->application) : $database($b->database_id, $b->subject_name)],
            ['kind' => 'restore', 'model' => Restore::class, 'permission' => 'backup', 'step' => 'current_step', 'with' => ['application:id,name', 'database:id,name', 'backup'],
                'subject' => fn (Restore $r) => $r->application_id !== null ? self::application($r->application) : $database($r->database_id, $r->database?->name ?? $r->backup?->subject_name)],
            ['kind' => 'clone', 'model' => SiteClone::class, 'permission' => 'app_clone', 'step' => 'current_step', 'with' => ['sourceApplication:id,name'],
                'subject' => fn (SiteClone $c) => self::application($c->sourceApplication)],
            ['kind' => 'staging', 'model' => StagingRun::class, 'permission' => 'app_staging', 'step' => 'kind', 'with' => ['application:id,name'],
                'subject' => fn (StagingRun $s) => self::application($s->application)],
            // An install of any site type (create and Retry setup both run ProvisionApplication)
            // and a container Pull and redeploy. One table, read twice, like `runtime_install`.
            ['kind' => 'application_install', 'model' => ApplicationRun::class, 'permission' => 'application', 'step' => 'failed_step', 'with' => ['application:id,name'],
                'scope' => fn (Builder $q) => $q->where('kind', ApplicationRun::INSTALL),
                'subject' => fn (ApplicationRun $r) => self::application($r->application)],
            ['kind' => 'container_redeploy', 'model' => ApplicationRun::class, 'permission' => 'app_container', 'step' => 'failed_step', 'with' => ['application:id,name'],
                'scope' => fn (Builder $q) => $q->where('kind', ApplicationRun::CONTAINER_REDEPLOY),
                'subject' => fn (ApplicationRun $r) => self::application($r->application)],
            ['kind' => 'deployment', 'model' => Deployment::class, 'permission' => 'app_deployment', 'step' => 'failed_step', 'with' => ['application:id,name'],
                'subject' => fn (Deployment $d) => self::application($d->application)],
            ['kind' => 'database_export', 'model' => DatabaseExport::class, 'permission' => 'database', 'step' => null,
                'subject' => fn (DatabaseExport $e) => $database($e->database_id, $e->database_name)],
            ['kind' => 'database_import', 'model' => DatabaseImport::class, 'permission' => 'database', 'step' => 'step',
                'subject' => fn (DatabaseImport $i) => $database($i->database_id, $i->database_name)],
            ['kind' => 'runtime_install', 'model' => RuntimeInstall::class, 'permission' => 'php', 'step' => 'current_step',
                'scope' => fn (Builder $q) => $q->where('runtime', 'php'),
                'subject' => fn (RuntimeInstall $r) => ['type' => 'server', 'id' => null, 'name' => trim('PHP '.$r->version.' '.$r->extension)]],
            ['kind' => 'runtime_install', 'model' => RuntimeInstall::class, 'permission' => 'node', 'step' => 'current_step',
                'scope' => fn (Builder $q) => $q->where('runtime', 'node'),
                'subject' => fn (RuntimeInstall $r) => ['type' => 'server', 'id' => null, 'name' => 'Node '.$r->version]],
            // A database engine install: `version` holds the engine key (`mariadb`, `mysql`, `mongodb`).
            ['kind' => 'runtime_install', 'model' => RuntimeInstall::class, 'permission' => 'database', 'step' => 'current_step',
                'scope' => fn (Builder $q) => $q->where('runtime', 'database'),
                'subject' => fn (RuntimeInstall $r) => ['type' => 'server', 'id' => null, 'name' => (string) config("server.databases.engines.{$r->version}.label", $r->version)]],
            ['kind' => 'sync', 'model' => SyncRun::class, 'permission' => 'sync', 'step' => null, 'subject' => $server],
            ['kind' => 'security_update', 'model' => SecurityUpdateRun::class, 'permission' => 'setting', 'step' => null, 'subject' => $server],
            ['kind' => 'panel_update', 'model' => PanelUpdate::class, 'permission' => null, 'step' => 'current_step', 'subject' => $server],
        ];
    }
}
