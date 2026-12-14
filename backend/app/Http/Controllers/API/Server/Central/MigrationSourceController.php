<?php

namespace App\Http\Controllers\API\Server\Central;

use App\Exceptions\Server\MigrationFailed;
use App\Http\Controllers\Controller;
use App\Http\Requests\Server\Central\AuthorizeMigrationRequest;
use App\Http\Requests\Server\Central\MigrationMaintenanceRequest;
use App\Http\Resources\SourceMigrationResource;
use App\Jobs\RunMigrationDump;
use App\Models\Application;
use App\Models\SiteMigration;
use App\Services\Server\Migrations\MigrationSource;
use App\Services\Server\Migrations\SourceFacts;
use Illuminate\Http\JsonResponse;

/**
 * The SOURCE end of a site migration, for Central only (`central.only`): facts about a site,
 * read-only access for the target, the database dump, maintenance mode and revoking it all.
 */
class MigrationSourceController extends Controller
{
    public function facts(Application $application, SourceFacts $facts): JsonResponse
    {
        return response()->json(['data' => $facts->of($application)]);
    }

    public function grant(AuthorizeMigrationRequest $request, Application $application, MigrationSource $source): JsonResponse
    {
        $migration = $source->authorize($application, $request->validated());

        return (new SourceMigrationResource($migration->load('application')))
            ->withConnection($source->connection($migration))
            ->response()
            ->setStatusCode($migration->wasRecentlyCreated ? 201 : 200);
    }

    public function show(string $migration, MigrationSource $source): SourceMigrationResource
    {
        $row = $this->source($migration);
        $resource = new SourceMigrationResource($row->load('application'));

        if ($row->status !== SiteMigration::AUTHORIZED) {
            return $resource;
        }

        // The status must answer even when the host keys cannot be read right now; authorize
        // already returned them once.
        try {
            return $resource->withConnection($source->connection($row));
        } catch (MigrationFailed) {
            return $resource;
        }
    }

    public function dump(string $migration): JsonResponse
    {
        $row = $this->active($migration);

        if ($row->dump_status === 'running') {
            throw MigrationFailed::conflict('dump_running');
        }

        $row->update(['dump_status' => 'queued', 'error_code' => null, 'error_reference' => null]);
        RunMigrationDump::dispatch($row->uuid)->onQueue('default');

        return (new SourceMigrationResource($row->fresh('application')))->response()->setStatusCode(202);
    }

    public function maintenance(MigrationMaintenanceRequest $request, string $migration, MigrationSource $source): SourceMigrationResource
    {
        return new SourceMigrationResource($source->maintenance($this->active($migration), $request->boolean('enabled'))->load('application'));
    }

    public function revoke(string $migration, MigrationSource $source): SourceMigrationResource
    {
        $row = $this->source($migration);

        return new SourceMigrationResource(($row->status === SiteMigration::REVOKED ? $row : $source->revoke($row))->load('application'));
    }

    private function source(string $uuid): SiteMigration
    {
        return SiteMigration::query()->where('uuid', strtolower($uuid))->where('role', SiteMigration::ROLE_SOURCE)->firstOrFail();
    }

    /** Access that is still granted; a revoked or expired one cannot dump or freeze anything. */
    private function active(string $uuid): SiteMigration
    {
        $row = $this->source($uuid);

        if ($row->status !== SiteMigration::AUTHORIZED || $row->expires_at?->isPast()) {
            throw MigrationFailed::conflict('access_revoked');
        }

        return $row;
    }
}
