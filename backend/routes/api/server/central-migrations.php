<?php

use App\Http\Controllers\API\Server\Central\MigrationPreflightController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Site migration between servers, for the central panel only
|--------------------------------------------------------------------------
|
| Central moves a site from one server to another by calling both panels with
| their central tokens; everyone else — administrators included — gets a 404
| (`central.only`), as for the addon routes.
|
| POST /central/migrations/preflight — on the TARGET: can the site be moved here
|      under these names? 200 with the checks, 422 with every problem, 409 busy.
|
*/

Route::middleware('central.only')->prefix('central/migrations')->group(function (): void {
    // Each call runs a few dozen read-only probes (getent, find, cat, SQL); Central calls it once
    // per wizard step, so the limit only stops a loop.
    Route::post('preflight', [MigrationPreflightController::class, 'store'])
        ->middleware('throttle:30,1');
});
