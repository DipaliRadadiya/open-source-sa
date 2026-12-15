<?php

namespace App\Services\Server\Migrations;

use App\Actions\Server\Application\SetForceHttps;
use App\Actions\Server\Application\UploadCertificate;
use App\Enums\CertificateType;
use App\Http\Requests\Server\Application\StoreCertificateRequest;
use App\Models\Application;
use App\Models\Certificate;
use App\Models\SiteMigration;
use App\Services\Server\Certificates\CertificateFiles;
use App\Services\Server\Certificates\CertificateLock;
use App\Services\Server\ServerOps;
use App\Support\LocalizedText;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * A site's certificate, carried from the SOURCE panel to the TARGET one, so a site that keeps its
 * domain keeps HTTPS from the first minute after DNS moves.
 *
 *  - Source (with each dump): the certificate (full chain) and its key go next to the dump in
 *    `.panel/migration/`, with the dump's protection (root-owned folder, files root:<owner> 0640,
 *    readable through the restricted key only), and go with it on revoke or expiry. The key is
 *    copied root to root (`install`); it never passes through PHP on the source. An expired
 *    certificate is not exported at all.
 *  - Target (at cutover): only when the site keeps the source's domain. The pair must pass exactly
 *    what an upload on the SSL screen must ({@see StoreCertificateRequest}), and is installed
 *    through the same action ({@see UploadCertificate}), so this server's driver writes the vhost
 *    and reloads. The copies are deleted right after. Anything wrong is a warning, never a failed
 *    migration: the site works over HTTP and a new certificate can be issued.
 *
 * A Let's Encrypt certificate arrives as an uploaded one: certbot's renewal state belongs to the
 * source server, and its HTTP challenge can only pass here once DNS points here. The warning says
 * so, with the date it runs out.
 */
class MigrationCertificate
{
    public function __construct(
        private ServerOps $serverOps,
        private CertificateFiles $files,
    ) {}

    /**
     * SOURCE, for the facts Central reads: what would be copied. No key, no file content.
     *
     * @return array<string, mixed>|null
     */
    public function summary(Application $application): ?array
    {
        $certificate = $application->certificate;

        if ($certificate === null || ! $certificate->servable()) {
            return null;
        }

        return [
            'type' => $certificate->type->value,
            'domain' => strtolower((string) $application->domain),
            'names' => array_values((array) $certificate->domains),
            'expires_at' => $certificate->expires_at?->toIso8601String(),
            'expired' => $certificate->expired(),
            'force_https' => (bool) $certificate->force_https,
        ];
    }

    /**
     * Where the exported pair lives, next to the dump: `<dir>/<uuid>.crt` and `.key`.
     *
     * @return array{certificate: string, private_key: string}
     */
    public static function files(string $base): array
    {
        return ['certificate' => $base.'.crt', 'private_key' => $base.'.key'];
    }

