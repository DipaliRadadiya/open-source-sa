<?php

use App\Models\ActivityLog;
use App\Models\CentralLoginCode;
use App\Models\User;
use App\Services\Server\CentralTokenManager;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Testing\TestResponse;

/*
 * Central's "Open panel": Central asks for a one-time link with its token, the browser trades the
 * code for a normal sign-in of the panel's main administrator.
 */

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create(['username' => 'owner']);
    $this->centralToken = app(CentralTokenManager::class)->enable()['central_token'];
    config(['server.storage.panel_url' => 'https://panel.example.test']);
    RateLimiter::clear('login');
});

function issueLink(array $body = []): TestResponse
{
    return test()->withHeader('Authorization', 'Bearer '.test()->centralToken)
        ->postJson('/api/central/login-link', $body);
}

/** The code from a link's `#code=` fragment. */
function codeFrom(string $url): string
{
    expect($url)->toContain('#code=');

    return substr($url, strpos($url, '#code=') + 6);
}

/** A fresh client: no Central bearer, no session left over from the link request. */
function redeem(string $code): TestResponse
{
    test()->flushHeaders();
    app('auth')->forgetGuards();

    return test()->postJson('/api/auth/magic', ['code' => $code]);
}

it('gives Central a one-time link on the panel address, keeping only a hash of the code', function () {
    $response = issueLink()->assertCreated();

    $url = $response->json('url');
    expect($url)->toStartWith('https://panel.example.test/magic-login#code=')
        ->and(strlen(codeFrom($url)))->toBe(64)
        ->and($response->json('expires_at'))->not->toBeNull();

    $row = CentralLoginCode::sole();
    expect($row->code_hash)->toBe(hash('sha256', codeFrom($url)))
        ->and($row->user_id)->toBe($this->admin->id)
        ->and($row->expires_at->diffInSeconds(now(), true))->toBeLessThanOrEqual(60);

    expect(ActivityLog::where('type', 'central')->where('action', 'login_link_issued')->exists())->toBeTrue();
});

it('answers 404 to an administrator, and 401 without Central\'s token', function () {
    $this->actingAs($this->admin)->postJson('/api/central/login-link')->assertNotFound();

    app('auth')->forgetGuards();
    $this->withHeader('Authorization', 'Bearer not-the-token')->postJson('/api/central/login-link')->assertUnauthorized();

    expect(CentralLoginCode::count())->toBe(0);
});

it('stops working the moment Central is disconnected', function () {
    app(CentralTokenManager::class)->disable();

    issueLink()->assertUnauthorized();
});

it('signs the main administrator in, once', function () {
    $code = codeFrom(issueLink()->json('url'));

    $response = redeem($code)->assertOk();

    expect($response->json('user.id'))->toBe($this->admin->id)
        ->and($response->json('token'))->toBeString()
        ->and($response->json('redirect'))->toBeNull()
        ->and(CentralLoginCode::count())->toBe(0)
        ->and($this->admin->fresh()->last_login_at)->not->toBeNull()
        ->and(ActivityLog::where('user_id', $this->admin->id)->where('action', 'logged_in_from_central')->exists())->toBeTrue();

    // The token it hands back is a real one.
    app('auth')->forgetGuards();
    $this->withHeader('Authorization', 'Bearer '.$response->json('token'))->getJson('/api/auth/me')
        ->assertOk()->assertJsonPath('user.id', $this->admin->id);

    // Second use: the same answer as a code that never existed.
    redeem($code)->assertStatus(422)->assertJsonValidationErrors('code');
});

it('refuses a code after its 60 seconds', function () {
    $code = codeFrom(issueLink()->json('url'));

    $this->travel(61)->seconds();

    redeem($code)->assertStatus(422)->assertJsonValidationErrors('code');
});

it('refuses a code nobody issued', function () {
    issueLink()->assertCreated();

    redeem(str_repeat('a', 64))->assertStatus(422)->assertJsonValidationErrors('code');
    expect(CentralLoginCode::count())->toBe(1);
});

it('refuses a code whose administrator lost the role after it was issued', function () {
    $code = codeFrom(issueLink()->json('url'));
    $this->admin->forceFill(['is_admin' => false])->save();

    redeem($code)->assertStatus(422);
});

it('picks the first administrator a person holds, never the Central machine account', function () {
    User::factory()->admin()->create(['username' => 'second']);

    $code = codeFrom(issueLink()->json('url'));

    expect(redeem($code)->json('user.username'))->toBe('owner');
});

it('says so when the panel has no administrator to sign in', function () {
    User::query()->where('is_system', false)->delete();

    issueLink()->assertStatus(409)->assertJsonPath('code', 'central_login_no_admin');
});

it('says so when the panel does not know its own address', function () {
    config(['server.storage.panel_url' => '']);

    issueLink()->assertStatus(503)->assertJsonPath('code', 'central_login_panel_url_missing');
});

it('carries a page inside the panel through to the sign-in', function () {
    $code = codeFrom(issueLink(['redirect' => '/applications/12/deployment'])->json('url'));

    expect(redeem($code)->json('redirect'))->toBe('/applications/12/deployment');
});

it('refuses a page outside the panel', function (string $redirect) {
    issueLink(['redirect' => $redirect])->assertStatus(422)->assertJsonValidationErrors('redirect');
})->with([
    'another host' => ['//evil.example'],
    'backslash host' => ['/\\evil.example'],
    'full url' => ['https://evil.example/'],
    'scheme' => ['javascript:alert(1)'],
    'relative' => ['dashboard'],
    'newline' => ["/ok\nLocation: https://evil.example"],
]);

it('throttles guessing like a password sign-in', function () {
    foreach (range(1, 5) as $ignored) {
        redeem(str_repeat('b', 64))->assertStatus(422);
    }

    redeem(str_repeat('b', 64))->assertStatus(429);
});
