<?php

namespace App\Services\Server\Migrations;

use App\Contracts\MigrationCheck;
use App\Exceptions\Server\MigrationPreflightFailed;
use App\Services\Server\Migrations\Checks\BackgroundJobsCheck;
use App\Services\Server\Migrations\Checks\CertificateCheck;
use App\Services\Server\Migrations\Checks\DatabaseCheck;
use App\Services\Server\Migrations\Checks\DiskCheck;
use App\Services\Server\Migrations\Checks\DomainCheck;
use App\Services\Server\Migrations\Checks\LockCheck;
use App\Services\Server\Migrations\Checks\NameCheck;
use App\Services\Server\Migrations\Checks\PhpSettingsCheck;
use App\Services\Server\Migrations\Checks\RuntimeCheck;
use App\Services\Server\Migrations\Checks\SystemUserCheck;
use App\Services\Server\Migrations\Checks\WebServerCheck;
use Throwable;

/**
 * "Can this site be moved to this server, under these names?" — asked of the TARGET panel by
 * Central before anything is created anywhere.
 *
 * v7 asked Central's own database, one question at a time: a folder, vhost, MySQL database or
 * user made outside the panel was not seen and got overwritten, a duplicate domain came back as a
 * 500, and a system user of the same name was silently reused. Here every check asks this machine
 * as well as the panel's tables, and they all run every time, so the user fixes every problem in
 * one go rather than one per attempt.
 *
 * The answer is a list of checks when clean, else {@see MigrationPreflightFailed} with every
 * problem (422), or a 409 when a copy for the same name or domain is already running. Nothing is
 * stored; the same checks run again when the migration starts, because the server can change in
 * between.
 */
class MigrationPreflight
{
    /** @var list<class-string<MigrationCheck>> */
    private const CHECKS = [
        NameCheck::class,
        DomainCheck::class,
        SystemUserCheck::class,
        DatabaseCheck::class,
        RuntimeCheck::class,
        WebServerCheck::class,
        DiskCheck::class,
        // Never a blocker: what will be carried over, for the list the user reads.
        PhpSettingsCheck::class,
        CertificateCheck::class,
        BackgroundJobsCheck::class,
    ];

    public function __construct(private LockCheck $lock) {}

    /**
     * @param  array<string, mixed>  $input  the validated request
     * @param  bool  $starting  creating the migration: a change of web server that needs the user's
     *                          confirmation is a problem unless the body confirms it
     * @return list<CheckResult>
     *
     * @throws MigrationPreflightFailed
     */
    public function run(array $input, bool $starting = false): array
    {
        // First and alone: while another copy is creating this name or domain, the other answers
        // would describe a server that is about to change under them.
        if ($this->lock->busy($input)) {
            throw MigrationPreflightFailed::busy((string) $input['name']);
        }

        $results = [new CheckResult($this->lock->key())];

        foreach (self::CHECKS as $class) {
            /** @var MigrationCheck $check */
            $check = app($class);

            try {
                $results[] = $check->run($input);
            } catch (Throwable $e) {
                // One check breaking must not hide what the others found, nor read as "free".
                report($e);

                $results[] = new CheckResult($check->key(), [
                    Problem::checkFailed($check->field(), $check->key(), 'no_answer'),
                ]);
            }
        }

        $problems = array_merge(...array_map(fn (CheckResult $result) => $result->problems, $results));

        $unconfirmed = collect($results)->first(fn (CheckResult $result) => $result->needsConfirmation);

        if ($starting && $unconfirmed !== null && ! filter_var($input['confirm_web_server_change'] ?? false, FILTER_VALIDATE_BOOLEAN)) {
            $problems[] = new Problem('confirm_web_server_change', 'web_server_change_needs_confirmation', __('errors/migration.web_server_change_needs_confirmation', [
                'source' => MigrationWebServer::label((string) $input['web_server']),
                'target' => MigrationWebServer::label((string) app(MigrationWebServer::class)->target()),
            ]));
        }

        if ($problems !== []) {
            throw new MigrationPreflightFailed($problems, notes: app(MigrationNotes::class)->for($input));
        }

        return $results;
    }
}
