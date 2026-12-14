<?php

use App\Http\Controllers\API\Server\Central\MigrationController;
use App\Http\Controllers\API\Server\Central\MigrationPreflightController;
use App\Http\Controllers\API\Server\Central\MigrationSourceController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Site migration between servers, for the central panel only
|--------------------------------------------------------------------------
|
| Central moves a site from one server to another by calling both panels with
| their central tokens; everyone else — administrators included — gets a 404
| (`central.only`), as for the addon routes. API_REFERENCE.md has the flow.
|
| TARGET (the server the site moves to):
|   POST /central/migrations/preflight          can it move here under these names?
|   POST /central/migrations                    create the empty site, DB, key (202)
|   GET  /central/migrations/{id}               status
|   POST /central/migrations/{id}/connect       source SSH details; tested now
|   POST /central/migrations/{id}/sync          copy pass, site stays live (202)
|   POST /central/migrations/{id}/cutover       final pass from a frozen source (202)
|   POST /central/migrations/{id}/cancel        stop + remove what the target made (202)
|
| SOURCE (the server the site is on):
|   GET    /central/migrations/source/sites/{application}             facts
|   POST   /central/migrations/source/sites/{application}/authorize   read-only key
|   GET    /central/migrations/source/{id}                            access + dump status
|   POST   /central/migrations/source/{id}/dump                       database dump (202)
|   POST   /central/migrations/source/{id}/maintenance                on / off
|   DELETE /central/migrations/source/{id}                            revoke everything
|
*/

Route::middleware('central.only')->prefix('central/migrations')->group(function (): void {
    // Each call runs a few dozen read-only probes (getent, find, cat, SQL); Central calls it once
    // per wizard step, so the limit only stops a loop.
    Route::post('preflight', [MigrationPreflightController::class, 'store'])
        ->middleware('throttle:30,1');

    Route::prefix('source')->middleware('throttle:60,1')->group(function (): void {
        Route::get('sites/{application}', [MigrationSourceController::class, 'facts'])->whereNumber('application');
        Route::post('sites/{application}/authorize', [MigrationSourceController::class, 'grant'])->whereNumber('application');
        Route::get('{migration}', [MigrationSourceController::class, 'show'])->whereUuid('migration');
        Route::post('{migration}/dump', [MigrationSourceController::class, 'dump'])->whereUuid('migration');
        Route::post('{migration}/maintenance', [MigrationSourceController::class, 'maintenance'])->whereUuid('migration');
        Route::delete('{migration}', [MigrationSourceController::class, 'revoke'])->whereUuid('migration');
    });

    Route::middleware('throttle:60,1')->group(function (): void {
        Route::post('/', [MigrationController::class, 'store'])->middleware('throttle:10,1');
        Route::get('{migration}', [MigrationController::class, 'show'])->whereUuid('migration');
        Route::post('{migration}/connect', [MigrationController::class, 'connect'])->whereUuid('migration');
        Route::post('{migration}/sync', [MigrationController::class, 'sync'])->whereUuid('migration');
        Route::post('{migration}/cutover', [MigrationController::class, 'cutover'])->whereUuid('migration');
        Route::post('{migration}/cancel', [MigrationController::class, 'cancel'])->whereUuid('migration');
    });
});
