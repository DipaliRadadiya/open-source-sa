<?php

namespace App\Actions\Server\Application;

use App\Exceptions\Server\ServerOperationException;
use App\Models\Worker;
use App\Services\Server\Applications\WorkerSupervisor;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Change a worker and apply it: the Workers screen's edit, also used by a site migration turning
 * the copied workers on at cutover. The caller has validated the data.
 */
class UpdateWorker
{
    public function __construct(private WorkerSupervisor $supervisor) {}

    /**
     * @param  array<string, mixed>  $data
     *
     * @throws Throwable what the start threw, unchanged, after the row and program were put back
     */
    public function execute(Worker $worker, array $data): Worker
    {
        $original = clone $worker->load('application.systemUser');
        $before = $worker->only(array_keys($data));

        $worker->update($data);

        // A change that will not start would leave the worker removed from supervisord with the
        // bad command saved. Put the row back and bring the old program up again; the error
        // still reaches the caller unchanged.
        try {
            $this->supervisor->applySaved($worker->load('application.systemUser'), $original);
        } catch (Throwable $e) {
            $worker->forceFill($before)->save();

            if ($worker->hasProgram() && ! ($e instanceof ServerOperationException && $e->denied)) {
                try {
                    $this->supervisor->apply($worker->refresh()->load('application.systemUser'));
                } catch (Throwable $restoreException) {
                    Log::warning('restoring a worker after a failed edit also failed', [
                        'feature' => 'application',
                        'op' => 'worker_update_restore',
                        'worker' => $worker->id,
                        'application' => $worker->application_id,
                        'exception' => $restoreException::class,
                    ]);
                }
            }

            throw $e;
        }

        return $worker;
    }
}