    /**
     * SOURCE: export the site's certificate for this migration. Returns the facts-file entry, or
     * null when the site has no certificate. Called by the dump after the folder is made.
     *
     * @return array<string, mixed>|null
     */
    public function export(SiteMigration $migration, Application $application, string $directory, string $owner, string $work): ?array
    {
        $target = self::files($directory.'/'.$migration->uuid);

        // A dump made again after the certificate was removed must not leave the old pair behind.
        $this->run(['rm', '-f', $target['certificate'], $target['private_key']], $migration, 'certificate_remove_stale');

        $certificate = $application->fresh(['certificate'])->certificate;

        if ($certificate === null || ! $certificate->servable()) {
            return null;
        }

        $base = [
            'type' => $certificate->type->value,
            'names' => array_values((array) $certificate->domains),
            'force_https' => (bool) $certificate->force_https,
        ];

        $pem = $this->read((string) $certificate->certificate_path, $migration);

        // v7's uploads keep the chain in a file of its own; the target gets one full chain.
        if ($pem !== null && $certificate->servesSeparateChain()) {
            $pem = rtrim($pem)."\n".rtrim((string) $this->read((string) $certificate->chain_path, $migration))."\n";
        }

        $parsed = $pem === null ? false : @openssl_x509_parse($pem);

        if ($parsed === false) {
            return $base + ['status' => 'unreadable'];
        }

        $expiresAt = Carbon::createFromTimestamp((int) ($parsed['validTo_time_t'] ?? 0));
        $base['names'] = $this->files->subjectNames($pem) ?: $base['names'];
        $base['expires_at'] = $expiresAt->toIso8601String();
        $base['serial'] = strtoupper((string) ($parsed['serialNumberHex'] ?? ''));
        $base['fingerprint_sha256'] = (string) openssl_x509_fingerprint($pem, 'sha256');

        if ($expiresAt->isPast()) {
            return $base + ['status' => 'expired'];
        }

        $local = $work.'/certificate.pem';
        file_put_contents($local, $pem);
        @chmod($local, 0600);

        $installed = $this->run(['install', '-o', 'root', '-g', $owner, '-m', '0640', $local, $target['certificate']], $migration, 'certificate_export')
            // Root to root: the key is never read by the panel on this side.
            && $this->run(['install', '-o', 'root', '-g', $owner, '-m', '0640', (string) $certificate->private_key_path, $target['private_key']], $migration, 'certificate_key_export');

        if (! $installed) {
            $this->run(['rm', '-f', $target['certificate'], $target['private_key']], $migration, 'certificate_remove_partial');

            return $base + ['status' => 'unreadable'];
        }

        return $base + [
            'status' => 'exported',
            // Of the file as written: the target compares what it fetched.
            'sha256' => hash('sha256', $pem),
        ];
    }

    /**
     * TARGET, at cutover: install the source's certificate when the site kept its domain. Never
     * throws.
     *
     * @param  array<string, mixed>  $facts  the source's facts file (`ssl`)
     */
    public function import(SiteMigration $migration, Application $application, array $facts, TransferChannel $channel): void
    {
        $ssl = $facts['ssl'] ?? null;

        if (! is_array($ssl)) {
            return;
        }

        $sourceDomain = strtolower((string) ($migration->source['domain'] ?? ''));
        $domain = strtolower((string) $application->domain);
        $expires = self::day($ssl['expires_at'] ?? null);

        // Copying a certificate onto another name would be refused anyway; the real fix is a new one.
        if ($sourceDomain === '' || $domain !== $sourceDomain) {
            $migration->addWarning('ssl_domain_changed', ['domain' => $domain, 'source' => $sourceDomain]);

            return;
        }

        if (($ssl['status'] ?? null) === 'expired') {
            $migration->addWarning('ssl_expired', ['expires' => $expires]);

            return;
        }

        if (($ssl['status'] ?? null) !== 'exported') {
            $migration->addWarning('ssl_unreadable');

            return;
        }

        $paths = null;

        try {
            $paths = $channel->pullCertificate($migration);
            $pem = (string) @file_get_contents($paths['certificate']);

            // Not the file the source described (replaced half-way, or another migration's).
            if (! hash_equals((string) ($ssl['sha256'] ?? ''), hash('sha256', $pem))) {
                $migration->addWarning('ssl_unreadable');

                return;
            }

            $data = ['type' => CertificateType::Custom->value, ...self::split($pem), 'private_key' => (string) @file_get_contents($paths['private_key'])];
            $errors = StoreCertificateRequest::check($application, $data)->errors();

            if ($errors->isNotEmpty()) {
                $field = $errors->keys()[0];
                $migration->addWarning('ssl_refused', [
                    'reason' => LocalizedText::capture(fn () => (string) StoreCertificateRequest::check($application, $data)->errors()->first($field)),
                ]);

                return;
            }

            // The upload moves WordPress's address to https with wp-cli. A site that kept its
            // domain had no URL rewrite, so nothing fetched wp-cli on a server that never
            // installed WordPress itself (found live: the upload failed at `sync_url`).
            if ($application->site_type === 'wordpress') {
                app(ConfigFixups::class)->ensureWpCli($migration);
            }

            $lock = app(CertificateLock::class)->forChange($application);

            try {
                $certificate = app(UploadCertificate::class)->execute($application->refresh(), $data);
            } finally {
                $lock->release();
            }

            unset($data);
            $this->imported($migration, $certificate, $ssl, $expires);
        } catch (Throwable $failure) {
            report($failure);
            $migration->addWarning('ssl_import_failed', [
                'reference' => property_exists($failure, 'reference') && filled($failure->reference) ? (string) $failure->reference : '-',
            ]);
            $this->log($migration, 'warning', 'certificate import failed', ['detail' => $failure::class]);
        } finally {
            // The key is in the database (encrypted) and in the web server's folder now; the
            // copy fetched for the import goes.
            foreach ((array) $paths as $path) {
                @unlink($path);
            }
        }
    }

