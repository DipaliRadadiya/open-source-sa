<?php

namespace App\Services\Server\Migrations;

use App\Enums\CertificateType;
use App\Exceptions\Server\MigrationFailed;
use App\Services\Server\Migrations\Checks\DiskCheck;
use Illuminate\Support\Facades\Lang;
use Illuminate\Support\Number;

/**
 * What the user should know before a site migration starts, built from the real facts of the
 * preflight body, in the reader's language. Central shows the list on the wizard's first screen;
 * it is in the preflight's 200 and 422 and in the create answer.
 *
 * One note per topic, each `{code, group, message}`. `code` and `group` never change with the
 * facts or the language; the wording does (a certificate that is copied or not, counts, sizes).
 * Groups, in order: `copied`, `not_copied`, `how`, `old_site`, `requirements`.
 */
class MigrationNotes
{
    /**
     * @param  array<string, mixed>  $input  the validated preflight (or create) body
     * @return list<array{code: string, group: string, message: string}>
     */
    public function for(array $input): array
    {
        $domain = strtolower((string) ($input['domain'] ?? ''));
        $database = is_array($input['database'] ?? null) ? $input['database'] : null;
        $sizes = (array) ($input['size_bytes'] ?? []);
        $ssl = is_array($input['ssl'] ?? null) ? $input['ssl'] : null;
        $changed = $this->domainChanged($input, $domain, $ssl);
        $crons = array_values(array_filter((array) ($input['cron_jobs'] ?? []), 'is_array'));
        $workers = array_values(array_filter((array) ($input['workers'] ?? []), 'is_array'));

        $notes = [];
        $add = function (string $code, string $group, string ...$sentences) use (&$notes): void {
            $notes[] = ['code' => $code, 'group' => $group, 'message' => implode(' ', array_filter($sentences))];
        };

        // ── What is copied ──
        $add('copy_files', 'copied', $this->t('copy_files'));

        if ($database !== null) {
            $add('copy_database', 'copied', $this->t('copy_database', [
                'database' => (string) ($database['name'] ?? ''),
                'size' => $this->size((int) ($sizes['database'] ?? 0)),
            ]));
        }

        $settings = array_keys(array_intersect_key((array) ($input['php_settings'] ?? []), array_flip(MigrationPhpSettings::KEYS)));
        $add('copy_php_settings', 'copied', $settings === []
            ? $this->t('copy_php_settings_default')
            : $this->t('copy_php_settings', ['settings' => implode(', ', $settings)]));

        $add('copy_ssl', 'copied', $this->sslNote($ssl, $domain, $changed));

        $add('copy_background_jobs', 'copied', $crons === [] && $workers === []
            ? $this->t('copy_background_none')
            : $this->t('copy_background', ['cron_jobs' => count($crons), 'workers' => count($workers)]));

        // ── What the user does / what is not copied ──
        $add('user_dns', 'not_copied', $this->t('user_dns', ['domain' => $domain]));

        if (($letsEncrypt = $this->letsEncryptNote($ssl, $domain, $changed)) !== null) {
            $add('user_letsencrypt', 'not_copied', $letsEncrypt);
        }

        $add('not_managed', 'not_copied', $this->t('not_managed'));

        // ── How it runs ──
        $add('how_it_runs', 'how',
            $this->t('how_first_copy'),
            match ($changed) {
                true => $this->t('how_test_domain', ['domain' => $domain]),
                false => $this->t('how_test_hosts', ['domain' => $domain]),
                null => $this->t('how_test'),
            },
            $database !== null
                ? $this->t('how_switch_database', ['size' => $this->size((int) ($sizes['database'] ?? 0))])
                : $this->t('how_switch_files'),
        );

        // ── The old site ──
        $activeCrons = count(array_filter($crons, fn (array $job) => (bool) ($job['active'] ?? true)));
        $enabledWorkers = count(array_filter($workers, fn (array $worker) => (bool) ($worker['enabled'] ?? true)));
        $add('old_site', 'old_site',
            $this->t('old_site'),
            match (true) {
                $activeCrons > 0 && $enabledWorkers > 0 => $this->t('old_site_background', ['cron_jobs' => $activeCrons, 'workers' => $enabledWorkers]),
                $activeCrons > 0 => $this->t('old_site_crons', ['cron_jobs' => $activeCrons]),
                $enabledWorkers > 0 => $this->t('old_site_workers', ['workers' => $enabledWorkers]),
                default => '',
            },
        );

        // ── Requirements ──
        $add('require_web_server', 'requirements', ...$this->webServerNote($input));
        $add('require_ssh', 'requirements', $this->sshNote(is_array($input['ssh_login'] ?? null) ? $input['ssh_login'] : null));
        $add('require_disk', 'requirements', $this->t('require_disk', [
            'size' => $this->size((int) ceil(((int) ($sizes['files'] ?? 0) + (int) ($sizes['database'] ?? 0)) * DiskCheck::MARGIN)),
        ]));

        return $notes;
    }

