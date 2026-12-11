<?php

use App\Actions\Server\Application\ApplyVhost;
use App\Enums\CertificateStatus;
use App\Enums\CertificateType;
use App\Enums\DomainType;
use App\Http\Resources\CertificateResource;
use App\Jobs\IssueCertificate;
use App\Models\Application;
use App\Models\Certificate;
use App\Models\SyncRun;
use App\Models\SystemUser;
use App\Models\User;
use App\Services\ActivityLogger;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\Certificates\CertbotClient;
use App\Services\Server\Certificates\CertificateFiles;
use App\Services\Server\Sync\Discoverers\CertificateDiscoverer;
use App\Services\Server\WebServers\WebServerManager;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Queue;
use Symfony\Component\HttpKernel\Exception\HttpException;

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();

    $this->home = sys_get_temp_dir().'/sv-oss-certs-'.getmypid();
    config([
        'server.web_server' => 'nginx',
        'server.web_server_drivers.nginx.sites_dir' => $this->home.'/sites',
        'server.web_server_drivers.apache.sites_dir' => $this->home.'/sites',
        'server.web_server_drivers.openlitespeed.sites_dir' => $this->home.'/sites',
    ]);

    $systemUser = SystemUser::create([
        'username' => 'certuser', 'home_path' => $this->home, 'shell' => '/bin/bash', 'sudo' => false,
    ]);

    $this->application = Application::forceCreate([
        'system_user_id' => $systemUser->id,
        'name' => 'Shop',
        'slug' => 'shop',
        'domain' => 'shop.example.com',
        'site_type' => 'wordpress',
        'serving_profile' => 'php',
        'php_version' => '8.4',
        'web_root' => '/',
        'status' => 'active',
    ]);

    // DNS already verified — the gate itself is covered by its own test below.
    $this->application->domains()->create([
        'domain' => 'shop.example.com',
        'type' => DomainType::Primary,
        'dns_verified_at' => now(),
        'dns_resolved_ip' => '203.0.113.10',
    ]);

    Process::fake(fn ($process) => Process::result(exitCode: certPathProbe($process) ? 1 : 0));
});

it('uses HTTPS only when an active certificate covers the primary hostname', function () {
    expect($this->application->fresh()->url())->toBe('http://shop.example.com');

    $certificate = activeCertificate($this->application);
    expect($this->application->fresh()->url())->toBe('https://shop.example.com');

    $certificate->update(['domains' => ['other.example.com']]);
    expect($this->application->fresh()->url())->toBe('http://shop.example.com');

    $certificate->update(['domains' => ['*.example.com']]);
    expect($this->application->fresh()->url())->toBe('https://shop.example.com');

    $this->application->update(['domain' => 'deep.shop.example.com']);
    expect($this->application->fresh()->url())->toBe('http://deep.shop.example.com');

    $this->application->update(['domain' => 'example.com']);
    expect($this->application->fresh()->url())->toBe('http://example.com');
});

it('queues issuance and reports 202 rather than pretending it is done', function () {
    Queue::fake();

    // `force` skips the reachability dry run, which has its own test file. This
    // one is about what the endpoint returns, not about the gate in front of it.
    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", ['type' => 'letsencrypt', 'force' => true])
        ->assertStatus(202)
        ->assertJsonPath('certificate.status', 'pending')
        ->assertJsonPath('certificate.domains.0', 'shop.example.com');

    Queue::assertPushed(IssueCertificate::class);
});

it('refuses to request a certificate for a domain that is not reachable', function () {
    $this->application->domains()->update(['dns_verified_at' => null, 'dns_resolved_ip' => null]);

    // Not politeness — Let's Encrypt allows five failed authorisations per
    // hostname per hour, so an unchecked attempt locks the user out of the fix.
    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", ['type' => 'letsencrypt'])
        ->assertStatus(422)
        ->assertJsonValidationErrors('domain');

    expect(Certificate::count())->toBe(0);
});

it('issues, records the paths and puts TLS into the vhost', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);

    fakeCertbotSuccess();

    (new IssueCertificate($certificate->id))->handle(
        app(CertbotClient::class),
        app(CertificateFiles::class),
        app(ApplyVhost::class),
        app(WebServerManager::class),
        app(ActivityLogger::class),
    );

    $certificate->refresh();

    expect($certificate->status)->toBe(CertificateStatus::Active)
        // Named after the site, as v7 names it.
        ->and($certificate->certificate_path)->toBe("/etc/letsencrypt/live/{$this->application->slug}/fullchain.pem")
        ->and($certificate->expires_at?->format('Y-m-d'))->toBe('2030-01-01')
        ->and($this->application->fresh()->url())->toBe('https://shop.example.com');

    Process::assertRan(fn ($process) => in_array('option', $process->command, true)
        && in_array('home', $process->command, true)
        && in_array('https://shop.example.com', $process->command, true));

    $config = renderedCertVhost($this->application);

    expect($config)->toContain('listen 443 ssl')
        ->and($config)->toContain("/etc/letsencrypt/live/{$this->application->slug}/fullchain.pem");

    $this->assertDatabaseHas('activity_logs', ['type' => 'application', 'action' => 'certificate_issued']);
});

it('asks what is served right after a reissue, not at the next daily check', function () {
    // The certificate being replaced: its last look found the old date.
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
        'served_expires_at' => now()->addDays(3),
        'served_checked_at' => now()->subHour(),
    ]);

    Process::fake(function ($process) {
        if (in_array('-enddate', $process->command, true)) {
            return Process::result(output: 'notAfter=Jan  1 00:00:00 2030 GMT');
        }

        if (in_array('s_client', $process->command, true)) {
            return Process::result(output: "Certificate chain\n   NotAfter: Jan  1 00:00:00 2030 GMT\n");
        }

        return Process::result(exitCode: 0);
    });

    runIssueJob(new IssueCertificate($certificate->id));

    $certificate->refresh();

    expect($certificate->status)->toBe(CertificateStatus::Active)
        ->and($certificate->served_expires_at?->format('Y-m-d'))->toBe('2030-01-01')
        ->and($certificate->served_checked_at?->isToday())->toBeTrue();

    $this->actingAs($this->admin)->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertJsonPath('certificate.serving_stale', false);
});

it('forgets the old served date even when the web server cannot be asked', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
        'served_expires_at' => now()->addDays(3),
    ]);

    Process::fake(fn ($process) => match (true) {
        in_array('-enddate', $process->command, true) => Process::result(output: 'notAfter=Jan  1 00:00:00 2030 GMT'),
        in_array('s_client', $process->command, true) => Process::result(exitCode: 1, errorOutput: 'connect: Connection refused'),
        default => Process::result(exitCode: 0),
    });

    runIssueJob(new IssueCertificate($certificate->id));

    expect($certificate->fresh()->served_expires_at)->toBeNull()
        ->and($certificate->fresh()->status)->toBe(CertificateStatus::Active);
});

it('removes the Let\'s Encrypt lineage a self-signed certificate replaced', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::SelfSigned,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);

    fakeCertbotSuccess();

    // Left behind, certbot renews it forever for a certificate nothing uses.
    runIssueJob(new IssueCertificate($certificate->id, null, 'shop.example.com'));

    expect($certificate->fresh()->status)->toBe(CertificateStatus::Active);
    Process::assertRan(fn ($process) => in_array('delete', $process->command, true)
        && in_array('shop.example.com', $process->command, true));
});

it('keeps the lineage when Let\'s Encrypt reissues it under the same name', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);

    fakeCertbotSuccess();

    // The lineage is the site's name, as v7 names it.
    runIssueJob(new IssueCertificate($certificate->id, null, $this->application->slug));

    Process::assertNotRan(fn ($process) => in_array('delete', $process->command, true));
});

it('removes an uploaded key once Let\'s Encrypt replaces it', function () {
    [$pem, $key] = generateKeyPair('shop.example.com');

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom', 'certificate' => $pem, 'private_key' => $key,
        ])
        ->assertCreated();

    Queue::fake();

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", ['type' => 'letsencrypt', 'force' => true])
        ->assertStatus(202);

    $pushed = null;
    Queue::assertPushed(IssueCertificate::class, function (IssueCertificate $job) use (&$pushed) {
        $pushed = $job;

        return $job->previousFiles === ['/etc/ssl/certs/shop.crt', '/etc/ssl/private/shop.key'];
    });

    fakeCertbotSuccess();
    runIssueJob($pushed);

    $certificate = $this->application->fresh()->certificate;
    expect($certificate->type)->toBe(CertificateType::LetsEncrypt)
        ->and($certificate->status)->toBe(CertificateStatus::Active)
        ->and($certificate->uploaded_private_key)->toBeNull();

    Process::assertRan(fn ($process) => in_array('rm', $process->command, true)
        && in_array('/etc/ssl/private/shop.key', $process->command, true));
});

it('removes the Let\'s Encrypt lineage an uploaded certificate replaced', function () {
    activeCertificate($this->application);
    [$pem, $key] = generateKeyPair('shop.example.com');

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom', 'certificate' => $pem, 'private_key' => $key,
        ])
        ->assertCreated();

    Process::assertRan(fn ($process) => in_array('delete', $process->command, true)
        && in_array('--cert-name', $process->command, true)
        && in_array('shop.example.com', $process->command, true));
});

