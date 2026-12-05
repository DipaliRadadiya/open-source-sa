<?php

use App\Http\Controllers\API\Server\SshKeysController;
use Illuminate\Support\Facades\Route;

// SSH keys across all system users (central's key list). Same
// permission as the per-user key routes in system-users.php.
Route::get('/ssh-keys', [SshKeysController::class, 'index'])->middleware('permission:system_user');
Route::post('/ssh-keys/deploy', [SshKeysController::class, 'deploy'])->middleware(['permission:system_user,manage', 'throttle:30,1']);
// A new key pair; the response carries the private key once (never stored). RSA-4096 takes seconds, hence the lower limit.
Route::post('/ssh-keys/generate', [SshKeysController::class, 'generate'])->middleware(['permission:system_user,manage', 'throttle:10,1']);
Route::delete('/ssh-keys', [SshKeysController::class, 'destroy'])->middleware(['permission:system_user,manage', 'throttle:30,1']);
