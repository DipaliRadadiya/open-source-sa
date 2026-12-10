<?php

namespace App\Actions\Central;

use App\Models\CentralLoginCode;
use App\Models\User;
use App\Services\ActivityLogger;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/**
 * A one-time link that signs the panel's main administrator in, for Central's "Open panel".
 *
 * Central decides who may open this server; the panel only checks that the request is Central's
 * (`central.only`). The code is returned once and only its SHA-256 is kept. It sits in the URL
 * fragment, which browsers never send to a server, so it cannot reach an access log or a Referer.
 */
class IssueCentralLoginLink
{
    /** Seconds a code stays usable. */
    public const TTL = 60;

    public function __construct(private ActivityLogger $activityLogger) {}

    /**
     * @return array{url: string, expires_at: Carbon}|null null when the panel has no administrator
     */
    public function execute(string $panelUrl, ?string $redirect): ?array
    {
        $admin = self::mainAdmin();

        if ($admin === null) {
            return null;
        }

        // The only clean-up there is: rows are tiny and a panel issues few of them.
        CentralLoginCode::query()->where('expires_at', '<=', now())->delete();

        $code = Str::random(64);
        $expiresAt = now()->addSeconds(self::TTL);

        CentralLoginCode::create([
            'code_hash' => hash('sha256', $code),
            'user_id' => $admin->getKey(),
            'redirect' => $redirect,
            'expires_at' => $expiresAt,
        ]);

        $this->activityLogger->log('central.login_link_issued', $admin, ['username' => $admin->username]);

        return [
            'url' => rtrim($panelUrl, '/').'/magic-login#code='.$code,
            'expires_at' => $expiresAt,
        ];
    }

    /** The first administrator a person holds: never the Central machine account. */
    public static function mainAdmin(): ?User
    {
        return User::query()
            ->where('is_admin', true)
            ->where('is_system', false)
            ->orderBy('id')
            ->first();
    }
}
