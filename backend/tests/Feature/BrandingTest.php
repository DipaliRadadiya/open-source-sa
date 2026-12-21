<?php

use App\Services\Central\FrontendBrandingCache;
use App\Services\Server\CentralTokenManager;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

it('returns the default branding info without authentication', function () {
    $response = $this->getJson('/api/branding');

    $response->assertOk()
        ->assertJsonPath('branding.name', 'ServerAvatar')
        ->assertJsonPath('branding.logo', '/brand/serveravatar-horizontal-light.svg')
        ->assertJsonPath('branding.logo_dark', '/brand/serveravatar-horizontal-dark.svg')
        ->assertJsonPath('branding.icon', '/brand/serveravatar-mark-light.svg')
        ->assertJsonPath('branding.icon_dark', '/brand/serveravatar-mark-dark.svg')
        ->assertJsonPath('branding.favicon', '/brand/serveravatar-favicon.svg')
        ->assertJsonPath('branding.primary_color', '#35B87A');
});

it('reflects branding overrides from config', function () {
    config(['branding.name' => 'Custom Brand', 'branding.primary_color' => '#ff0000']);

    $response = $this->getJson('/api/branding');

    $response->assertOk()
        ->assertJsonPath('branding.name', 'Custom Brand')
        ->assertJsonPath('branding.primary_color', '#ff0000');
});

it('points every default logo at a file the frontend ships', function () {
    // Paths, not URLs: the browser loads them from the panel's own address, so a
    // renamed file in frontend/public/brand would break the sidebar silently.
    foreach (['logo', 'logo_dark', 'icon', 'icon_dark', 'favicon'] as $key) {
        $path = config("branding.{$key}");

        expect($path)->toStartWith('/brand/')
            ->and(base_path('../frontend/public'.$path))->toBeFile();
    }
});

/*
 * Branding from Central's public site settings: the panel shows what Central
 * publishes, falls back to its own value by value, and never breaks when
 * Central is down.
 */