it('drives certbot through the webroot plugin, never the nginx one', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);

    fakeCertbotSuccess();

    (new IssueCertificate($certificate->id))->handle(
        app(CertbotClient::class),
        app(CertificateFiles::class),
        app(ApplyVhost::class),
        app(WebServerManager::class),
        app(ActivityLogger::class),
    );

    // The `--nginx` and `--apache` plugins work by editing the vhost, which the
    // panel regenerates on every domain change — their edits would be wiped and
    // HTTPS would vanish with nothing to explain it.
    Process::assertRan(fn ($process) => in_array('certonly', $process->command, true)
        && in_array('--webroot', $process->command, true)
        && ! in_array('--nginx', $process->command, true));
});

it('classifies a rate limit rather than telling the user to try again', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);

    Process::fake(function ($process) {
        if (in_array('certonly', $process->command, true)) {
            return Process::result(
                output: '',
                errorOutput: 'Error creating new order :: too many certificates (5) already issued for this exact set of identifiers',
                exitCode: 1,
            );
        }

        return Process::result(exitCode: 0);
    });

    (new IssueCertificate($certificate->id))->handle(
        app(CertbotClient::class),
        app(CertificateFiles::class),
        app(ApplyVhost::class),
        app(WebServerManager::class),
        app(ActivityLogger::class),
    );

    $certificate->refresh();

    expect($certificate->status)->toBe(CertificateStatus::Failed)
        ->and($certificate->reason)->toBe('rate_limited')
        // Retrying is exactly what must not happen, so the message has to say
        // when — not "something went wrong".
        ->and($certificate->message())->toContain('week');
});

it('never puts certbot output in front of the user', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Failed,
        'domains' => ['shop.example.com'],
        'reason' => 'unreachable',
    ]);

    $rendered = CertificateResource::make($certificate)->resolve();

    expect($rendered['message'])->toBe(__('certificate.failed.unreachable'))
        ->and($rendered['reason'])->toBe('unreachable');
});

it('leaves a readable row when the job dies outright', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Issuing,
        'domains' => ['shop.example.com'],
    ]);

    // Without this the row sits on `issuing` forever and the only honest thing
    // the screen could render is a spinner that never stops.
    (new IssueCertificate($certificate->id))->failed(new RuntimeException('worker died'));

    expect($certificate->fresh()->status)->toBe(CertificateStatus::Failed);
});

it('rejects TLS without pointing at certificate files while issuance is pending', function () {
    Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);
    certTestNginx('1.24.0');

    $config = renderedCertVhost($this->application->fresh());

    // The hostname must still own 443 or nginx falls through to another site's
    // SSL vhost. It rejects the handshake without naming the not-yet-created
    // certbot files.
    expect($config)->toContain('listen 443 ssl')
        ->and($config)->toContain('ssl_reject_handshake on')
        ->and($config)->not->toContain('/etc/letsencrypt/live/shop.example.com');
});

it('owns 443 with the reserved pair on an nginx too old to reject a handshake (Ubuntu 22.04)', function (string $version) {
    Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);
    certTestNginx($version);

    $config = renderedCertVhost($this->application->fresh());

    // nginx 1.18 has no `ssl_reject_handshake`, so `nginx -t` would fail. Still the hostname's
    // own 443 block, no certbot path, HTTPS closed, port 80 serving.
    expect($config)->not->toContain('ssl_reject_handshake')
        ->toContain('listen 443 ssl http2;', 'listen 80;')
        ->toContain('ssl_certificate     /etc/ssl/sv-oss/.panel-tls-reject.crt;')
        ->toContain('ssl_certificate_key /etc/ssl/sv-oss/.panel-tls-reject.key;')
        ->toContain("if (\$scheme = https) {\n        return 444;\n    }")
        ->toContain('fastcgi_pass')
        ->not->toContain('/etc/letsencrypt/live/shop.example.com');
})->with(['1.18.0', '1.19.3']);

it('rejects the handshake from the first nginx that has it', function () {
    certTestNginx('1.19.4');

    expect(renderedCertVhost($this->application->fresh()))->toContain('ssl_reject_handshake on;')
        ->not->toContain('.panel-tls-reject');
});

it('generates the reserved pair before writing a config that names it, on an old nginx only', function (string $version, bool $generated) {
    certTestNginx($version);
    $driver = app((string) config('server.web_server_drivers.nginx.driver'));

    $driver->apply($this->application->fresh(['domains', 'certificate', 'systemUser']), app(ApplicationProvisioner::class)->documentRoot($this->application));

    // Checked for, and generated when missing, under the same lock as Apache's.
    $namesPair = fn ($process) => str_contains(implode(' ', (array) $process->command), '.panel-tls-reject.crt');
    $generated ? Process::assertRan($namesPair) : Process::assertNotRan($namesPair);
})->with([
    'nginx 1.18' => ['1.18.0', true],
    'nginx 1.24' => ['1.24.0', false],
]);

it('refuses to force HTTPS without a working certificate', function () {
    Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);

    // Not a preference. Redirecting HTTP into the TLS rejection vhost takes
    // the site off the internet for every visitor at once.
    $this->actingAs($this->admin)
        ->putJson("/api/applications/{$this->application->id}/certificate/force-https", ['force_https' => true])
        ->assertStatus(422)
        ->assertJsonValidationErrors('force_https');
});

it('redirects to HTTPS while keeping the ACME path reachable on port 80', function () {
    activeCertificate($this->application);

    $this->actingAs($this->admin)
        ->putJson("/api/applications/{$this->application->id}/certificate/force-https", ['force_https' => true])
        ->assertOk()
        ->assertJsonPath('certificate.force_https', true);

    $config = renderedCertVhost($this->application->fresh());

    expect($config)->toContain('return 301 https://$host$request_uri')
        // Without this exception renewal stops working and the redirect goes on
        // pointing confidently at a certificate that has expired.
        ->and($config)->toContain('location ^~ /.well-known/acme-challenge/');
});

it('installs an uploaded certificate synchronously and stops claiming it renews', function () {
    [$pem, $key] = generateKeyPair('shop.example.com');

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $pem,
            'private_key' => $key,
        ])
        ->assertCreated()
        ->assertJsonPath('certificate.type', 'custom')
        ->assertJsonPath('certificate.status', 'active')
        // Nothing can renew an uploaded certificate; saying otherwise would be
        // a promise the panel cannot keep.
        ->assertJsonPath('certificate.renewable', false)
        ->assertJsonPath('certificate.auto_renew', false)
        // Self-signed: served, but every browser warns, so it is not "secured".
        ->assertJsonPath('certificate.trusted', false);

    // The key goes over stdin, never in a command — otherwise it is readable in
    // `ps` and lands in the server-ops log.
    Process::assertRan(fn ($process) => in_array('tee', $process->command, true)
        && str_contains((string) $process->input, 'PRIVATE KEY'));

    Process::assertNotRan(fn ($process) => collect($process->command)
        ->contains(fn ($part) => str_contains((string) $part, 'PRIVATE KEY')));
});

it('rejects a private key that does not match the certificate', function () {
    [$pem] = generateKeyPair('shop.example.com');
    [, $otherKey] = generateKeyPair('other.example.com');

    // Written happily by the filesystem, fails the config test, takes the site
    // down over a copy-paste. Caught while nothing has changed.
    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $pem,
            'private_key' => $otherKey,
        ])
        ->assertStatus(422)
        ->assertJsonValidationErrors('private_key');
});

it('rejects something that is not a PEM file at all', function () {
    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => 'not a certificate',
            'private_key' => 'not a key',
        ])
        ->assertStatus(422)
        ->assertJsonValidationErrors(['certificate', 'private_key']);
});

it('refuses an uploaded certificate that covers no name on the site', function () {
    activeCertificate($this->application);
    [$pem, $key] = generateKeyPair('example.org');

    // Must be refused: accepted, it would be marked active and replace the working certificate,
    // giving every visitor a name-mismatch error.
    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $pem,
            'private_key' => $key,
        ])
        ->assertStatus(422)
        ->assertJsonValidationErrors(['certificate' => 'shop.example.com']);

    expect($this->application->fresh()->certificate->type)->toBe(CertificateType::LetsEncrypt);
    Process::assertNotRan(fn ($process) => in_array('tee', $process->command, true));
});

it('accepts an uploaded wildcard that covers the site', function () {
    [$pem, $key] = generateKeyPair('*.example.com');

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $pem,
            'private_key' => $key,
        ])
        ->assertCreated();
});

it('refuses an uploaded certificate that has already expired', function () {
    [$pem, $key] = generateKeyPair('shop.example.com', days: 1);
    $this->travel(2)->days();

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $pem,
            'private_key' => $key,
        ])
        ->assertStatus(422)
        ->assertJsonValidationErrors(['certificate' => 'expired']);

    expect(Certificate::count())->toBe(0);
});

