<?php

namespace App\Http\Controllers\API\Server\Central;

use App\Http\Controllers\Controller;
use App\Http\Requests\Server\Central\PreflightMigrationRequest;
use App\Http\Resources\MigrationPreflightResource;
use App\Services\Server\Migrations\MigrationNotes;
use App\Services\Server\Migrations\MigrationPreflight;

/**
 * Site migration, step one on the TARGET: can this site be moved here under these names?
 * `central.only` (404 for everyone else). Nothing is created; a 422 lists every problem at once.
 */
class MigrationPreflightController extends Controller
{
    public function store(PreflightMigrationRequest $request, MigrationPreflight $preflight, MigrationNotes $notes): MigrationPreflightResource
    {
        $input = $request->validated();

        return new MigrationPreflightResource($preflight->run($input), $notes->for($input));
    }
}