describe('from Central', function () {
    beforeEach(function () {
        config(['central.url' => 'https://central.test']);
        Cache::flush();
    });

    function centralSays(array $settings, int $status = 200): void
    {
        Http::fake(['central.test/api/v1/site-settings' => Http::response(['data' => $settings], $status)]);
    }

    it('shows Central\'s name, logo, icon, favicon and colour', function () {
        centralSays([
            'name' => 'Acme Hosting', 'tag_line' => 'Hosting made easy',
            'logo_url' => 'https://cdn.acme.test/logo.png', 'icon_url' => 'https://cdn.acme.test/icon.png',
            'favicon_url' => 'https://cdn.acme.test/fav.ico', 'color_code' => '35B87A',
            'privacy_policy_link' => 'https://acme.test/privacy', 'terms_link' => 'https://acme.test/terms',
            'display_message' => 'Maintenance on Sunday',
        ]);

        $this->getJson('/api/branding')->assertOk()
            ->assertJsonPath('branding.source', 'central')
            ->assertJsonPath('branding.name', 'Acme Hosting')
            ->assertJsonPath('branding.logo', 'https://cdn.acme.test/logo.png')
            ->assertJsonPath('branding.logo_dark', 'https://cdn.acme.test/logo.png')
            ->assertJsonPath('branding.icon_dark', 'https://cdn.acme.test/icon.png')
            ->assertJsonPath('branding.favicon', 'https://cdn.acme.test/fav.ico')
            ->assertJsonPath('branding.primary_color', '#35b87a')
            ->assertJsonPath('branding.tag_line', 'Hosting made easy')
            ->assertJsonPath('branding.links.privacy_policy', 'https://acme.test/privacy')
            ->assertJsonPath('branding.links.terms', 'https://acme.test/terms')
            ->assertJsonPath('branding.display_message', 'Maintenance on Sunday');
    });

    it('uses Central\'s own dark logo and icon in dark mode when it sends them', function () {
        centralSays([
            'logo_url' => 'https://cdn.acme.test/logo.png', 'logo_dark_url' => 'https://cdn.acme.test/logo-dark.png',
            'icon_url' => 'https://cdn.acme.test/icon.png', 'icon_dark_url' => 'https://cdn.acme.test/icon-dark.png',
        ]);

        $this->getJson('/api/branding')->assertOk()
            ->assertJsonPath('branding.logo', 'https://cdn.acme.test/logo.png')
            ->assertJsonPath('branding.logo_dark', 'https://cdn.acme.test/logo-dark.png')
            ->assertJsonPath('branding.icon', 'https://cdn.acme.test/icon.png')
            ->assertJsonPath('branding.icon_dark', 'https://cdn.acme.test/icon-dark.png');
    });

    it('refuses a dark logo that is not a link, and falls back to the light one', function () {
        centralSays([
            'logo_url' => 'https://cdn.acme.test/logo.png', 'logo_dark_url' => 'javascript:alert(1)',
            'icon_dark_url' => 'data:image/png;base64,AAAA',
        ]);

        $this->getJson('/api/branding')->assertOk()
            ->assertJsonPath('branding.logo_dark', 'https://cdn.acme.test/logo.png')
            ->assertJsonPath('branding.icon_dark', '/brand/serveravatar-mark-dark.svg');
    });

    it('keeps the panel\'s own value wherever Central has none', function () {
        // What the real Central answers when no logos are set.
        centralSays(['name' => 'ServerAvatar', 'logo_url' => null, 'icon_url' => null, 'favicon_url' => null, 'color_code' => '35b87a']);

        $this->getJson('/api/branding')->assertOk()
            ->assertJsonPath('branding.source', 'central')
            ->assertJsonPath('branding.logo', '/brand/serveravatar-horizontal-light.svg')
            ->assertJsonPath('branding.logo_dark', '/brand/serveravatar-horizontal-dark.svg')
            ->assertJsonPath('branding.favicon', '/brand/serveravatar-favicon.svg')
            ->assertJsonPath('branding.links', null);
    });

    it('refuses a link or colour that is not one', function () {
        centralSays(['name' => '  ', 'logo_url' => 'javascript:alert(1)', 'favicon_url' => 'ftp://x.test/f.ico', 'color_code' => 'red; background:url(x)', 'terms_link' => 'data:text/html,hi']);

        $this->getJson('/api/branding')->assertOk()
            ->assertJsonPath('branding.name', 'ServerAvatar')
            ->assertJsonPath('branding.logo', '/brand/serveravatar-horizontal-light.svg')
            ->assertJsonPath('branding.favicon', '/brand/serveravatar-favicon.svg')
            ->assertJsonPath('branding.primary_color', '#35B87A')
            ->assertJsonPath('branding.links', null);
    });

    it('falls back to the panel\'s branding when Central is down, and does not ask on every load', function () {
        Http::fake(['central.test/*' => Http::response('down', 503)]);

        $this->getJson('/api/branding')->assertOk()
            ->assertJsonPath('branding.source', 'panel')
            ->assertJsonPath('branding.name', 'ServerAvatar');
        $this->getJson('/api/branding')->assertOk();

        Http::assertSentCount(1);
    });

    it('asks Central once an hour, not on every load', function () {
        centralSays(['name' => 'Acme Hosting']);

        $this->getJson('/api/branding')->assertJsonPath('branding.name', 'Acme Hosting');
        $this->getJson('/api/branding')->assertJsonPath('branding.name', 'Acme Hosting');

        Http::assertSentCount(1);
    });
});

/*
 * A branding change in Central reaches the panel with Central's next call, not after the hour:
 * Central sends `X-Central-Branding-Version` (the time its branding was saved) with the calls it
 * already makes, and the panel fetches its site settings again when it differs. Central answers
 * site-settings with this server's branding (found by the caller's IP), so no other call exists.
 */