    /**
     * Whether the site gets another domain here: from `source.domain` when Central sends it, else
     * from the certificate's names, else unknown (null).
     *
     * @param  array<string, mixed>|null  $ssl
     */
    private function domainChanged(array $input, string $domain, ?array $ssl): ?bool
    {
        $source = strtolower((string) ($input['source']['domain'] ?? ''));

        if ($source !== '') {
            return $source !== $domain;
        }

        if ($ssl !== null && filled($ssl['domain'] ?? null)) {
            $names = array_map('strtolower', array_merge([(string) $ssl['domain']], (array) ($ssl['names'] ?? [])));

            return ! in_array($domain, $names, true);
        }

        return null;
    }

    /** @param  array<string, mixed>|null  $ssl */
    private function sslNote(?array $ssl, string $domain, ?bool $changed): string
    {
        if ($ssl === null) {
            return $this->t('copy_ssl_none');
        }

        if ((bool) ($ssl['expired'] ?? false)) {
            return $this->t('copy_ssl_expired', ['expires' => substr((string) ($ssl['expires_at'] ?? ''), 0, 10)]);
        }

        if ($changed === true) {
            return $this->t('copy_ssl_domain_changed', ['domain' => $domain, 'source' => (string) ($ssl['domain'] ?? '')]);
        }

        return $this->t('copy_ssl', [
            'type' => $this->certificateType($ssl),
            'names' => implode(', ', (array) ($ssl['names'] ?? [$ssl['domain'] ?? $domain])),
        ]);
    }

    /** @param  array<string, mixed>|null  $ssl */
    private function letsEncryptNote(?array $ssl, string $domain, ?bool $changed): ?string
    {
        $copied = $ssl !== null && ! ($ssl['expired'] ?? false) && $changed !== true;

        if ($copied && ($ssl['type'] ?? null) === CertificateType::LetsEncrypt->value) {
            return $this->t('user_letsencrypt_renew');
        }

        // An uploaded certificate that is copied is the user's to renew, as on the source.
        return $copied ? null : $this->t('user_letsencrypt_new', ['domain' => $domain]);
    }

    /**
     * The source's web server against this one's ({@see MigrationWebServer}).
     *
     * @param  array<string, mixed>  $input
     * @return list<string>
     */
    private function webServerNote(array $input): array
    {
        $source = (string) ($input['web_server'] ?? '');
        $moves = app(MigrationWebServer::class);
        $target = $moves->target() ?? $source;
        $sourceStack = isset($input['stack']) ? (string) $input['stack'] : null;
        $pair = MigrationWebServer::pair($source, $target, $sourceStack, $moves->targetStack());

        if ($pair === MigrationWebServer::BLOCKED) {
            return [$this->t('web_server_blocked', ['source' => MigrationWebServer::label($source), 'target' => MigrationWebServer::label($target)])];
        }

        $sentences = MigrationWebServer::consequences($pair, $source, $target, $input);

        if ($pair === MigrationWebServer::SAME) {
            array_unshift($sentences, $this->t('web_server_same', ['web_server' => MigrationWebServer::label($source)]));
        }

        return $sentences;
    }

    /** @param  array<string, mixed>|null  $login */
    private function sshNote(?array $login): string
    {
        if ($login === null) {
            return $this->t('require_ssh');
        }

        $user = (string) ($login['user'] ?? '');

        if ((bool) ($login['ok'] ?? false)) {
            return $this->t('require_ssh_ok', ['user' => $user]);
        }

        $code = (string) ($login['code'] ?? '');

        // The reason in the reader's language when this panel knows the code; else as the source said it.
        $reason = $code !== '' && Lang::has("errors/migration.step.{$code}")
            ? MigrationFailed::message($code, array_map('strval', (array) ($login['params'] ?? [])) + ['user' => $user, 'name' => $user, 'shell' => ''])
            : (string) ($login['message'] ?? '');

        return $this->t('require_ssh_problem', ['user' => $user, 'reason' => $reason]);
    }

    /** @param  array<string, mixed>  $ssl */
    private function certificateType(array $ssl): string
    {
        $type = CertificateType::tryFrom((string) ($ssl['type'] ?? ''));

        return $type?->label() ?? (string) ($ssl['type'] ?? '');
    }

    private function size(int $bytes): string
    {
        return Number::fileSize($bytes, $bytes >= 1024 ? 1 : 0);
    }

    /** @param  array<string, mixed>  $params */
    private function t(string $key, array $params = []): string
    {
        return (string) __("errors/migration.note.{$key}", $params);
    }
}
