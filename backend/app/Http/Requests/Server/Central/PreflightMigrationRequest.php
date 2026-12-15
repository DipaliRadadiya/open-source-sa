<?php

namespace App\Http\Requests\Server\Central;

use App\Enums\CertificateType;
use App\Models\Application;
use App\Rules\Hostname;
use App\Rules\NotPanelHost;
use App\Rules\SingleLine;
use App\Services\Server\Databases\DatabaseManager;
use App\Services\Server\Migrations\MigrationBackgroundJobs;
use App\Services\Server\Migrations\MigrationPhpSettings;
use App\Services\Server\Migrations\MigrationPreflight;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/**
 * The shape of a site-migration preflight: the source's facts (from the source panel) and the
 * names wanted on this server.
 *
 * Shape and format only. Whether a name is *free here* is the preflight's question
 * ({@see MigrationPreflight}), not a rule: rules stop the request at the first failure and the
 * user would fix one conflict per attempt. A malformed body is still a plain 422 from here.
 */
class PreflightMigrationRequest extends FormRequest
{
    /** The route is `central.only`: only Central's token reaches this. */
    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            // Any word; the supported ones are the preflight's answer (`site_type_unsupported`).
            'site_type' => ['required', 'string', 'max:50', 'regex:/^[a-z0-9_-]+$/'],
            'web_server' => ['required', 'string', Rule::in(array_keys((array) config('server.web_server_drivers', [])))],
            'php_version' => ['required', 'string', 'regex:/^\d+\.\d+$/'],
            // Same limits as creating a site; the name later reaches a systemd unit's Description=.
            'name' => ['required', 'string', 'max:'.Application::MAX_NAME_LENGTH, new SingleLine],
            'domain' => ['required', 'string', 'max:253', new Hostname, new NotPanelHost],
            'aliases' => ['sometimes', 'array', 'max:50'],
            'aliases.*' => ['required', 'string', 'max:253', 'distinct', 'different:domain', new Hostname, new NotPanelHost],

            // `new` asks for a free account; `existing` is the caller choosing one on purpose.
            'system_user' => ['required', 'array'],
            'system_user.mode' => ['required', Rule::in(['new', 'existing'])],
            'system_user.username' => ['required', 'string', 'regex:/^[a-z_][a-z0-9_-]{0,31}$/'],

            // Null for a site without a database. MySQL and MariaDB only in this phase.
            'database' => ['nullable', 'array'],
            'database.engine' => ['required_with:database', 'string', Rule::in(['mysql', 'mariadb'])],
            'database.version' => ['required_with:database', 'string', 'regex:/^\d+(\.\d+){0,2}$/'],
            // The identifier regexes of creating a database: they are the injection guard for DDL.
            'database.name' => [
                'required_with:database', 'string', 'regex:/^[A-Za-z0-9_]{1,63}$/',
                Rule::notIn(app(DatabaseManager::class)->allSystemSchemas()),
            ],
            'database.user' => [
                'required_with:database', 'string', 'regex:/^[A-Za-z0-9_]{1,32}$/',
                Rule::notIn((array) config('server.databases.system_users', [])),
            ],

            'size_bytes' => ['required', 'array'],
            'size_bytes.files' => ['required', 'integer', 'min:0'],
            'size_bytes.database' => ['sometimes', 'integer', 'min:0'],

            // The source's facts, passed on so the preflight can say what will be carried over.
            // Informational here: the target copies them from the source's own facts file, and
            // checks every PHP value against its own rules when it applies them.
            'php_settings' => ['sometimes', 'nullable', 'array', 'max:'.count(MigrationPhpSettings::KEYS)],
            'php_settings.*' => ['nullable', function (string $attribute, mixed $value, Closure $fail): void {
                if (! is_scalar($value) || (is_string($value) && mb_strlen($value) > 4000)) {
                    $fail(__('validation.string', ['attribute' => $attribute]));
                }
            }],
            'ssl' => ['sometimes', 'nullable', 'array'],
            'ssl.type' => ['required_with:ssl', Rule::enum(CertificateType::class)],
            'ssl.domain' => ['sometimes', 'nullable', 'string', 'max:253'],
            'ssl.names' => ['sometimes', 'array', 'max:100'],
            'ssl.names.*' => ['string', 'max:253'],
            'ssl.expires_at' => ['sometimes', 'nullable', 'date'],
            'ssl.expired' => ['sometimes', 'boolean'],
            'ssl.force_https' => ['sometimes', 'boolean'],