it('refuses an uploaded certificate that is not valid yet', function () {
    [$pem, $key] = generateKeyPair('shop.example.com');
    $this->travel(-2)->days();

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $pem,
            'private_key' => $key,
        ])
        ->assertStatus(422)
        ->assertJsonValidationErrors(['certificate' => 'not valid yet']);
});

it('refuses a chain that is not made of whole certificates', function (string $chain) {
    [$pem, $key] = generateKeyPair('shop.example.com');

    // OpenLiteSpeed quietly drops a block it cannot parse, so garbage would look like served
    // intermediates.
    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $pem,
            'private_key' => $key,
            'chain' => $chain,
        ])
        ->assertStatus(422)
        ->assertJsonValidationErrors('chain');
})->with([
    'not base64' => "-----BEGIN CERTIFICATE-----\n!!!garbage!!!\n-----END CERTIFICATE-----",
    'a private key' => fn () => generateKeyPair('x.example.com')[1],
    'trailing junk' => fn () => generateKeyPair('ca.example.com')[0]."\nnot a certificate",
]);

it('accepts a chain of real certificates', function () {
    [$pem, $key] = generateKeyPair('shop.example.com');
    [$intermediate] = generateKeyPair('Intermediate CA');

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $pem,
            'private_key' => $key,
            'chain' => $intermediate,
        ])
        ->assertCreated();
});

it('says a private key pasted into the certificate field is not a certificate', function () {
    [, $key] = generateKeyPair('shop.example.com');

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $key,
            'private_key' => $key,
        ])
        ->assertStatus(422)
        ->assertJsonValidationErrors(['certificate' => 'not a certificate'])
        ->assertJsonMissingValidationErrors('private_key');
});

it('names the domains that are on the site but not on the certificate', function () {
    activeCertificate($this->application);

    $this->application->domains()->create([
        'domain' => 'later.example.com',
        'type' => DomainType::Alias,
        'dns_verified_at' => now(),
    ]);

    // The failure that appears only in the visitor's browser: a name added
    // after issuance is served by a certificate that does not mention it.
    $response = $this->actingAs($this->admin)
        ->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertOk();

    expect($response->json('certificate.missing_domains'))->toBe(['later.example.com']);
});

it('does not call a name missing when the wildcard covers it', function () {
    // An uploaded *.example.com certificate covers shop.example.com; the screen must not warn it
    // is missing.
    $certificate = activeCertificate($this->application);
    $certificate->update(['type' => CertificateType::Custom, 'domains' => ['*.example.com']]);

    foreach (['blog.example.com', 'example.com', 'deep.blog.example.com', 'Other.Example.COM'] as $domain) {
        $this->application->domains()->create(['domain' => $domain, 'type' => DomainType::Alias, 'dns_verified_at' => now()]);
    }

    $response = $this->actingAs($this->admin)
        ->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertOk();

    // One label under the wildcard is covered, whatever its case; the bare
    // domain and two labels deep are not — a wildcard does not reach them.
    expect($response->json('certificate.missing_domains'))->toBe(['example.com', 'deep.blog.example.com']);
});

it('still names every domain when the certificate covers none of them', function () {
    $certificate = activeCertificate($this->application);
    $certificate->update(['type' => CertificateType::Custom, 'domains' => ['*.other.test']]);

    $response = $this->actingAs($this->admin)
        ->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertOk();

    expect($response->json('certificate.missing_domains'))->toBe(['shop.example.com']);
});

it('clears force HTTPS before rewriting the vhost when the certificate is removed', function () {
    $certificate = activeCertificate($this->application);
    $certificate->update(['force_https' => true]);

    $this->actingAs($this->admin)
        ->deleteJson("/api/applications/{$this->application->id}/certificate")
        ->assertNoContent();

    $config = renderedCertVhost($this->application->fresh());

    // Rewriting first would leave a config that redirects every visitor into
    // the TLS rejection vhost — not "no HTTPS", but no usable site.
    expect($config)->not->toContain('return 301 https://$host')
        ->and($config)->toContain('listen 80')
        ->and($this->application->fresh()->url())->toBe('http://shop.example.com');

    Process::assertRan(fn ($process) => in_array('option', $process->command, true)
        && in_array('home', $process->command, true)
        && in_array('http://shop.example.com', $process->command, true));

    Process::assertRan(fn ($process) => in_array('delete', $process->command, true)
        && in_array('--cert-name', $process->command, true));
});

it('keeps a failed certbot cleanup retryable and does not report success', function () {
    $certificate = activeCertificate($this->application);

    Process::fake(function ($process) {
        if (in_array('delete', $process->command, true)) {
            return Process::result(errorOutput: 'certbot cleanup failed', exitCode: 1);
        }

        return Process::result(exitCode: 0);
    });

    $this->actingAs($this->admin)
        ->deleteJson("/api/applications/{$this->application->id}/certificate")
        ->assertStatus(500);

    expect($certificate->fresh()->status)->toBe(CertificateStatus::Pending)
        ->and($this->application->fresh()->url())->toBe('http://shop.example.com');

    $this->assertDatabaseMissing('activity_logs', [
        'type' => 'application',
        'action' => 'certificate_removed',
    ]);

    // The retained row is the retry state. A second request completes cleanup
    // rather than claiming there is nothing left to remove.
    Process::fake(fn () => Process::result(exitCode: 0));

    $this->actingAs($this->admin)
        ->deleteJson("/api/applications/{$this->application->id}/certificate")
        ->assertNoContent();

    expect($certificate->fresh())->toBeNull();
});

it('removes uploaded and self-signed certificate files before deleting their rows', function (CertificateType $type) {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => $type,
        'status' => CertificateStatus::Active,
        'domains' => ['shop.example.com'],
        'certificate_path' => '/etc/ssl/sv-oss/original.example.com.crt',
        'private_key_path' => '/etc/ssl/sv-oss/original.example.com.key',
        'chain_path' => null,
    ]);

    $this->actingAs($this->admin)
        ->deleteJson("/api/applications/{$this->application->id}/certificate")
        ->assertNoContent();

    Process::assertRan(fn ($process) => in_array('rm', $process->command, true)
        && in_array('/etc/ssl/sv-oss/original.example.com.crt', $process->command, true)
        && in_array('/etc/ssl/sv-oss/original.example.com.key', $process->command, true));

    expect($certificate->fresh())->toBeNull();
})->with([CertificateType::Custom, CertificateType::SelfSigned]);

it('refuses a stored certificate path that escapes the private certificate directory', function () {
    Process::fake();

    expect(fn () => app(CertificateFiles::class)->remove([
        '/etc/ssl/sv-oss/../../etc/passwd',
    ], 'shop', $this->application->id))->toThrow(HttpException::class);

    Process::assertNotRan(fn ($process) => in_array('rm', $process->command, true));
});

it('does not carry a Let\'s Encrypt chain path over into an uploaded certificate', function () {
    activeCertificate($this->application)
        ->update(['chain_path' => '/etc/letsencrypt/live/shop.example.com/chain.pem']);

    [$pem, $key] = generateKeyPair('shop.example.com');

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", [
            'type' => 'custom',
            'certificate' => $pem,
            'private_key' => $key,
        ])
        ->assertCreated();

    expect($this->application->fresh()->certificate->chain_path)->toBeNull();
});

it('deletes an uploaded certificate whose row still names an old Let\'s Encrypt chain', function () {
    // A site that went Let's Encrypt -> upload keeps this state until the upload clears it. Deleting
    // it must not 500 after HTTPS is already off.
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::Custom,
        'status' => CertificateStatus::Active,
        'domains' => ['shop.example.com'],
        'certificate_path' => '/etc/ssl/sv-oss/shop.example.com.crt',
        'private_key_path' => '/etc/ssl/sv-oss/shop.example.com.key',
        'chain_path' => '/etc/letsencrypt/live/shop.example.com/chain.pem',
    ]);

    $this->actingAs($this->admin)
        ->deleteJson("/api/applications/{$this->application->id}/certificate")
        ->assertNoContent();

    Process::assertRan(fn ($process) => in_array('rm', $process->command, true)
        && in_array('/etc/ssl/sv-oss/shop.example.com.crt', $process->command, true));
    Process::assertNotRan(fn ($process) => in_array('rm', $process->command, true)
        && in_array('/etc/letsencrypt/live/shop.example.com/chain.pem', $process->command, true));

    expect($certificate->fresh())->toBeNull();
});

it('refuses a corrupted certificate path before taking HTTPS off the site', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::Custom,
        'status' => CertificateStatus::Active,
        'domains' => ['shop.example.com'],
        'certificate_path' => '/etc/ssl/sv-oss/../../passwd',
        'private_key_path' => '/etc/ssl/sv-oss/shop.example.com.key',
    ]);

    $this->actingAs($this->admin)
        ->deleteJson("/api/applications/{$this->application->id}/certificate")
        ->assertStatus(500);

    // Nothing changed: still active, still HTTPS, nothing removed.
    expect($certificate->fresh()->status)->toBe(CertificateStatus::Active)
        ->and($this->application->fresh()->url())->toBe('https://shop.example.com');

    Process::assertNotRan(fn ($process) => in_array('rm', $process->command, true));
});