describe('version sent by Central', function () {
    beforeEach(function () {
        config(['central.url' => 'https://central.test']);
        Cache::flush();
        $this->token = app(CentralTokenManager::class)->enable()['central_token'];
    });

    /** Central's branding for this server, version by version. */
    function centralBrands(array ...$answers): void
    {
        Http::fake(['central.test/api/v1/site-settings' => Http::sequence(array_map(
            fn (array $settings) => Http::response(['data' => $settings]),
            $answers,
        ))]);
    }

    /** A call from Central, as it makes them anyway, carrying a branding version. */
    function centralCall(string $version): void
    {
        test()->withHeaders(['Authorization' => 'Bearer '.test()->token, 'X-Central-Branding-Version' => $version])
            ->getJson('/api/health')->assertOk();
    }

    function shownName(): string
    {
        test()->flushHeaders();
        app('auth')->forgetGuards();

        return test()->getJson('/api/branding')->assertOk()->json('branding.name');
    }

    it('shows new branding after Central\'s next call, not after the hour', function () {
        centralBrands(['name' => 'Acme'], ['name' => 'Acme Renamed']);

        expect(shownName())->toBe('Acme');

        centralCall('2026-12-11T12:15:00Z');

        expect(shownName())->toBe('Acme Renamed');
        Http::assertSentCount(2);
        // The public site settings, without the central token: Central picks the branding by IP.
        Http::assertSent(fn ($r) => $r->url() === 'https://central.test/api/v1/site-settings'
            && ! $r->hasHeader('Authorization'));
        Http::assertNotSent(fn ($r) => str_contains($r->url(), '/api/v1/oss/'));
    });

    it('asks Central nothing while the version stays the same', function () {
        centralBrands(['name' => 'Acme'], ['name' => 'Acme Renamed'], ['name' => 'Third']);

        centralCall('v1');
        centralCall('v1');

        // Past the once-a-minute limit too: only a different version fetches again.
        $this->travel(61)->seconds();
        centralCall('v1');

        expect(shownName())->toBe('Acme');
        Http::assertSentCount(1);
    });

    it('fetches at most once a minute, however many new versions arrive', function () {
        centralBrands(['name' => 'One'], ['name' => 'Two'], ['name' => 'Three']);

        centralCall('v1');
        centralCall('v2');

        expect(shownName())->toBe('One');
        Http::assertSentCount(1);

        $this->travel(61)->seconds();
        centralCall('v2');

        expect(shownName())->toBe('Two');
    });

    it('keeps the branding it has when Central does not answer', function () {
        Http::fake(['central.test/api/v1/site-settings' => Http::sequence()
            ->push(['data' => ['name' => 'Acme']])
            ->push('down', 503)]);

        expect(shownName())->toBe('Acme');

        centralCall('v2');

        expect(shownName())->toBe('Acme');
    });

    it('ignores the version on a call that is not Central\'s, or that is not a version', function (array $headers) {
        centralBrands(['name' => 'Acme'], ['name' => 'Changed']);
        expect(shownName())->toBe('Acme');

        $this->withHeaders($headers)->getJson('/api/health');

        expect(shownName())->toBe('Acme');
        Http::assertSentCount(1);
    })->with([
        'no token' => [['X-Central-Branding-Version' => 'v9']],
        'someone else\'s token' => [['Authorization' => 'Bearer not-central', 'X-Central-Branding-Version' => 'v9']],
        'too long' => [fn () => ['Authorization' => 'Bearer '.test()->token, 'X-Central-Branding-Version' => str_repeat('a', 65)]],
        'spaces' => [fn () => ['Authorization' => 'Bearer '.test()->token, 'X-Central-Branding-Version' => 'v 9']],
    ]);

    it('does not slow Central\'s call down when the refresh fails', function () {
        Http::fake(fn () => throw new RuntimeException('boom'));

        $this->withHeaders(['Authorization' => 'Bearer '.$this->token, 'X-Central-Branding-Version' => 'v1'])
            ->getJson('/api/health')->assertOk();
    });
});

/*
 * When new branding is stored, the backend tells the interface to
 * drop its copy, on 127.0.0.1 with the secret from the interface's env file, so the next page
 * shows it. Never through nginx (the interface answers 404 there), never failing Central's call.
 */
