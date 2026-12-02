<?php

use App\Enums\CertificateStatus;
use App\Enums\CertificateType;
use App\Enums\DomainType;
use App\Models\Application;
use App\Models\Certificate;
use App\Models\SystemUser;
use App\Models\User;
use App\Services\Server\Certificates\CertificateExpiry;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Process;

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();

    $systemUser = SystemUser::create([
        'username' => 'expuser', 'home_path' => '/home/expuser', 'shell' => '/bin/bash', 'sudo' => false,
    ]);

    $this->application = Application::forceCreate([
        'system_user_id' => $systemUser->id,
        'name' => 'Shop',
        'slug' => 'shop', 'domain' => 'shop.example.com', 'site_type' => 'wordpress',
        'serving_profile' => 'php', 'php_version' => '8.4', 'web_root' => '/', 'status' => 'active',
    ]);

    $this->application->domains()->create([
        'domain' => 'shop.example.com', 'type' => DomainType::Primary, 'dns_verified_at' => now(),
    ]);

    // Issued sixty days ago and, as far as the panel knows, about to expire.
    $this->certificate = Certificate::create([
        'application_id' => $this->application->id,
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Active,
        'domains' => ['shop.example.com'],
        'certificate_path' => '/etc/letsencrypt/live/shop.example.com/fullchain.pem',
        'private_key_path' => '/etc/letsencrypt/live/shop.example.com/privkey.pem',
        'issued_at' => now()->subDays(60),
        'expires_at' => now()->addDays(3),
    ]);
});

it('picks up a renewal that happened outside the panel', function () {
    // certbot's timer replaces the file without telling the panel; otherwise the screen counts
    // down to "expired" on a healthy site.
    Process::fake(fn () => Process::result(output: 'notAfter=Dec 31 23:59:59 2030 GMT'));

    $this->artisan('certificates:refresh-expiry')->assertSuccessful();

    expect($this->certificate->fresh()->expires_at?->format('Y'))->toBe('2030')
        ->and($this->certificate->fresh()->status)->toBe(CertificateStatus::Active);
});

it('reports a certificate whose file has gone rather than leaving it active', function () {
    // The vhost still points at the missing path. Recorded, not repaired: reissuing on a schedule
    // would burn rate limit on a problem nobody has looked at.
    Process::fake(fn () => Process::result(errorOutput: 'No such file or directory', exitCode: 1));

    $this->artisan('certificates:refresh-expiry')->assertSuccessful();

    $certificate = $this->certificate->fresh();

    expect($certificate->status)->toBe(CertificateStatus::Failed)
        ->and($certificate->reason)->toBe('file_missing')
        ->and($certificate->message())->not->toBeNull();
});

it('leaves an unchanged certificate alone', function () {
    $unchanged = $this->certificate->expires_at;

    Process::fake(fn () => Process::result(
        output: 'notAfter='.$unchanged->format('M j H:i:s Y').' GMT'
    ));

    $this->artisan('certificates:refresh-expiry')->assertSuccessful();

    expect($this->certificate->fresh()->updated_at->equalTo($this->certificate->updated_at))->toBeTrue();
});

it('surfaces the refreshed date and the warning flag through the API', function () {
    Process::fake(fn () => Process::result(output: 'notAfter=Dec 31 23:59:59 2030 GMT'));

    $this->artisan('certificates:refresh-expiry');

    $response = $this->actingAs($this->admin)
        ->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertOk();

    // The warning threshold is computed server-side so the rule lives in one place.
    expect($response->json('certificate.expiring_soon'))->toBeFalse()
        ->and($response->json('certificate.expired'))->toBeFalse()
        ->and($response->json('certificate.days_remaining'))->toBeGreaterThan(1000);
});

/*
 * Null is the honest answer for a certificate with no expiry date and must reach the client:
 * `expiring_soon` guards on `daysRemaining() !== null`, which never fires if null becomes 0.
 */
it('reports no days remaining for a certificate that has no expiry yet', function () {
    $this->certificate->update([
        'status' => CertificateStatus::Pending,
        'expires_at' => null,
    ]);

    expect($this->certificate->fresh()->daysRemaining())->toBeNull();

    $response = $this->actingAs($this->admin)
        ->getJson("/api/applications/{$this->application->id}/certificate")
        ->assertOk();

    expect($response->json('certificate.days_remaining'))->toBeNull()
        ->and($response->json('certificate.expiring_soon'))->toBeFalse()
        ->and($response->json('certificate.expired'))->toBeFalse();
});

it('does not touch certificates that are not active', function () {
    $this->certificate->update(['status' => CertificateStatus::Pending]);

    Process::fake(fn () => Process::result(output: 'notAfter=Dec 31 23:59:59 2030 GMT'));

    $this->artisan('certificates:refresh-expiry')->assertSuccessful();

    // A pending certificate has no file behind it yet, so there is nothing to read.
    Process::assertNothingRan();
});

