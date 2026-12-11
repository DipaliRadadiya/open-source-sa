<?php

namespace App\Services\Central;

use App\Services\Server\CentralTokenManager;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * The branding Central publishes, read from its public site settings
 * (`GET {central}/api/v1/site-settings`, no login), for the panel to show.
 *
 * Central is the one place a reseller sets their name, logo and colour; the
 * panel used to carry its own copy in .env. Every value is checked before it is
 * used — a logo must be an http(s) URL, a colour a hex code — and anything
 * missing or unusable falls back to the panel's own (config/branding.php).
 * A Central that cannot be reached never breaks the panel: the last good answer
 * is kept for an hour, a failure is remembered for five minutes, and the
 * panel's own branding stands in meanwhile.
 *
 * A change in Central reaches the panel sooner than the hour: Central sends the version of the
 * branding that applies to this server (`X-Central-Branding-Version`) with the calls it already
 * makes, and {@see refreshIfChanged()} fetches again when it differs from the one stored here.
 * With the panel's central token, the branding is asked of `GET {central}/api/v1/oss/branding`
 * (this server's owner's white label); a Central without that endpoint answers 404 and the
 * public site settings are used, as before.
 */
class CentralBranding
{
    private const CACHE_KEY = 'central.branding';

    /** At most one refresh a minute, however many Central calls carry a new version. */
    private const REFRESH_LOCK = 'central.branding.refresh';

    public function __construct(private CentralTokenManager $tokens) {}

    /**
     * Central's values, mapped to the panel's branding keys, or null when there
     * is no Central or it did not answer.
     *
     * @return array<string, mixed>|null
     */
    public function fetch(): ?array
    {
        $url = (string) config('central.url');

        if ($url === '') {
            return null;
        }

        $cached = Cache::get(self::CACHE_KEY);

        if (is_array($cached)) {
            return $cached['branding'];
        }

        $branding = $this->ask($url);

        Cache::put(
            self::CACHE_KEY,
            ['branding' => $branding],
            $branding === null ? (int) config('central.branding_retry_seconds', 300) : (int) config('central.branding_cache_seconds', 3600),
        );

        return $branding;
    }

    public function forget(): void
    {
        Cache::forget(self::CACHE_KEY);
    }

    /**
     * Fetch again when Central's version differs from the stored one; true when it did.
     *
     * Compared for equality, never order: no clock is trusted. A failed fetch keeps the branding
     * the panel has, and the lock lets the next Central call after a minute try again.
     */
    public function refreshIfChanged(string $version): bool
    {
        $url = (string) config('central.url');
        $cached = Cache::get(self::CACHE_KEY);

        if ($url === '' || (is_array($cached) && ($cached['version'] ?? null) === $version)) {
            return false;
        }

        if (! Cache::add(self::REFRESH_LOCK, true, 60)) {
            return false;
        }

        $branding = $this->ask($url);

        if ($branding === null) {
            return false;
        }

        Cache::put(self::CACHE_KEY, ['branding' => $branding, 'version' => $version], (int) config('central.branding_cache_seconds', 3600));

        return true;
    }

    /** @return array<string, mixed>|null */
    private function ask(string $url): ?array
    {
        try {
            $response = $this->askForThisServer($url)
                ?? Http::acceptJson()->timeout(5)->connectTimeout(3)->get($url.'/api/v1/site-settings');
        } catch (Throwable $e) {
            Log::warning('central branding unreachable', ['detail' => $e->getMessage()]);

            return null;
        }

        // A Laravel resource: the settings sit under `data`.
        $settings = $response->successful() ? $response->json('data') : null;

        if (! is_array($settings)) {
            return null;
        }

        return array_filter([
            'name' => $this->text($settings['name'] ?? null, 80),
            'tag_line' => $this->text($settings['tag_line'] ?? null, 200),
            'logo' => $this->link($settings['logo_url'] ?? null),
            'icon' => $this->link($settings['icon_url'] ?? null),
            'favicon' => $this->link($settings['favicon_url'] ?? null),
            'primary_color' => $this->colour($settings['color_code'] ?? null),
            'links' => array_filter([
                'privacy_policy' => $this->link($settings['privacy_policy_link'] ?? null),
                'terms' => $this->link($settings['terms_link'] ?? null),
                'refund_policy' => $this->link($settings['refund_policy_link'] ?? null),
                'gdpr' => $this->link($settings['gdpr_link'] ?? null),
            ]) ?: null,
            'display_message' => $this->text($settings['display_message'] ?? null, 500),
        ], fn ($value) => $value !== null);
    }

    /**
     * This server's branding (its owner's white label), asked with the panel's central token; null
     * when the panel has no token or Central does not offer it (404/405: an older Central), so the
     * public site settings are asked instead. Any other answer stands, failure included.
     */
    private function askForThisServer(string $url): ?Response
    {
        $token = $this->tokens->current();

        if ($token === null) {
            return null;
        }

        $response = Http::acceptJson()->withToken($token)->timeout(5)->connectTimeout(3)->get($url.'/api/v1/oss/branding');

        return in_array($response->status(), [404, 405], true) ? null : $response;
    }

    private function text(mixed $value, int $max): ?string
    {
        return is_string($value) && trim($value) !== '' ? mb_substr(trim($value), 0, $max) : null;
    }

    /** http(s) only: a `javascript:` logo would otherwise reach an <img> or <a>. */
    private function link(mixed $value): ?string
    {
        return is_string($value) && preg_match('#\Ahttps?://[^\s"\'<>]+\z#i', $value) === 1 && strlen($value) <= 2048 ? $value : null;
    }

    /** Central stores it without the `#` (`35b87a`); the panel sends `#35b87a`. */
    private function colour(mixed $value): ?string
    {
        if (! is_string($value) || preg_match('/\A#?([0-9a-f]{3}|[0-9a-f]{6})\z/i', trim($value), $m) !== 1) {
            return null;
        }

        return '#'.strtolower($m[1]);
    }
}
