<?php

use App\Http\Controllers\API\AuthController;
use Illuminate\Support\Facades\Route;

Route::post('/auth/register', [AuthController::class, 'register'])
    ->middleware('throttle:login');

Route::post('/auth/login', [AuthController::class, 'login'])
    ->middleware('throttle:login');

// The code from Central's `POST /central/login-link` (Open panel). Same limiter as a password.
Route::post('/auth/magic', [AuthController::class, 'magicLogin'])
    ->middleware('throttle:login');

Route::middleware('auth:sanctum')->group(function (): void {
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/auth/me', [AuthController::class, 'me']);
    Route::put('/auth/profile', [AuthController::class, 'updateProfile']);
    Route::put('/auth/password', [AuthController::class, 'updatePassword']);
    Route::post('/auth/stop-impersonating', [AuthController::class, 'stopImpersonating']);
});