it('repairs a missing renewal hook on a server whose certificates were adopted', function () {
    // Server Sync adopts certificates without installing the deploy hook (only issuing through the
    // panel did). Without it certbot renews on disk but the web server keeps serving the old
    // certificate from memory.
    Process::fake();

    Certificate::updateOrCreate(['application_id' => $this->application->id], [
        'type' => CertificateType::LetsEncrypt,
        'status' => CertificateStatus::Active,
        'domains' => ['shop.example.com'],
        'certificate_path' => '/etc/letsencrypt/live/shop.example.com/fullchain.pem',
    ]);

    $this->artisan('certificates:refresh-expiry')->assertSuccessful();

    // Daily and idempotent, so servers already in this state repair themselves too.
    Process::assertRan(fn ($p) => in_array('tee', $p->command, true)
        && str_contains(implode(' ', $p->command), 'renewal-hooks'));
});

it('writes no hook when nothing on the server renews', function () {
    // An uploaded certificate is not certbot's to renew, so no privileged write is needed.
    Process::fake();

    Certificate::updateOrCreate(['application_id' => $this->application->id], [
        'type' => CertificateType::Custom,
        'status' => CertificateStatus::Active,
        'domains' => ['shop.example.com'],
        'certificate_path' => '/etc/ssl/shop/fullchain.pem',
    ]);

    $this->artisan('certificates:refresh-expiry')->assertSuccessful();

    Process::assertNotRan(fn ($p) => str_contains(implode(' ', $p->command), 'renewal-hooks'));
});

