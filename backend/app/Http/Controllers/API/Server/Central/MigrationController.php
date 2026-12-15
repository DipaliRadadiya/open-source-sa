<?php

namespace App\Http\Controllers\API\Server\Central;

use App\Http\Controllers\Controller;
use App\Http\Requests\Server\Central\ConnectMigrationRequest;
use App\Http\Requests\Server\Central\StartMigrationRequest;
use App\Http\Resources\SiteMigrationResource;
use App\Models\SiteMigration;
use App\Services\Server\Migrations\MigrationNotes;
use App\Services\Server\Migrations\MigrationTarget;
use Illuminate\Http\JsonResponse;

/**
 * The TARGET end of a site migration, for Central only (`central.only`). Thin: every rule lives
 * in MigrationTarget; the heavy steps answer 202 and run on the queue (poll `show`).
 */
class MigrationController extends Controller
{
    public function store(StartMigrationRequest $request, MigrationTarget $target, MigrationNotes $notes): JsonResponse
    {
        $input = $request->validated();
        $response = (new SiteMigrationResource($target->create($input)))->response()->setStatusCode(202);

        // The same notes as the preflight, for a client that starts without asking it first.
        $body = $response->getData(true);
        $body['data']['notes'] = $notes->for($input);

        return $response->setData($body);
    }

    public function show(SiteMigration $migration): SiteMigrationResource
    {
        return new SiteMigrationResource($this->target($migration));
    }

    public function connect(ConnectMigrationRequest $request, SiteMigration $migration, MigrationTarget $target): SiteMigrationResource
    {
        return new SiteMigrationResource($target->connect($this->target($migration), $request->validated()));
    }

    public function sync(SiteMigration $migration, MigrationTarget $target): JsonResponse
    {
        return (new SiteMigrationResource($target->queue($this->target($migration), 'sync')))->response()->setStatusCode(202);
    }

    public function cutover(SiteMigration $migration, MigrationTarget $target): JsonResponse
    {
        return (new SiteMigrationResource($target->queue($this->target($migration), 'cutover')))->response()->setStatusCode(202);
    }

    public function cancel(SiteMigration $migration, MigrationTarget $target): JsonResponse
    {
        return (new SiteMigrationResource($target->cancel($this->target($migration))))->response()->setStatusCode(202);
    }

    /** A source-side row with the same id is not this endpoint's to show. */
    private function target(SiteMigration $migration): SiteMigration
    {
        if ($migration->role === SiteMigration::ROLE_TARGET) {
            return $migration;
        }

        return SiteMigration::query()->where('uuid', $migration->uuid)->where('role', SiteMigration::ROLE_TARGET)->firstOrFail();
    }
}