it('rolls a partial application URL downgrade back when synchronization fails', function () {
    $certificate = activeCertificate($this->application);

    Process::fake(function ($process) {
        if (in_array('siteurl', $process->command, true)
            && in_array('http://shop.example.com', $process->command, true)) {
            return Process::result(errorOutput: 'second option failed', exitCode: 1);
        }

        return Process::result(exitCode: 0);
    });

    $this->actingAs($this->admin)
        ->deleteJson("/api/applications/{$this->application->id}/certificate")
        ->assertStatus(500);

    expect($certificate->fresh()->status)->toBe(CertificateStatus::Active)
        ->and($this->application->fresh()->url())->toBe('https://shop.example.com');

    Process::assertRan(fn ($process) => in_array('home', $process->command, true)
        && in_array('http://shop.example.com', $process->command, true));
    Process::assertRan(fn ($process) => in_array('home', $process->command, true)
        && in_array('https://shop.example.com', $process->command, true));
});

it('renders an isolated no-certificate TLS sink for every web server', function (string $driver) {
    config(['server.web_server' => $driver]);
    certTestNginx('1.24.0');

    $config = renderedCertVhost($this->application->fresh(), $driver);

    expect($config)->toContain('shop.example.com');

    match ($driver) {
        'nginx' => expect($config)->toContain('ssl_reject_handshake on'),
        'apache' => expect($config)
            ->toContain('<VirtualHost *:443>')
            ->toContain('/etc/ssl/sv-oss/.panel-tls-reject.crt')
            ->toContain('Require all denied'),
        'openlitespeed' => expect($config)
            ->toContain('/etc/ssl/sv-oss/.panel-tls-reject.crt')
            ->toContain('RewriteCond %{HTTPS} =on')
            ->toContain('RewriteRule ^ - [F,L]'),
    };
})->with(['nginx', 'apache', 'openlitespeed']);

it('never serves an SSL-enabled Craft site for a certificate-less Mautic hostname', function (string $driver) {
    $this->application->update(['site_type' => 'mautic']);

    $craft = Application::forceCreate([
        'system_user_id' => $this->application->system_user_id,
        'name' => 'Craft',
        'slug' => 'craft',
        'domain' => 'craft.example.com',
        'site_type' => 'craftcms',
        'serving_profile' => 'php',
        'php_version' => '8.4',
        'web_root' => '/web',
        'status' => 'active',
    ]);
    $craft->domains()->create([
        'domain' => 'craft.example.com',
        'type' => DomainType::Primary,
        'dns_verified_at' => now(),
    ]);
    Certificate::create([
        'application_id' => $craft->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Active,
        'domains' => ['craft.example.com'],
        'certificate_path' => '/etc/letsencrypt/live/craft.example.com/fullchain.pem',
        'private_key_path' => '/etc/letsencrypt/live/craft.example.com/privkey.pem',
    ]);

    certTestNginx('1.24.0');
    $mauticConfig = renderedCertVhost($this->application->fresh(), $driver);
    $craftConfig = renderedCertVhost($craft->fresh(), $driver);

    expect($mauticConfig)->toContain('shop.example.com')
        ->not->toContain('/etc/letsencrypt/live/craft.example.com')
        ->and($craftConfig)->toContain('/etc/letsencrypt/live/craft.example.com/fullchain.pem');

    match ($driver) {
        'nginx' => expect($mauticConfig)->toContain('ssl_reject_handshake on'),
        'apache' => expect($mauticConfig)->toContain('Require all denied'),
        'openlitespeed' => expect($mauticConfig)->toContain('RewriteCond %{HTTPS} =on'),
    };
})->with(['nginx', 'apache', 'openlitespeed']);

it('creates the shared TLS rejection certificate lazily on a brownfield server', function () {
    Process::fake(function ($process) {
        $command = $process->command[0] === 'sudo'
            ? array_slice($process->command, 2)
            : $process->command;

        if (($command[0] ?? null) === 'test'
            && in_array('/etc/ssl/sv-oss/.panel-tls-reject.crt', $command, true)) {
            return Process::result(exitCode: 1);
        }

        return Process::result(exitCode: 0);
    });

    $driver = app((string) config('server.web_server_drivers.apache.driver'));
    $result = $driver->apply($this->application->fresh(['domains', 'certificate', 'systemUser']), $this->application->documentRoot());

    expect($result->ok)->toBeTrue();

    Process::assertRan(function ($process) {
        $command = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;

        return ($command[0] ?? null) === 'openssl' && in_array('/CN=unmatched.invalid', $command, true);
    });
    Process::assertRan(function ($process) {
        $command = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;

        return ($command[0] ?? null) === 'chmod'
            && in_array('/etc/ssl/sv-oss/.panel-tls-reject.key', $command, true);
    });
});

it('returns null rather than 404 when a site has no certificate', function () {
    $this->actingAs($this->admin)
        ->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertOk()
        ->assertJsonPath('certificate', null);
});

it('needs manage on app_domain to change anything', function () {
    $viewer = User::factory()->create();
    grantPermission($viewer, 'app_domain');

    $this->actingAs($viewer)
        ->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertOk();

    $this->actingAs($viewer)
        ->postJson("/api/applications/{$this->application->id}/certificate", ['type' => 'letsencrypt'])
        ->assertForbidden();
});

it('validates force HTTPS in its form request', function (mixed $value) {
    activeCertificate($this->application);

    $this->actingAs($this->admin)
        ->putJson("/api/applications/{$this->application->id}/certificate/force-https", ['force_https' => $value])
        ->assertStatus(422)
        ->assertJsonValidationErrors('force_https');
})->with(['missing' => null, 'not a boolean' => 'sometimes']);

it('needs manage on app_domain to force HTTPS', function () {
    activeCertificate($this->application);
    $viewer = User::factory()->create();
    grantPermission($viewer, 'app_domain');

    $this->actingAs($viewer)
        ->putJson("/api/applications/{$this->application->id}/certificate/force-https", ['force_https' => true])
        ->assertForbidden();

    expect($this->application->fresh()->certificate->force_https)->toBeFalse();
});

it('lets a self-signed certificate cover a name Let\'s Encrypt could never reach', function () {
    Queue::fake();

    // The one case where unresolvable names are the point: an internal or
    // staging hostname. Requiring DNS here would refuse the only situation
    // self-signing exists for.
    $this->application->domains()->update(['dns_verified_at' => null]);

    $this->actingAs($this->admin)
        ->postJson("/api/applications/{$this->application->id}/certificate", ['type' => 'self_signed'])
        ->assertStatus(202)
        ->assertJsonPath('certificate.renewable', false);
});

it('sends a redirect name on before forcing HTTPS on OpenLiteSpeed', function (string $profile) {
    config(['server.web_server' => 'openlitespeed']);
    $this->application->update(['serving_profile' => $profile]);
    activeCertificate($this->application)->update(['force_https' => true]);

    $this->application->domains()->create([
        'domain' => 'old.example.com',
        'type' => DomainType::Redirect,
        'redirect_to' => 'https://shop.example.com',
        'redirect_status' => 301,
    ]);

    $config = renderedCertVhost($this->application->fresh(), 'openlitespeed');
    $redirect = strpos($config, 'RewriteCond %{HTTP_HOST} ^old\.example\.com$');
    $force = strpos($config, 'RewriteRule ^/?(.*)$ https://%{HTTP_HOST}/$1');

    // Forcing first sent http://old.example.com to https://old.example.com,
    // a name the certificate does not cover: a TLS error, never the redirect.
    expect($redirect)->not->toBeFalse()
        ->and($force)->not->toBeFalse()
        ->and($redirect)->toBeLessThan($force);
})->with(['php', 'static', 'node']);

it('sends an alias the certificate does not cover to the primary when forcing HTTPS', function (string $driver, string $profile) {
    config(['server.web_server' => $driver]);
    $this->application->update(['serving_profile' => $profile]);
    activeCertificate($this->application)->update([
        'force_https' => true,
        'domains' => ['shop.example.com', 'www.shop.example.com'],
    ]);

    foreach (['www.shop.example.com', 'new.example.com'] as $alias) {
        $this->application->domains()->create(['domain' => $alias, 'type' => DomainType::Alias]);
    }

    $config = renderedCertVhost($this->application->fresh(), $driver);

    // new.example.com is not on the certificate: https://new.example.com was a
    // TLS error. www is covered and keeps its own host.
    if ($driver === 'nginx') {
        $location = substr($config, strpos($config, 'location / {'));
        $location = substr($location, 0, strpos($location, "\n    }") + 6);

        expect($location)->toContain('if ($host = new.example.com)')
            ->and($location)->toContain('return 301 https://shop.example.com$request_uri;')
            ->and($location)->toContain('return 301 https://$host$request_uri;')
            ->and($location)->not->toContain('www.shop.example.com')
            // Server-level would also swallow the ACME challenge for the name,
            // and the certificate could never be reissued to include it.
            ->and(strpos($config, 'if ($host = new.example.com)'))->toBeGreaterThan(strpos($config, 'location ^~ /.well-known/acme-challenge/'));
    } else {
        $alias = strpos($config, 'RewriteCond %{HTTP_HOST} ^new\\.example\\.com$ [NC]');
        $general = strpos($config, 'RewriteRule ^/?(.*)$ https://%{HTTP_HOST}/$1 [R=301,L]');

        expect($alias)->not->toBeFalse()
            ->and($alias)->toBeLessThan($general)
            ->and(substr($config, $alias, $general - $alias))->toContain('!^/\\.well-known/acme-challenge/')
            ->and(substr($config, $alias, $general - $alias))->toContain('https://shop.example.com/$1 [R=301,L]')
            ->and($config)->not->toContain('^www\\.shop\\.example\\.com$');
    }
})->with(['nginx', 'openlitespeed'])->with(['php', 'static', 'node']);