describe('what the site actually serves', function () {
    /** `openssl x509` reads the file; `s_client` reads the handshake. */
    function fakeCertDates(string $onDisk, ?string $served): void
    {
        Process::fake(function ($process) use ($onDisk, $served) {
            $cmd = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;

            if (($cmd[1] ?? '') === 's_client') {
                return $served === null
                    ? Process::result(exitCode: 1, errorOutput: 'connect: Connection refused')
                    : Process::result(output: "Certificate chain\n   NotAfter: {$served}\n");
            }

            if (($cmd[1] ?? '') === 'x509') {
                return Process::result(output: "notAfter={$onDisk}\n");
            }

            return Process::result(exitCode: 0);
        });
    }

    function activeServedCertificate(): Certificate
    {
        return Certificate::updateOrCreate(['application_id' => test()->application->id], [
            'type' => CertificateType::LetsEncrypt,
            'status' => CertificateStatus::Active,
            'domains' => ['shop.example.com'],
            'certificate_path' => '/etc/letsencrypt/live/shop.example.com/fullchain.pem',
        ]);
    }

    it('notices when the server is still serving the certificate it renewed away from', function () {
        // The file renewed but the web server was never reloaded and still presents the old one.
        // Only the handshake check can see this; every other check reads the file.
        fakeCertDates('Nov 20 12:00:00 2026 GMT', 'Aug 22 12:00:00 2026 GMT');

        $certificate = activeServedCertificate();
        $this->artisan('certificates:refresh-expiry')->assertSuccessful();

        expect($certificate->fresh()->servingStale())->toBeTrue();
    });

    it('is content when the server serves what is on disk', function () {
        fakeCertDates('Nov 20 12:00:00 2026 GMT', 'Nov 20 12:00:00 2026 GMT');

        $certificate = activeServedCertificate();
        $this->artisan('certificates:refresh-expiry')->assertSuccessful();

        expect($certificate->fresh()->servingStale())->toBeFalse();
    });

    it('says it does not know rather than showing a tick when nothing answers', function () {
        // Nothing listening on 443 says nothing about the certificate; "unknown" must not render
        // as agreement.
        fakeCertDates('Nov 20 12:00:00 2026 GMT', null);

        $certificate = activeServedCertificate();
        $this->artisan('certificates:refresh-expiry')->assertSuccessful();

        $fresh = $certificate->fresh();

        expect($fresh->servingStale())->toBeNull()
            ->and($fresh->served_expires_at)->toBeNull()
            // Stamped even on failure: "looked and could not see" differs from "never looked".
            ->and($fresh->served_checked_at)->not->toBeNull();
    });

    it('looks again after an issue until the reloaded server hands out the new certificate', function () {
        // A graceful reload: the first looks still reach the old workers and the replaced certificate.
        $looks = 0;
        Process::fake(function ($process) use (&$looks) {
            $cmd = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;

            return ($cmd[1] ?? '') === 's_client'
                ? Process::result(output: '   NotAfter: '.(++$looks < 3 ? 'Feb  1 12:00:00 2027 GMT' : 'Nov 29 12:00:00 2036 GMT')."\n")
                : Process::result(exitCode: 0);
        });

        $certificate = activeServedCertificate();
        $certificate->update(['expires_at' => '2036-11-29 12:00:00']);

        app(CertificateExpiry::class)->recheckServed($certificate->fresh());

        expect($looks)->toBe(3)
            ->and($certificate->fresh()->servingStale())->toBeFalse();
    });

    it('saves only the final look, so a screen never sees the replaced certificate', function () {
        $saved = [];
        Certificate::updated(function (Certificate $c) use (&$saved) {
            if ($c->wasChanged('served_expires_at')) {
                $saved[] = $c->served_expires_at?->toDateString();
            }
        });
        $looks = 0;
        Process::fake(function ($process) use (&$looks) {
            $cmd = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;

            return ($cmd[1] ?? '') === 's_client'
                ? Process::result(output: '   NotAfter: '.(++$looks < 3 ? 'Feb  1 12:00:00 2027 GMT' : 'Nov 29 12:00:00 2036 GMT')."\n")
                : Process::result(exitCode: 0);
        });
        $certificate = activeServedCertificate();
        $certificate->update(['expires_at' => '2036-11-29 12:00:00']);
        $saved = [];

        app(CertificateExpiry::class)->recheckServed($certificate->fresh());

        expect($saved)->toBe(['2036-11-29']);
    });

    it('waits for the new certificate when the replaced one expires later', function () {
        // Self-signed (10 years) to Let's Encrypt (90 days): the old one is not "older", it is wrong.
        $looks = 0;
        Process::fake(function ($process) use (&$looks) {
            $cmd = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;

            return ($cmd[1] ?? '') === 's_client'
                ? Process::result(output: '   NotAfter: '.(++$looks < 3 ? 'Nov 29 12:00:00 2036 GMT' : 'Mar  2 12:00:00 2027 GMT')."\n")
                : Process::result(exitCode: 0);
        });

        $certificate = activeServedCertificate();
        $certificate->update(['expires_at' => '2027-03-02 12:00:00']);

        app(CertificateExpiry::class)->recheckServed($certificate->fresh());

        expect($looks)->toBe(3)
            ->and($certificate->fresh()->served_expires_at->toDateString())->toBe('2027-03-02');
    });

    it('gives up after a few looks, recording what it saw', function () {
        config(['server.certificates.served_recheck_attempts' => 4]);
        fakeCertDates('Nov 29 12:00:00 2036 GMT', 'Feb  1 12:00:00 2027 GMT');

        $certificate = activeServedCertificate();
        $certificate->update(['expires_at' => '2036-11-29 12:00:00']);

        app(CertificateExpiry::class)->recheckServed($certificate->fresh());

        Process::assertRanTimes(fn ($p) => in_array('s_client', $p->command, true), 4);
        expect($certificate->fresh()->servingStale())->toBeTrue();
    });

    it('can read a certificate browsers do not trust', function () {
        // Which certificate is served is one question, whether browsers trust it another: with
        // -verify_return_error a self-signed certificate aborted the handshake and was never read.
        fakeCertDates('Nov 20 12:00:00 2026 GMT', 'Nov 20 12:00:00 2026 GMT');

        activeServedCertificate();
        $this->artisan('certificates:refresh-expiry')->assertSuccessful();

        Process::assertNotRan(fn ($p) => in_array('-verify_return_error', $p->command, true));
    });

    it('asks for the right site by name', function () {
        fakeCertDates('Nov 20 12:00:00 2026 GMT', 'Nov 20 12:00:00 2026 GMT');

        activeServedCertificate();
        $this->artisan('certificates:refresh-expiry')->assertSuccessful();

        // Without SNI a multi-site server answers with its default certificate, which would be
        // read as this site's.
        Process::assertRan(fn ($p) => in_array('-servername', $p->command, true)
            && in_array('shop.example.com', $p->command, true)
            && in_array('127.0.0.1:443', $p->command, true));
    });
});

it('repairs the renewal hook for a certificate the panel has no row for', function () {
    // The panel's own certificate on OpenLiteSpeed is issued by install.sh with
    // `certbot certonly --webroot`, which reloads nothing on renewal, and has no row here.
    Process::fake();

    $this->certificate->update(['type' => CertificateType::Custom]);

    $renewal = sys_get_temp_dir().'/sv-renewal-'.bin2hex(random_bytes(4));
    mkdir($renewal);
    file_put_contents($renewal.'/panel.example.com.conf', "version = 2.9.0\n");
    config(['server.certificates.renewal_dir' => $renewal]);

    try {
        $this->artisan('certificates:refresh-expiry')->assertSuccessful();
    } finally {
        exec('rm -rf '.escapeshellarg($renewal));
    }

    Process::assertRan(fn ($p) => in_array('tee', $p->command, true)
        && str_contains(implode(' ', $p->command), 'renewal-hooks'));
});
