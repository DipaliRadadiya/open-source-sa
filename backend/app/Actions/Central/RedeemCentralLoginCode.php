<?php

namespace App\Actions\Central;

use App\Models\CentralLoginCode;
use App\Models\User;
use App\Services\ActivityLogger;

/**
 * Trade a one-time code from {@see IssueCentralLoginLink} for the user it was issued for.
 *
 * Single use under a race: the row is deleted by id and only the request whose delete removed it
 * continues, so two tabs with the same link get one sign-in. Every failure is the same null, so
 * the answer never says whether a code existed.
 */
class RedeemCentralLoginCode
{
    public function __construct(private ActivityLogger $activityLogger) {}

    /**
     * @return array{user: User, redirect: ?string}|null
     */
    public function execute(string $code): ?array
    {
        $row = CentralLoginCode::query()
            ->where('code_hash', hash('sha256', $code))
            ->where('expires_at', '>', now())
            ->first();

        if ($row === null || CentralLoginCode::query()->whereKey($row->getKey())->delete() !== 1) {
            return null;
        }

        $user = $row->user;

        // Still the kind of account the link was for: a code outlives nothing it was issued against.
        if ($user === null || $user->isSystem() || ! $user->isAdmin()) {
            return null;
        }

        $user->forceFill(['last_login_at' => now(), 'last_login_ip' => request()->ip()])->save();
        $this->activityLogger->log('user.logged_in_from_central', $user, ['ip' => (string) request()->ip()], actor: $user);

        return ['user' => $user, 'redirect' => $row->redirect];
    }
}