it('adds no alias redirect when HTTPS is not forced', function (string $driver) {
    config(['server.web_server' => $driver]);
    activeCertificate($this->application);
    $this->application->domains()->create(['domain' => 'new.example.com', 'type' => DomainType::Alias]);

    expect(renderedCertVhost($this->application->fresh(), $driver))
        ->not->toContain('https://shop.example.com$request_uri')
        ->not->toContain('https://shop.example.com/$1');
})->with(['nginx', 'openlitespeed']);

it('renders TLS on all three web servers', function (string $driver) {
    config(['server.web_server' => $driver]);

    activeCertificate($this->application);

    $config = renderedCertVhost($this->application->fresh(), $driver);

    expect($config)->toContain('/etc/letsencrypt/live/shop.example.com/fullchain.pem')
        ->and($config)->toContain('/etc/letsencrypt/live/shop.example.com/privkey.pem');
})->with(['nginx', 'apache', 'openlitespeed']);

/**
 * certbot succeeds and `openssl x509 -enddate` answers for the written file: the expiry is read
 * off disk, not assumed from a lifetime, since certificate lifetimes are shrinking.
 */
function runIssueJob(IssueCertificate $job): void
{
    $job->handle(
        app(CertbotClient::class),
        app(CertificateFiles::class),
        app(ApplyVhost::class),
        app(WebServerManager::class),
        app(ActivityLogger::class),
    );
}

function fakeCertbotSuccess(): void
{
    Process::fake(function ($process) {
        if (in_array('-enddate', $process->command, true)) {
            return Process::result(output: 'notAfter=Jan  1 00:00:00 2030 GMT');
        }

        return Process::result(exitCode: certPathProbe($process) ? 1 : 0);
    });
}

function activeCertificate(Application $application): Certificate
{
    return Certificate::create([
        'application_id' => $application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Active,
        'domains' => ['shop.example.com'],
        'certificate_path' => '/etc/letsencrypt/live/shop.example.com/fullchain.pem',
        'private_key_path' => '/etc/letsencrypt/live/shop.example.com/privkey.pem',
        'issued_at' => now(),
        'expires_at' => now()->addDays(89),
    ]);
}

function renderedCertVhost(Application $application, ?string $driverName = null): string
{
    $driver = $driverName === null
        ? app(WebServerManager::class)->driver()
        : app((string) config("server.web_server_drivers.{$driverName}.driver"));

    return $driver->renderConfig(
        $application->fresh(['domains', 'certificate', 'systemUser']),
        app(ApplicationProvisioner::class)->documentRoot($application),
    );
}

/**
 * The beforeEach fake, answering `nginx -v` with this version. The no-certificate
 * reject on 443 is chosen by it ({@see NginxDriver::rejectsHandshake()}).
 */
function certTestNginx(string $version): void
{
    Process::fake(fn ($process) => array_slice($process->command, -2) === ['nginx', '-v']
        ? Process::result(errorOutput: "nginx version: nginx/{$version}")
        : Process::result(exitCode: certPathProbe($process) ? 1 : 0));
}

/**
 * A real self-signed pair, so the key/certificate matching is exercised against
 * OpenSSL rather than against a fixture that only looks right.
 *
 * @return array{0: string, 1: string}
 */
function generateKeyPair(string $commonName, int $days = 365): array
{
    $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
    $csr = openssl_csr_new(['commonName' => $commonName], $key, ['digest_alg' => 'sha256']);
    $cert = openssl_csr_sign($csr, null, $key, $days, ['digest_alg' => 'sha256']);

    openssl_x509_export($cert, $pem);
    openssl_pkey_export($key, $privateKey);

    return [$pem, $privateKey];
}

describe('whether browsers trust an upload', function () {
    /** A CA of our own, and a server certificate it signed: trusted only where the CA is. */
    function caSignedPair(string $commonName): array
    {
        $caKey = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $caCert = openssl_csr_sign(openssl_csr_new(['commonName' => 'Test Root CA'], $caKey, ['digest_alg' => 'sha256']), null, $caKey, 365, ['digest_alg' => 'sha256', 'x509_extensions' => 'v3_ca']);
        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $cert = openssl_csr_sign(openssl_csr_new(['commonName' => $commonName], $key, ['digest_alg' => 'sha256']), $caCert, $caKey, 90, ['digest_alg' => 'sha256'], random_int(1, PHP_INT_MAX));

        openssl_x509_export($caCert, $caPem);
        openssl_x509_export($cert, $pem);
        openssl_pkey_export($key, $privateKey);

        return [$pem, $privateKey, $caPem];
    }

    it('trusts a certificate an authority in the trust store signed', function () {
        [$pem, $key, $caPem] = caSignedPair('shop.example.com');
        $bundle = tempnam(sys_get_temp_dir(), 'ca-');
        file_put_contents($bundle, $caPem);
        config(['server.certificates.ca_bundle' => $bundle]);

        expect(app(CertificateFiles::class)->trustedByBrowsers($pem))->toBeTrue();
        @unlink($bundle);
    });

    it('does not trust one signed by an authority browsers do not know', function () {
        [$pem] = caSignedPair('shop.example.com');

        expect(app(CertificateFiles::class)->trustedByBrowsers($pem))->toBeFalse();
    });

    it('does not trust a self-signed one', function () {
        [$pem] = generateKeyPair('shop.example.com');

        expect(app(CertificateFiles::class)->trustedByBrowsers($pem))->toBeFalse();
    });

    it('says unknown, not untrusted, when the server has no trust store', function () {
        config(['server.certificates.ca_bundle' => '/nonexistent/ca.crt']);
        [$pem] = generateKeyPair('shop.example.com');

        expect(app(CertificateFiles::class)->trustedByBrowsers($pem))->toBeNull();
    });

    it('puts the same answer on the application, for lists that only have the site', function () {
        $this->actingAs($this->admin)->getJson("/api/applications/{$this->application->id}")
            ->assertJsonPath('application.certificate_trusted', null);

        Certificate::updateOrCreate(['application_id' => $this->application->id], [
            'type' => CertificateType::SelfSigned, 'status' => CertificateStatus::Active,
            'domains' => [$this->application->domain],
            'certificate_path' => '/etc/ssl/certs/x.crt', 'private_key_path' => '/etc/ssl/private/x.key',
        ]);

        $this->actingAs($this->admin)->getJson("/api/applications/{$this->application->id}")
            ->assertJsonPath('application.certificate_trusted', false);
    });

    it('reports the panel\'s own kinds by type', function () {
        $certificate = new Certificate(['type' => CertificateType::LetsEncrypt]);
        expect($certificate->trustedByBrowsers())->toBeTrue();

        $certificate->type = CertificateType::SelfSigned;
        expect($certificate->trustedByBrowsers())->toBeFalse();
    });
});

/*
|--------------------------------------------------------------------------
| How long is left
|--------------------------------------------------------------------------
|
| `expires_at_human` is `diffForHumans()`, which reports a single unit. On a 90-day Let's Encrypt
| certificate that collapses the whole band in which anybody decides to act:
|
|   30d -> "4 weeks"   45d -> "1 month"   59d -> "1 month"   60d -> "1 month"
|   89d -> "2 months"  90d -> "2 months"  1d  -> "23 hours"
|
| These tests pin that `days_remaining` distinguishes what the sentence cannot.
*/

it('distinguishes expiry dates that diffForHumans renders identically', function () {
    $soon = activeCertificate($this->application);
    $soon->forceFill(['expires_at' => now()->addDays(45)])->save();
    $soonRendered = CertificateResource::make($soon->fresh())->resolve();

    $later = $soon->fresh();
    $later->forceFill(['expires_at' => now()->addDays(59)])->save();
    $laterRendered = CertificateResource::make($later->fresh())->resolve();

    // One is comfortable, the other is inside Let's Encrypt's own renewal window. The sentence
    // counts days, the same number as days_remaining.
    expect($soonRendered['expires_at_human'])->toBe('45 days from now')
        ->and($laterRendered['expires_at_human'])->toBe('59 days from now')
        ->and($soonRendered['days_remaining'])->toBe(45)
        ->and($laterRendered['days_remaining'])->toBe(59);
});

