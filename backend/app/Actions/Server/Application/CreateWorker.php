<?php

namespace App\Actions\Server\Application;

use App\Http\Requests\Server\Application\SaveWorkerRequest;
use App\Models\Worker;
use App\Services\Server\Applications\WorkerSupervisor;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Save a new worker and hand it to supervisord: the Workers screen's create, also used by a site
 * migration recreating the source's workers. The caller has validated the data
 * ({@see SaveWorkerRequest}) and checked that supervisord
 * is installed.
 *
 * Takes the unsaved model rather than an array so a caller still holds it when this throws (the
 * screen quotes what the program printed, read from the worker's own log).
 */
class CreateWorker
{
    public function __construct(private WorkerSupervisor $supervisor) {}

    /**
     * @param  Worker  $worker  unsaved, filled with the validated data and `application_id`
     *
     * @throws Throwable what the start threw, unchanged
     */
    public function execute(Worker $worker): Worker
    {
        // A queue worker not given time to finish loses its running job at every restart.
        // A custom worker keeps the column default unless asked otherwise.
        if ($worker->stop_wait_seconds === null
            && in_array($worker->kind ?? Worker::KIND_CUSTOM, [Worker::KIND_QUEUE, Worker::KIND_HORIZON], true)) {
            $worker->stop_wait_seconds = Worker::MAX_STOP_WAIT;
        }

        // The slug naming this worker's unit is derived on the model's `creating` hook and is not
        // fillable, so no request can choose the name of a file the panel writes.
        $worker->save();

        // Columns the data omitted (enabled, processes, restart flags) exist only as database
        // defaults; without a refresh `$worker->enabled` is null and reads as "disabled".
        $worker->refresh();

        // Written and started right away (a disabled one is written and left stopped). If that
        // fails the row goes with it, so a failed save does not leave a worker supervisord has never
        // heard of. The exception is rethrown untouched: the catch undoes, it does not hide.
        try {
            $this->supervisor->applySaved($worker->load('application.systemUser'));
        } catch (Throwable $e) {
            // applySaved clears `program` only after verified cleanup. If it keeps one, cleanup
            // was refused or uncertain: keep the row so a retry cannot create an untracked
            // duplicate. Do not repeat a best-effort removal here.
            if ($worker->program === null) {
                $worker->delete();
            } else {
                Log::warning('failed worker create retains its tracked program pending recovery', [
                    'feature' => 'application',
                    'op' => 'worker_create_cleanup',
                    'worker' => $worker->id,
                    'application' => $worker->application_id,
                    'exception' => $e::class,
                ]);
            }

            throw $e;
        }

        return $worker;
    }
}