    /**
     * @param  array<string, mixed>  $ssl
     */
    private function imported(SiteMigration $migration, Certificate $certificate, array $ssl, string $expires): void
    {
        $type = CertificateType::tryFrom((string) ($ssl['type'] ?? '')) ?? CertificateType::Custom;

        $migration->addWarning('ssl_copied', [
            'type' => LocalizedText::capture(fn () => $type->label()),
            'names' => implode(', ', (array) $certificate->domains),
            'expires' => $expires,
        ]);

        if ($type === CertificateType::LetsEncrypt) {
            $migration->addWarning('ssl_letsencrypt_next', ['expires' => $expires]);
        }

        if (($ssl['force_https'] ?? false) === true) {
            try {
                app(SetForceHttps::class)->execute($certificate, true);
            } catch (Throwable $failure) {
                report($failure);
                $migration->addWarning('ssl_force_https_failed');
            }
        }

        $this->log($migration, 'info', 'certificate imported', [
            'type' => $type->value,
            'names' => $certificate->domains,
            'expires_at' => $certificate->expires_at?->toIso8601String(),
        ]);
    }

    /**
     * A full chain as the upload takes it: the first certificate, then the rest as the chain.
     *
     * @return array{certificate: string, chain: string|null}
     */
    public static function split(string $pem): array
    {
        preg_match_all('/-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----/s', $pem, $blocks);
        $blocks = $blocks[0];
        $leaf = array_shift($blocks);

        return [
            'certificate' => $leaf === null ? $pem : $leaf."\n",
            'chain' => $blocks === [] ? null : implode("\n", $blocks)."\n",
        ];
    }

    private static function day(mixed $iso): string
    {
        try {
            return is_string($iso) && $iso !== '' ? Carbon::parse($iso)->utc()->toDateString() : '-';
        } catch (Throwable) {
            return '-';
        }
    }

    /** The public certificate only: a key is never read on the source. */
    private function read(string $path, SiteMigration $migration): ?string
    {
        if ($path === '') {
            return null;
        }

        $result = $this->serverOps->run(['cat', $path], $this->context($migration, 'certificate_read'), timeout: 15, expectedExitCodes: [1]);

        return $result->ok && $result->exitCode() === 0 ? $result->output() : null;
    }

    private function run(array $command, SiteMigration $migration, string $op): bool
    {
        return $this->serverOps->run($command, $this->context($migration, $op), timeout: 30)->ok;
    }

    private function context(SiteMigration $migration, string $op): array
    {
        return ['feature' => 'site_migration', 'role' => $migration->role, 'op' => $op, 'migration' => $migration->uuid];
    }

    private function log(SiteMigration $migration, string $level, string $message, array $context = []): void
    {
        Log::channel('server-ops')->{$level}("site migration: {$message}", array_merge([
            'feature' => 'site_migration',
            'role' => $migration->role,
            'migration' => $migration->uuid,
            'application' => $migration->application_id,
        ], $context));
    }
}
