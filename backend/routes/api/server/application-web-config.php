<?php

use App\Http\Controllers\API\Server\ApplicationWebConfigController;
use Illuminate\Support\Facades\Route;

// Web Configuration: an application's own vhost, edited by hand, tested before it is saved, with
// every version kept. `app_web_config`, Administrator only by default (web server config is root).
Route::get('/applications/{application}/web-config', [ApplicationWebConfigController::class, 'show'])
    ->middleware(['permission:app_web_config', 'throttle:30,1']);

// A test writes the file and runs the web server's config check, so it is throttled like a save.
Route::post('/applications/{application}/web-config/test', [ApplicationWebConfigController::class, 'test'])
    ->middleware(['permission:app_web_config,manage', 'throttle:20,1']);

Route::put('/applications/{application}/web-config', [ApplicationWebConfigController::class, 'update'])
    ->middleware(['permission:app_web_config,manage', 'throttle:10,1']);

Route::post('/applications/{application}/web-config/reset', [ApplicationWebConfigController::class, 'reset'])
    ->middleware(['permission:app_web_config,manage', 'throttle:10,1']);

Route::get('/applications/{application}/web-config/revisions', [ApplicationWebConfigController::class, 'revisions'])
    ->middleware(['permission:app_web_config', 'throttle:30,1']);

Route::get('/applications/{application}/web-config/revisions/{revision}', [ApplicationWebConfigController::class, 'revision'])
    ->middleware(['permission:app_web_config', 'throttle:60,1']);

Route::post('/applications/{application}/web-config/revisions/{revision}/restore', [ApplicationWebConfigController::class, 'restore'])
    ->middleware(['permission:app_web_config,manage', 'throttle:10,1']);

Route::delete('/applications/{application}/web-config/revisions/{revision}', [ApplicationWebConfigController::class, 'destroy'])
    ->middleware(['permission:app_web_config,manage', 'throttle:20,1']);