            // The source's cron jobs and workers, for the list of what is carried over (the
            // target reads them from the source's facts file when it copies). Only what the list
            // needs is kept; the commands are not.
            'cron_jobs' => ['sometimes', 'nullable', 'array', 'max:'.(MigrationBackgroundJobs::MAX_ITEMS * 5)],
            'cron_jobs.*' => ['array'],
            'cron_jobs.*.name' => ['required', 'string', 'max:255'],
            'cron_jobs.*.active' => ['sometimes', 'boolean'],
            'cron_jobs.*.runs_as_site_user' => ['sometimes', 'boolean'],
            'workers' => ['sometimes', 'nullable', 'array', 'max:'.(MigrationBackgroundJobs::MAX_ITEMS * 5)],
            'workers.*' => ['array'],
            'workers.*.name' => ['required', 'string', 'max:255'],
            'workers.*.enabled' => ['sometimes', 'boolean'],

            // For the `notes` only (what the user is told before starting). `source.domain` is the
            // site's address on the source: whether it keeps it here decides the certificate and
            // how the copy is tested. `ssh_login` is the source facts' answer, passed on.
            'source' => ['sometimes', 'nullable', 'array'],
            'source.domain' => ['sometimes', 'nullable', 'string', 'max:253', new Hostname],
            'ssh_login' => ['sometimes', 'nullable', 'array'],
            'ssh_login.ok' => ['required_with:ssh_login', 'boolean'],
            'ssh_login.user' => ['sometimes', 'nullable', 'string', 'max:32'],
            'ssh_login.code' => ['sometimes', 'nullable', 'string', 'max:60', 'regex:/^[a-z_]+$/'],
            'ssh_login.message' => ['sometimes', 'nullable', 'string', 'max:500'],
            'ssh_login.params' => ['sometimes', 'nullable', 'array', 'max:5'],
            'ssh_login.params.*' => ['nullable', 'string', 'max:255'],

            // Moving between web servers (2026-12-15): the source's stack and what a move would lose
            // there, passed on from its facts; `confirm_web_server_change` is the user's yes to a
            // pair that needs it (required on create for Nginx ↔ Apache/OpenLiteSpeed).
            'stack' => ['sometimes', 'nullable', 'string', 'max:20', 'regex:/^[a-z0-9_-]+$/'],
            'htaccess' => ['sometimes', 'nullable', 'array', 'max:100'],
            'htaccess.*' => ['array'],
            'htaccess.*.path' => ['required', 'string', 'max:500', new SingleLine],
            'htaccess.*.rules' => ['sometimes', 'array', 'max:20'],
            'htaccess.*.rules.*' => ['string', 'max:30', 'regex:/^[a-z_]+$/'],
            'htaccess.*.lines' => ['sometimes', 'integer', 'min:0'],
            'web_config' => ['sometimes', 'nullable', 'array'],
            'web_config.custom' => ['sometimes', 'boolean'],
            'web_config.files' => ['sometimes', 'array', 'max:20'],
            'web_config.files.*' => ['string', 'max:500', new SingleLine],
            'confirm_web_server_change' => ['sometimes', 'boolean'],
        ];
    }

    protected function prepareForValidation(): void
    {
        // Hostnames are case-insensitive and stored lowercase.
        if (is_string($this->input('domain'))) {
            $this->merge(['domain' => strtolower(trim($this->input('domain')))]);
        }

        if (is_array($this->input('aliases'))) {
            $this->merge(['aliases' => array_map(
                fn ($alias) => is_string($alias) ? strtolower(trim($alias)) : $alias,
                $this->input('aliases'),
            )]);
        }
    }
}