it('reports an expired certificate as a negative number, not zero', function () {
    // Clamping would render "expired eleven days ago" identically to "expires
    // within the hour", and those call for different reactions.
    $certificate = activeCertificate($this->application);
    $certificate->forceFill(['expires_at' => now()->subDays(11)])->save();

    $rendered = CertificateResource::make($certificate->fresh())->resolve();

    expect($rendered['days_remaining'])->toBe(-11)
        ->and($rendered['expired'])->toBeTrue();
});

it('has no number when there is no expiry date', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Issuing,
        'domains' => ['shop.example.com'],
    ]);

    expect(CertificateResource::make($certificate)->resolve()['days_remaining'])->toBeNull();
});

/*
| With password protection on and Force HTTPS off, plain http would ask for the site password in
| clear. A certificate sends http to https before the prompt, on every web server.
*/

it('sends http to https before asking for the site password, whatever Force HTTPS says', function (string $driver, string $redirect) {
    activeCertificate($this->application);
    $this->application->forceFill(['basic_auth_enabled' => true, 'basic_auth_username' => 'staff'])->save();

    expect(renderedCertVhost($this->application->fresh(), $driver))->toContain($redirect);
})->with([
    'nginx' => ['nginx', 'return 301 https://$host$request_uri;'],
    'apache' => ['apache', 'RewriteRule ^ https://%{SERVER_NAME}%{REQUEST_URI} [R=301,L]'],
    'openlitespeed' => ['openlitespeed', 'RewriteRule ^/?(.*)$ https://%{HTTP_HOST}/$1 [R=301,L]'],
]);

it('leaves an http-only site with a password working, and says the password is unencrypted', function () {
    $this->application->forceFill(['basic_auth_enabled' => true, 'basic_auth_username' => 'staff'])->save();

    // Nothing to redirect to without a certificate.
    expect(renderedCertVhost($this->application->fresh(), 'nginx'))->not->toContain('return 301 https://');

    $this->actingAs($this->admin)->getJson("/api/applications/{$this->application->id}")
        ->assertJsonPath('application.basic_auth_unencrypted', true);

    activeCertificate($this->application);

    $this->actingAs($this->admin)->getJson("/api/applications/{$this->application->id}")
        ->assertJsonPath('application.basic_auth_unencrypted', false);
});

it('does not force https for a site without a password when Force HTTPS is off', function () {
    activeCertificate($this->application);

    expect(renderedCertVhost($this->application->fresh(), 'nginx'))->not->toContain('return 301 https://$host$request_uri;');
});

it('issues under the site\'s name and removes a lineage named after the domain (v7 layout B3)', function () {
    // v7 names a lineage after the site. One issued under v8's old rule (the
    // first domain) is replaced by the site-named one, then removed so it does
    // not go on renewing a name nothing serves.
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);

    fakeCertbotSuccess();

    runIssueJob(new IssueCertificate($certificate->id, null, 'shop.example.com'));

    $slug = $this->application->slug;

    Process::assertRan(fn ($p) => in_array('certonly', $p->command, true)
        && $p->command[array_search('--cert-name', $p->command, true) + 1] === $slug);
    Process::assertRan(fn ($p) => in_array('delete', $p->command, true) && in_array('shop.example.com', $p->command, true));
    expect($certificate->fresh()->lineageName())->toBe($slug);
});