describe('telling the interface', function () {
    beforeEach(function () {
        $this->dir = sys_get_temp_dir().'/fbc-'.uniqid();
        mkdir($this->dir);
        config([
            'central.url' => 'https://central.test',
            'server.applications.systemd_dir' => $this->dir,
            'panel_update.frontend_env_dir' => $this->dir,
            'panel_update.services.frontend' => 'panel-frontend.service',
        ]);
        file_put_contents($this->dir.'/panel-frontend.service', "[Service]\nEnvironment=PORT=3200\n");
        $this->secret = str_repeat('ab12', 16);
        file_put_contents($this->dir.'/panel-frontend.env', 'BRANDING_REVALIDATE_SECRET='.$this->secret."\n");
        Cache::flush();
        $this->token = app(CentralTokenManager::class)->enable()['central_token'];
    });

    afterEach(function () {
        array_map('unlink', glob($this->dir.'/*') ?: []);
        @rmdir($this->dir);
    });

    $interface = 'http://127.0.0.1:3200/api/internal/branding-revalidate';

    it('drops the interface\'s copy when Central\'s call brings new branding', function () use ($interface) {
        Http::fake([
            'central.test/api/v1/site-settings' => Http::sequence()->push(['data' => ['name' => 'Acme']])->push(['data' => ['name' => 'Acme Renamed']]),
            $interface => Http::response(null, 204),
        ]);

        $this->withHeaders(['Authorization' => 'Bearer '.$this->token, 'X-Central-Branding-Version' => 'v1'])->getJson('/api/health')->assertOk();

        Http::assertSent(fn ($r) => $r->url() === $interface && $r->method() === 'POST'
            && $r->hasHeader('X-Branding-Revalidate-Secret', test()->secret));
    });

    it('leaves the interface alone while the version stays the same', function () use ($interface) {
        Http::fake([
            'central.test/api/v1/site-settings' => Http::response(['data' => ['name' => 'Acme']]),
            $interface => Http::response(null, 204),
        ]);

        $call = fn () => $this->withHeaders(['Authorization' => 'Bearer '.$this->token, 'X-Central-Branding-Version' => 'v1'])->getJson('/api/health')->assertOk();
        $call();
        $this->travel(61)->seconds();
        $call();

        expect(collect(Http::recorded())->filter(fn ($pair) => $pair[0]->url() === $interface))->toHaveCount(1);
    });

    it('leaves the interface alone when Central did not answer, so no new branding was stored', function () use ($interface) {
        Http::fake(['central.test/*' => Http::response('down', 503), $interface => Http::response(null, 204)]);

        $this->withHeaders(['Authorization' => 'Bearer '.$this->token, 'X-Central-Branding-Version' => 'v1'])->getJson('/api/health')->assertOk();

        Http::assertNotSent(fn ($r) => $r->url() === $interface);
    });

    it('sends nothing to the interface without a secret', function (string $contents) use ($interface) {
        file_put_contents($this->dir.'/panel-frontend.env', $contents);
        Http::fake(['central.test/*' => Http::response(['data' => ['name' => 'Acme']]), $interface => Http::response(null, 204)]);

        expect(app(FrontendBrandingCache::class)->forget())->toBeFalse();
        Http::assertNothingSent();
    })->with(['empty' => '', 'too short' => "BRANDING_REVALIDATE_SECRET=abc\n"]);

    it('only logs when the interface is down or refuses, and Central\'s call still succeeds', function (mixed $answer) use ($interface) {
        Http::fake([
            'central.test/api/v1/site-settings' => Http::response(['data' => ['name' => 'Acme']]),
            $interface => $answer,
        ]);

        expect(app(FrontendBrandingCache::class)->forget())->toBeFalse();

        $this->withHeaders(['Authorization' => 'Bearer '.$this->token, 'X-Central-Branding-Version' => 'v1'])->getJson('/api/health')->assertOk();
    })->with([
        'refused' => fn () => Http::response('', 404),
        'down' => fn () => fn () => throw new ConnectionException('Connection refused'),
    ]);

    it('confirms when the interface dropped its copy', function () use ($interface) {
        Http::fake([$interface => Http::response(null, 204)]);

        expect(app(FrontendBrandingCache::class)->forget())->toBeTrue();
    });
});

it('ships without a Central address, so a new panel contacts none', function () {
    // phpunit.xml sets CENTRAL_URL for the suite; the shipped default is what counts here.
    $keep = [$_ENV['CENTRAL_URL'] ?? null, $_SERVER['CENTRAL_URL'] ?? null];
    unset($_ENV['CENTRAL_URL'], $_SERVER['CENTRAL_URL']);
    putenv('CENTRAL_URL');

    try {
        expect((require config_path('central.php'))['url'])->toBe('');
    } finally {
        [$_ENV['CENTRAL_URL'], $_SERVER['CENTRAL_URL']] = [$keep[0] ?? '', $keep[1] ?? ''];
        putenv('CENTRAL_URL=');
    }
});

it('never calls Central when the panel has no Central address', function () {
    config(['central.url' => '']);
    Http::fake();

    $this->getJson('/api/branding')->assertOk()->assertJsonPath('branding.source', 'panel');

    Http::assertNothingSent();
});
