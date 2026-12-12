<?php

namespace App\Services\Central;

use App\Services\Panel\FrontendUnit;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Tells the panel's interface to drop its copy of the branding, so a branding change from Central
 * shows on the very next page load instead of within the hour.
 *
 * The interface's route (`POST /api/internal/branding-revalidate`) answers only on 127.0.0.1 with
 * the secret from its env file (FrontendUnit); through nginx it is always 404, so this calls the
 * port in the unit directly. Best effort: no secret, an interface that is down, or any answer but
 * 204 is only logged, and the interface's own copy then expires within the hour.
 */
class FrontendBrandingCache
{
    public const ROUTE = '/api/internal/branding-revalidate';

    public const HEADER = 'X-Branding-Revalidate-Secret';

    public function __construct(private FrontendUnit $unit) {}

    /** True when the interface confirmed it dropped its copy. */
    public function forget(): bool
    {
        $file = $this->unit->envFilePath();
        $secret = is_readable($file) ? FrontendUnit::secretFrom((string) file_get_contents($file)) : null;

        if ($secret === null) {
            return false;
        }

        $unitPath = $this->unit->unitPath();
        $port = FrontendUnit::portFrom(is_readable($unitPath) ? (string) file_get_contents($unitPath) : '');

        try {
            $response = Http::withHeaders([self::HEADER => $secret])
                ->timeout(2)
                ->connectTimeout(1)
                ->post('http://127.0.0.1:'.$port.self::ROUTE);
        } catch (Throwable $e) {
            Log::warning('panel interface did not take the new branding', ['detail' => $e->getMessage()]);

            return false;
        }

        if ($response->status() !== 204) {
            Log::warning('panel interface did not take the new branding', ['status' => $response->status()]);

            return false;
        }

        return true;
    }
}
