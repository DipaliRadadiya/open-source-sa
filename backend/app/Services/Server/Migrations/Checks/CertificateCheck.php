<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Enums\CertificateType;
use App\Services\Server\Migrations\CheckResult;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Whether the source's certificate (`ssl` from its facts) comes along. Never a problem: a site
 * without one works over HTTP and a new one can be issued. `skipped` with the reason when it will
 * not be copied: another domain here, or already expired.
 */
class CertificateCheck implements MigrationCheck
{
    public function key(): string
    {
        return 'certificate';
    }

    public function field(): string
    {
        return 'ssl';
    }

    public function run(array $input): CheckResult
    {
        if (! array_key_exists('ssl', $input)) {
            return new CheckResult($this->key(), skipped: true);
        }

        try {
            $ssl = $input['ssl'];

            if (! is_array($ssl)) {
                return new CheckResult($this->key(), detail: __('errors/migration.certificate_none'), skipped: true);
            }

            $expires = filled($ssl['expires_at'] ?? null) ? Carbon::parse($ssl['expires_at'])->utc()->toDateString() : '-';
            $sourceDomain = strtolower((string) ($ssl['domain'] ?? ''));
            $domain = strtolower((string) ($input['domain'] ?? ''));

            if ($sourceDomain !== '' && $sourceDomain !== $domain) {
                return new CheckResult($this->key(), detail: __('errors/migration.certificate_domain_changed', ['domain' => $domain, 'source' => $sourceDomain]), skipped: true);
            }

            if (($ssl['expired'] ?? false) === true || ($expires !== '-' && Carbon::parse($ssl['expires_at'])->isPast())) {
                return new CheckResult($this->key(), detail: __('errors/migration.certificate_expired', ['expires' => $expires]), skipped: true);
            }

            $type = CertificateType::tryFrom((string) ($ssl['type'] ?? '')) ?? CertificateType::Custom;

            return new CheckResult($this->key(), detail: __(
                $type === CertificateType::LetsEncrypt ? 'errors/migration.certificate_letsencrypt_detail' : 'errors/migration.certificate_detail',
                ['type' => $type->label(), 'names' => implode(', ', (array) ($ssl['names'] ?? [])), 'expires' => $expires],
            ));
        } catch (Throwable $e) {
            report($e);

            return new CheckResult($this->key(), skipped: true);
        }
    }
}