describe('custom certificates in v7\'s layout', function () {
    /** A fake where the named paths already exist on the box. */
    function certPathsTaken(array $taken): void
    {
        Process::fake(function ($process) use ($taken) {
            if (in_array('-enddate', (array) $process->command, true)) {
                return Process::result(output: 'notAfter=Jan  1 00:00:00 2030 GMT');
            }

            if (certPathProbe($process)) {
                return Process::result(exitCode: in_array($process->command[2], $taken, true) ? 0 : 1);
            }

            return Process::result(exitCode: 0);
        });
    }

    function uploadShopCertificate($test, ?Application $application = null)
    {
        $application ??= $test->application;
        [$pem, $key] = generateKeyPair($application->domain);

        return $test->actingAs($test->admin)
            ->postJson("/api/applications/{$application->id}/certificate", [
                'type' => 'custom', 'certificate' => $pem, 'private_key' => $key,
            ]);
    }

    it('writes an uploaded pair to /etc/ssl/certs/{app}.crt and /etc/ssl/private/{app}.key', function () {
        uploadShopCertificate($this)->assertCreated();

        $certificate = $this->application->fresh()->certificate;
        expect($certificate->certificate_path)->toBe('/etc/ssl/certs/shop.crt')
            ->and($certificate->private_key_path)->toBe('/etc/ssl/private/shop.key');

        Process::assertRan(fn ($process) => $process->command === ['tee', '/etc/ssl/certs/shop.crt']);
        Process::assertRan(fn ($process) => $process->command === ['tee', '/etc/ssl/private/shop.key']);
    });

    it('creates the key file 0600 before the key is written into it', function () {
        $commands = [];
        Process::fake(function ($process) use (&$commands) {
            $commands[] = (array) $process->command;

            return Process::result(exitCode: certPathProbe($process) ? 1 : 0);
        });

        uploadShopCertificate($this)->assertCreated();

        $ran = collect($commands);
        $created = $ran->search(['install', '-m', '0600', '/dev/null', '/etc/ssl/private/shop.key']);
        $written = $ran->search(['tee', '/etc/ssl/private/shop.key']);

        expect($created)->not->toBeFalse()
            ->and($written)->not->toBeFalse()
            ->and($created)->toBeLessThan($written);
    });

    it('never re-modes the distro\'s own /etc/ssl directories', function () {
        uploadShopCertificate($this)->assertCreated();

        Process::assertNotRan(fn ($process) => ($process->command[0] ?? null) === 'install'
            && in_array('-d', (array) $process->command, true)
            && collect((array) $process->command)->contains(fn ($part) => in_array($part, ['/etc/ssl/certs', '/etc/ssl/private'], true)));
    });

    it('refuses to overwrite a file that is not this application\'s, and writes nothing', function () {
        certPathsTaken(['/etc/ssl/certs/shop.crt']);

        uploadShopCertificate($this)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('certificate')
            ->assertJsonPath('errors.certificate.0', __('certificate.file_taken', ['path' => '/etc/ssl/certs/shop.crt']));

        Process::assertNotRan(fn ($process) => in_array('tee', (array) $process->command, true));
        Process::assertNotRan(fn ($process) => ($process->command[0] ?? null) === 'install');
        expect($this->application->fresh()->certificate)->toBeNull();
    });

    it('refuses rather than writes when it could not ask whether the file is there', function () {
        Process::fake(fn ($process) => certPathProbe($process)
            ? Process::result(errorOutput: 'sudo: a password is required', exitCode: 1)
            : Process::result(exitCode: 0));

        uploadShopCertificate($this)->assertUnprocessable();

        Process::assertNotRan(fn ($process) => in_array('tee', (array) $process->command, true));
    });

    it('will not let an application named ca-certificates replace the server\'s trust store', function () {
        $application = Application::forceCreate([
            'system_user_id' => $this->application->system_user_id,
            'name' => 'ca-certificates',
            'slug' => 'ca-certificates',
            'domain' => 'ca.example.com',
            'site_type' => 'wordpress',
            'serving_profile' => 'php',
            'php_version' => '8.4',
            'web_root' => '/',
            'status' => 'active',
        ]);
        $application->domains()->create(['domain' => 'ca.example.com', 'type' => DomainType::Primary, 'dns_verified_at' => now()]);
        certPathsTaken(['/etc/ssl/certs/ca-certificates.crt']);

        uploadShopCertificate($this, $application)
            ->assertUnprocessable()
            ->assertJsonPath('errors.certificate.0', __('certificate.file_taken', ['path' => '/etc/ssl/certs/ca-certificates.crt']));

        // Read, at most — `test`, and the v7-pair check's `stat`/`cat`/`openssl`, which then rejects
        // it. Never written, moved or removed.
        Process::assertNotRan(fn ($process) => in_array('/etc/ssl/certs/ca-certificates.crt', (array) $process->command, true)
            && ! in_array($process->command[0] ?? null, ['test', 'stat', 'cat', 'openssl'], true));
    });

    it('replaces its own uploaded certificate in place', function () {
        Certificate::create([
            'application_id' => $this->application->id,
            'type' => CertificateType::Custom,
            'status' => CertificateStatus::Active,
            'domains' => ['shop.example.com'],
            'certificate_path' => '/etc/ssl/certs/shop.crt',
            'private_key_path' => '/etc/ssl/private/shop.key',
        ]);
        // Both exist — they are this application's own.
        certPathsTaken(['/etc/ssl/certs/shop.crt', '/etc/ssl/private/shop.key']);

        uploadShopCertificate($this)->assertCreated();

        Process::assertRan(fn ($process) => $process->command === ['tee', '/etc/ssl/certs/shop.crt']);
        // Same paths, so nothing is "replaced" and no certificate file is removed.
        Process::assertNotRan(fn ($process) => ($process->command[0] ?? null) === 'rm'
            && collect((array) $process->command)->contains(fn ($part) => str_starts_with((string) $part, '/etc/ssl/')));
    });

    it('removes a pair older versions kept in the panel directory once the upload serves', function () {
        Certificate::create([
            'application_id' => $this->application->id,
            'type' => CertificateType::Custom,
            'status' => CertificateStatus::Active,
            'domains' => ['shop.example.com'],
            'certificate_path' => '/etc/ssl/sv-oss/shop.example.com.crt',
            'private_key_path' => '/etc/ssl/sv-oss/shop.example.com.key',
        ]);

        uploadShopCertificate($this)->assertCreated();

        Process::assertRan(fn ($process) => ($process->command[0] ?? null) === 'rm'
            && in_array('/etc/ssl/sv-oss/shop.example.com.key', (array) $process->command, true));
    });

    it('revokes the lineage an upload replaced by its real name, the site\'s (B3)', function () {
        Certificate::create([
            'application_id' => $this->application->id,
            'type' => CertificateType::LetsEncrypt,
            'status' => CertificateStatus::Active,
            'domains' => ['shop.example.com'],
            'certificate_path' => '/etc/letsencrypt/live/shop/fullchain.pem',
            'private_key_path' => '/etc/letsencrypt/live/shop/privkey.pem',
        ]);

        uploadShopCertificate($this)->assertCreated();

        Process::assertRan(fn ($process) => in_array('delete', (array) $process->command, true)
            && in_array('--cert-name', (array) $process->command, true)
            && in_array('shop', (array) $process->command, true));
    });

    it('writes a self-signed pair to the same v7 paths', function () {
        $certificate = Certificate::create([
            'application_id' => $this->application->id,
            'type' => CertificateType::SelfSigned,
            'status' => CertificateStatus::Pending,
            'domains' => ['shop.example.com'],
        ]);
        fakeCertbotSuccess();

        runIssueJob(new IssueCertificate($certificate->id));

        expect($certificate->fresh()->status)->toBe(CertificateStatus::Active)
            ->and($certificate->fresh()->certificate_path)->toBe('/etc/ssl/certs/shop.crt')
            ->and($certificate->fresh()->private_key_path)->toBe('/etc/ssl/private/shop.key');
        Process::assertRan(fn ($process) => in_array('-keyout', (array) $process->command, true)
            && in_array('/etc/ssl/private/shop.key', (array) $process->command, true));
    });

    it('refuses a self-signed request while the file is someone else\'s', function () {
        certPathsTaken(['/etc/ssl/private/shop.key']);
        Queue::fake();

        $this->actingAs($this->admin)
            ->postJson("/api/applications/{$this->application->id}/certificate", ['type' => 'self_signed'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('type');

        Queue::assertNothingPushed();
    });

    it('fails a queued self-signed job when the file was taken meanwhile', function () {
        $certificate = Certificate::create([
            'application_id' => $this->application->id,
            'type' => CertificateType::SelfSigned,
            'status' => CertificateStatus::Pending,
            'domains' => ['shop.example.com'],
        ]);
        certPathsTaken(['/etc/ssl/certs/shop.crt']);

        runIssueJob(new IssueCertificate($certificate->id));

        expect($certificate->fresh()->status)->toBe(CertificateStatus::Failed)
            ->and($certificate->fresh()->reason)->toBe('file_taken');
        Process::assertNotRan(fn ($process) => in_array('-keyout', (array) $process->command, true));
    });

    it('only ever deletes the application\'s own two files in /etc/ssl', function () {
        Process::fake();
        $files = app(CertificateFiles::class);

        expect($files->managedFiles(['/etc/ssl/certs/shop.crt', '/etc/ssl/private/shop.key'], 'shop'))
            ->toBe(['/etc/ssl/certs/shop.crt', '/etc/ssl/private/shop.key']);

        // Another application's, the trust store, the distro's key: never.
        foreach (['/etc/ssl/certs/blog.crt', '/etc/ssl/certs/ca-certificates.crt', '/etc/ssl/private/ssl-cert-snakeoil.key', '/etc/ssl/certs/shop.key'] as $path) {
            expect(fn () => $files->remove([$path], 'shop', $this->application->id))->toThrow(HttpException::class);
        }

        Process::assertNotRan(fn ($process) => ($process->command[0] ?? null) === 'rm');
    });
});

/*
|--------------------------------------------------------------------------
| A certificate v7 left
|--------------------------------------------------------------------------
|
| v7's agent (ssl.go, customSSLCertificate) wrote an uploaded pair to /etc/ssl/certs/{app}.crt and
| /etc/ssl/private/{app}.key — the panel's own paths — and, on Apache and OpenLiteSpeed, the chain
| to /etc/ssl/certs/{app}_ca_bundle.crt. On a server moved from v7 those are there with no row.
*/
describe('a certificate v7 left', function () {
    /**
     * @param  array<string, mixed>  $options  files, links, key_matches, names
     */
    function fakeV7Pair(array $options = []): ArrayObject
    {
        $runs = new ArrayObject;
        $files = $options['files'] ?? ['/etc/ssl/certs/shop.crt', '/etc/ssl/private/shop.key'];
        $links = $options['links'] ?? [];
        [$pem] = generateKeyPair($options['name'] ?? 'shop.example.com');

        Process::fake(function ($process) use ($runs, $files, $links, $pem, $options) {
            $command = (array) $process->command;
            $runs[] = $command;
            $last = (string) end($command);

            return match (true) {
                ($command[0] ?? null) === 'stat' => in_array($last, $links, true)
                    ? Process::result(output: "symbolic link\n")
                    : (in_array($last, $files, true) ? Process::result(output: "regular file\n") : Process::result(exitCode: 1)),
                ($command[0] ?? null) === 'cat' && $last === '/etc/ssl/certs/shop.crt' => Process::result(output: $pem),
                ($command[0] ?? null) === 'openssl' && in_array('-pubkey', $command, true) => Process::result(output: "-----BEGIN PUBLIC KEY-----\nAAA\n"),
                ($command[0] ?? null) === 'openssl' && in_array('-pubout', $command, true) => Process::result(output: ($options['key_matches'] ?? true) ? "-----BEGIN PUBLIC KEY-----\nAAA\n" : "-----BEGIN PUBLIC KEY-----\nBBB\n"),
                in_array('-enddate', $command, true) => Process::result(output: 'notAfter=Jan  1 00:00:00 2030 GMT'),
                certPathProbe($process) => Process::result(exitCode: in_array($command[2], [...$files, ...$links], true) ? 0 : 1),
                default => Process::result(exitCode: 0),
            };
        });

        return $runs;
    }

    it('recognises v7\'s pair for this site, with its separate chain', function () {
        fakeV7Pair(['files' => ['/etc/ssl/certs/shop.crt', '/etc/ssl/private/shop.key', '/etc/ssl/certs/shop_ca_bundle.crt']]);

        expect(app(CertificateFiles::class)->v7Pair('shop', ['shop.example.com']))->toMatchArray([
            'certificate' => '/etc/ssl/certs/shop.crt',
            'private_key' => '/etc/ssl/private/shop.key',
            'chain' => '/etc/ssl/certs/shop_ca_bundle.crt',
            'domains' => ['shop.example.com'],
        ]);
    });

    it('does not take a pair that is not provably this site\'s', function (array $options) {
        fakeV7Pair($options);

        expect(app(CertificateFiles::class)->v7Pair('shop', ['shop.example.com']))->toBeNull();
    })->with([
        'key from another certificate' => [['key_matches' => false]],
        'certificate for another name' => [['name' => 'other.example.com']],
        'a link, not a file' => [['files' => ['/etc/ssl/private/shop.key'], 'links' => ['/etc/ssl/certs/shop.crt']]],
        'no key' => [['files' => ['/etc/ssl/certs/shop.crt']]],
    ]);

    it('never reads the private key itself, only its public half', function () {
        $runs = fakeV7Pair();

        app(CertificateFiles::class)->v7Pair('shop', ['shop.example.com']);

        expect(collect($runs)->filter(fn ($c) => ($c[0] ?? null) === 'cat' && in_array('/etc/ssl/private/shop.key', $c, true)))->toBeEmpty();
    });

    it('lets the owner upload over it instead of refusing the file as taken', function () {
        $runs = fakeV7Pair(['files' => ['/etc/ssl/certs/shop.crt', '/etc/ssl/private/shop.key', '/etc/ssl/certs/shop_ca_bundle.crt']]);

        uploadShopCertificate($this)->assertCreated();

        expect($this->application->fresh()->certificate->certificate_path)->toBe('/etc/ssl/certs/shop.crt')
            // The chain is bundled into the new .crt: v7's chain file goes.
            ->and(collect($runs)->contains(fn ($c) => $c === ['rm', '-f', '--', '/etc/ssl/certs/shop_ca_bundle.crt']))->toBeTrue();
    });

    it('still refuses the same files when they are not v7\'s pair for this site', function () {
        fakeV7Pair(['key_matches' => false]);

        uploadShopCertificate($this)
            ->assertUnprocessable()
            ->assertJsonPath('errors.certificate.0', __('certificate.file_taken', ['path' => '/etc/ssl/certs/shop.crt']));
    });

    it('lets a self-signed certificate replace it too', function () {
        Queue::fake();
        fakeV7Pair();

        $this->actingAs($this->admin)
            ->postJson("/api/applications/{$this->application->id}/certificate", ['type' => 'self_signed'])
            ->assertStatus(202);

        Queue::assertPushed(IssueCertificate::class);
    });

    it('is adopted by Server Sync as an uploaded certificate', function () {
        fakeV7Pair(['files' => ['/etc/ssl/certs/shop.crt', '/etc/ssl/private/shop.key', '/etc/ssl/certs/shop_ca_bundle.crt']]);
        $discoverer = app(CertificateDiscoverer::class);

        $items = $discoverer->discover(new SyncRun);

        expect($items)->toHaveCount(1);
        $certificate = $discoverer->adopt($items[0]);
        expect($certificate->type)->toBe(CertificateType::Custom)
            ->and($certificate->status)->toBe(CertificateStatus::Active)
            ->and($certificate->application_id)->toBe($this->application->id)
            ->and($certificate->chain_path)->toBe('/etc/ssl/certs/shop_ca_bundle.crt')
            ->and($certificate->auto_renew)->toBeFalse()
            ->and($this->application->fresh()->url())->toBe('https://shop.example.com');
    });

    it('is not adopted for a site that already has a certificate', function () {
        fakeV7Pair();
        activeCertificate($this->application);

        expect(app(CertificateDiscoverer::class)->discover(new SyncRun))->toBe([]);
    });

    it('serves v7\'s separate chain on Apache and OpenLiteSpeed', function (string $driver, string $directive) {
        config(['server.web_server' => $driver]);
        Certificate::create([
            'application_id' => $this->application->id,
            'type' => CertificateType::Custom,
            'status' => CertificateStatus::Active,
            'domains' => ['shop.example.com'],
            'certificate_path' => '/etc/ssl/certs/shop.crt',
            'private_key_path' => '/etc/ssl/private/shop.key',
            'chain_path' => '/etc/ssl/certs/shop_ca_bundle.crt',
        ]);

        expect(renderedCertVhost($this->application, $driver))->toMatch('~^\s*'.$directive.'\s+/etc/ssl/certs/shop_ca_bundle\.crt$~m');
    })->with([
        'Apache' => ['apache', 'SSLCertificateChainFile'],
        'OpenLiteSpeed' => ['openlitespeed', 'CACertFile'],
    ]);

    it('names no chain file for an upload made here or a Let\'s Encrypt certificate', function (string $driver) {
        config(['server.web_server' => $driver]);
        $certificate = activeCertificate($this->application);
        $certificate->update(['chain_path' => '/etc/letsencrypt/live/shop/chain.pem']);

        expect(renderedCertVhost($this->application, $driver))->not->toContain('SSLCertificateChainFile')->not->toContain('CACertFile');

        $certificate->update(['type' => CertificateType::Custom, 'chain_path' => null]);

        expect(renderedCertVhost($this->application, $driver))->not->toContain('SSLCertificateChainFile')->not->toContain('CACertFile');
    })->with(['apache', 'openlitespeed']);

    it('removes v7\'s chain file with the certificate, as v7\'s uninstall did', function () {
        $runs = fakeV7Pair();
        Certificate::create([
            'application_id' => $this->application->id,
            'type' => CertificateType::Custom,
            'status' => CertificateStatus::Active,
            'domains' => ['shop.example.com'],
            'certificate_path' => '/etc/ssl/certs/shop.crt',
            'private_key_path' => '/etc/ssl/private/shop.key',
            'chain_path' => '/etc/ssl/certs/shop_ca_bundle.crt',
        ]);

        $this->actingAs($this->admin)
            ->deleteJson("/api/applications/{$this->application->id}/certificate")
            ->assertSuccessful();

        expect(collect($runs)->contains(fn ($c) => ($c[0] ?? null) === 'rm' && in_array('/etc/ssl/certs/shop_ca_bundle.crt', $c, true)
            && in_array('/etc/ssl/certs/shop.crt', $c, true)))->toBeTrue();
    });

    it('accepts only this site\'s own chain file for removal', function () {
        Process::fake();
        $files = app(CertificateFiles::class);

        expect($files->managedFiles(['/etc/ssl/certs/shop_ca_bundle.crt'], 'shop'))->toBe(['/etc/ssl/certs/shop_ca_bundle.crt']);
        expect(fn () => $files->managedFiles(['/etc/ssl/certs/blog_ca_bundle.crt'], 'shop'))->toThrow(HttpException::class);
    });
});

it('adopts a Let\'s Encrypt lineage named after the site, as v7 and the panel name it', function () {
    [$pem] = generateKeyPair('shop.example.com');
    Process::fake(function ($process) use ($pem) {
        $command = (array) $process->command;

        return match (true) {
            ($command[0] ?? null) === 'find' => Process::result(output: "/etc/letsencrypt/live/shop\n/etc/letsencrypt/live/README\n"),
            ($command[0] ?? null) === 'cat' && end($command) === '/etc/letsencrypt/live/shop/fullchain.pem' => Process::result(output: $pem),
            in_array('-enddate', $command, true) => Process::result(output: 'notAfter=Jan  1 00:00:00 2030 GMT'),
            default => Process::result(exitCode: 1),
        };
    });

    $items = app(CertificateDiscoverer::class)->discover(new SyncRun);

    expect($items)->toHaveCount(1)
        ->and($items[0]['attributes']['application_id'])->toBe($this->application->id)
        ->and($items[0]['attributes']['domains'])->toBe(['shop.example.com'])
        ->and($items[0]['attributes']['certificate_path'])->toBe('/etc/letsencrypt/live/shop/fullchain.pem');
});

it('does not adopt a lineage named after the site when it covers none of its names', function () {
    [$pem] = generateKeyPair('elsewhere.example.net');
    Process::fake(fn ($process) => match (true) {
        ($process->command[0] ?? null) === 'find' => Process::result(output: "/etc/letsencrypt/live/shop\n"),
        ($process->command[0] ?? null) === 'cat' => Process::result(output: $pem),
        default => Process::result(exitCode: 1),
    });

    expect(app(CertificateDiscoverer::class)->discover(new SyncRun))->toBe([]);
});

it('removes v7\'s chain file once a self-signed certificate replaced v7\'s', function () {
    $certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::SelfSigned,
        'status' => CertificateStatus::Pending,
        'domains' => ['shop.example.com'],
    ]);
    $runs = fakeV7Pair(['files' => ['/etc/ssl/certs/shop.crt', '/etc/ssl/private/shop.key', '/etc/ssl/certs/shop_ca_bundle.crt']]);

    runIssueJob(new IssueCertificate($certificate->id));

    expect($certificate->fresh()->status)->toBe(CertificateStatus::Active)
        ->and(collect($runs)->contains(fn ($c) => $c === ['rm', '-f', '--', '/etc/ssl/certs/shop_ca_bundle.crt']))->toBeTrue();
});

