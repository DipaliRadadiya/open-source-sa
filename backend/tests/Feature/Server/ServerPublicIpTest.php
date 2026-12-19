<?php

use App\Models\Application;
use App\Services\Server\Applications\DnsVerifier;
use App\Services\Server\ServerPublicIp;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * The address the internet reaches this server on.
 *
 * The dashboard showed `hostname -I`'s first address and called it the
 * server's IP. On a VPS with a directly attached public address that is right;
 * behind NAT — AWS, GCP, Azure, anything with a floating IP — it is the
 * private address, and the panel was confidently offering `10.0.0.5` as the
 * thing to point DNS at. A tester hit exactly that.
 */
beforeEach(function () {
    Cache::flush();
    config(['server.metadata_base' => 'http://169.254.169.254', 'server.metadata_timeout' => 1]);
});

it('trusts the route table when it already answers a public address', function () {
    // Nothing on the network can improve on what the machine can see about
    // itself, so a public route answer must not cost a metadata request.
    Http::fake();

    $ip = app(ServerPublicIp::class)->detect(fn () => '203.0.113.10');

    expect($ip)->toBe('203.0.113.10');

    Http::assertNothingSent();
});

it('asks the cloud metadata service when the machine only sees a private address', function () {
    // The NAT case, and the reported one. `DnsVerifier::serverIp()` returns
    // null there by design — it refuses to report a private address as the
    // server's own — so without this the dashboard had nothing to show.
    Http::fake([
        '169.254.169.254/latest/meta-data/public-ipv4' => Http::response('198.51.100.7'),
        '*' => Http::response('', 404),
    ]);

    expect(app(ServerPublicIp::class)->detect(fn () => null))->toBe('198.51.100.7');
});

it('tries the other providers when the first does not answer', function () {
    // One link-local address, five different shapes behind it.
    Http::fake([
        '169.254.169.254/latest/meta-data/public-ipv4' => Http::response('', 404),
        '169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address' => Http::response('198.51.100.9'),
        '*' => Http::response('', 404),
    ]);

    expect(app(ServerPublicIp::class)->detect(fn () => null))->toBe('198.51.100.9');
});

it('refuses a private address from the metadata service', function () {
    // Returning it would be the same wrong answer in a new place — the whole
    // reason the route-table source is not trusted when it answers privately.
    Http::fake(['*' => Http::response('10.0.0.5')]);

    expect(app(ServerPublicIp::class)->detect(fn () => null))->toBeNull();
});

it('refuses anything that is not an IPv4 address', function () {
    // A metadata service answering with an HTML error page has not told us
    // the public IP.
    Http::fake(['*' => Http::response('<html><body>Not Found</body></html>')]);

    expect(app(ServerPublicIp::class)->detect(fn () => null))->toBeNull();
});

it('answers null on a machine with no metadata service at all', function () {
    // Bare metal behind a hardware NAT genuinely cannot know its own public
    // address. Null is the honest answer and the caller renders "could not
    // determine" — not a blank that reads like a bug.
    Http::fake(fn () => throw new ConnectionException('Connection refused'));

    expect(app(ServerPublicIp::class)->detect(fn () => null))->toBeNull();
});

it('does not ask twice within the cache window', function () {
    Http::fake(['*' => Http::response('198.51.100.7')]);

    $service = app(ServerPublicIp::class);

    expect($service->detect(fn () => null))->toBe('198.51.100.7');

    $first = count(Http::recorded());

    expect($service->detect(fn () => null))->toBe('198.51.100.7');

    // A dashboard poll must not cost a metadata round trip every time.
    Http::assertSentCount($first);
});

it('asks AWS with an IMDSv2 token, which Lightsail requires', function () {
    // Measured on a Lightsail instance (2026-12-19): the plain v1 read answers 401, so the panel
    // found no public address and the create form hid the temporary-domain switch.
    Http::fake([
        '169.254.169.254/latest/api/token' => Http::response('tok-123'),
        '169.254.169.254/latest/meta-data/public-ipv4' => fn ($request) => $request->hasHeader('X-aws-ec2-metadata-token', 'tok-123')
            ? Http::response('54.198.38.156')
            : Http::response('', 401),
        '*' => Http::response('', 404),
    ]);

    expect(app(ServerPublicIp::class)->detect(fn () => null))->toBe('54.198.38.156');

    Http::assertSent(fn ($request) => $request->method() === 'PUT'
        && str_ends_with($request->url(), '/latest/api/token')
        && $request->hasHeader('X-aws-ec2-metadata-token-ttl-seconds'));
});

it('falls back to the address the installer saved when no metadata service answers', function () {
    // A NAT with nothing to ask (a home router, an unknown cloud).
    Http::fake(fn () => throw new ConnectionException('Connection refused'));
    config(['server.public_ip' => '203.0.113.44']);

    expect(app(ServerPublicIp::class)->detect(fn () => null))->toBe('203.0.113.44');
});

it('prefers the live answers over the saved address, and ignores a private saved one', function () {
    config(['server.public_ip' => '203.0.113.44']);
    Http::fake(['*' => Http::response('', 404)]);

    // The route table wins: it is what the machine sees now.
    expect(app(ServerPublicIp::class)->detect(fn () => '198.51.100.20'))->toBe('198.51.100.20');

    Cache::flush();
    config(['server.public_ip' => '10.0.0.8']);

    expect(app(ServerPublicIp::class)->detect(fn () => null))->toBeNull();
});

it('marks a domain that points at the public address as verified, behind NAT too', function () {
    // The route table names only the private address there, so serverIp() is null and an own
    // domain pointing at this server never showed "DNS verified".
    Http::fake([
        '169.254.169.254/latest/api/token' => Http::response('tok'),
        '169.254.169.254/latest/meta-data/public-ipv4' => Http::response('54.198.38.156'),
        '*' => Http::response('', 404),
    ]);

    $verifier = Mockery::mock(DnsVerifier::class)->makePartial();
    $verifier->shouldReceive('resolve')->andReturn('54.198.38.156', '198.51.100.99');
    $verifier->shouldReceive('serverIp')->andReturnNull();

    $domain = Application::factory()->create()->domains()->create(['domain' => 'shop.example.com', 'type' => 'primary']);

    expect($verifier->verify($domain)->dns_verified_at)->not->toBeNull();

    // A name pointing somewhere else is still not verified.
    expect($verifier->verify($domain)->dns_verified_at)->toBeNull();
});