/*
| Support QA 2026-12-11: password protection forced the redirect while the SSL screen showed
| Force HTTPS off. `force_https` stays the user's own switch; `https_forced` and
| `https_forced_by` say what visitors really get and why, from the same rule as the vhost.
*/

it('says https is forced by password protection while the user\'s own switch stays off', function () {
    activeCertificate($this->application);
    $this->application->forceFill(['basic_auth_enabled' => true, 'basic_auth_username' => 'staff'])->save();

    $this->actingAs($this->admin)->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertOk()
        ->assertJsonPath('certificate.force_https', false)
        ->assertJsonPath('certificate.https_forced', true)
        ->assertJsonPath('certificate.https_forced_by', 'password_protection');

    // The same rule as the vhost: forced in the API exactly when the config redirects.
    expect(renderedCertVhost($this->application->fresh(), 'nginx'))->toContain('return 301 https://$host$request_uri;');
});

it('keeps the user\'s own Force HTTPS when password protection is turned off', function () {
    activeCertificate($this->application);
    $this->application->forceFill(['basic_auth_enabled' => true, 'basic_auth_username' => 'staff'])->save();

    // Turned on while the password already forces it: saved as the user's own choice.
    $this->actingAs($this->admin)->putJson("/api/applications/{$this->application->id}/certificate/force-https", ['force_https' => true])
        ->assertOk()
        ->assertJsonPath('certificate.force_https', true)
        ->assertJsonPath('certificate.https_forced_by', 'force_https');

    $this->application->forceFill(['basic_auth_enabled' => false])->save();

    $this->actingAs($this->admin)->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertJsonPath('certificate.https_forced', true)
        ->assertJsonPath('certificate.https_forced_by', 'force_https');
});

it('says nothing is forced with neither the switch nor a password', function () {
    activeCertificate($this->application);

    $this->actingAs($this->admin)->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertJsonPath('certificate.https_forced', false)
        ->assertJsonPath('certificate.https_forced_by', null);

    expect(renderedCertVhost($this->application->fresh(), 'nginx'))->not->toContain('return 301 https://$host$request_uri;');
});

it('forces nothing without a certificate the site can be served on', function () {
    $this->application->forceFill(['basic_auth_enabled' => true, 'basic_auth_username' => 'staff'])->save();

    expect($this->application->fresh()->httpsForcedBy())->toBeNull();
});
