<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Exceptions\Server\Database\DatabaseOperationException;
use App\Models\Database;
use App\Models\DatabaseUser;
use App\Services\Server\Applications\EngineVersionSupport;
use App\Services\Server\Databases\DatabaseManager;
use App\Services\Server\Databases\SqlEngine;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\Problem;

/**
 * The site's database on this server: engine present, not older than the source's, and a
 * database name and user that nobody holds — in the panel's tables AND in the engine itself.
 *
 * v7 asked only Central's records for the name and never checked the user (the check was
 * commented out), so a database made by hand was imported over and an existing account was
 * reused or failed half-way. The password is never checked or carried: the target always makes a
 * new one.
 */
class DatabaseCheck implements MigrationCheck
{
    /** The panel's limits (StoreDatabaseRequest): 63 for a database name, 32 for an account. */
    private const MAX_NAME = 63;

    private const MAX_USER = 32;

    private const SUGGESTION_ATTEMPTS = 20;

    public function __construct(
        private DatabaseManager $databases,
        private EngineVersionSupport $versions,
    ) {}

    public function key(): string
    {
        return 'database';
    }

    public function field(): string
    {
        return 'database.engine';
    }

    public function run(array $input): CheckResult
    {
        $database = $input['database'] ?? null;

        if (! is_array($database)) {
            return new CheckResult($this->key(), skipped: true);
        }

        $sourceEngine = (string) $database['engine'];
        $engine = $this->targetEngine($sourceEngine);

        // dpkg alone: probing MySQL on a MariaDB server logs an access-denied warning each time.
        if ($engine === null) {
            return new CheckResult($this->key(), [
                new Problem('database.engine', 'db_engine_missing', __('errors/migration.db_engine_missing', [
                    'engine' => (string) config("server.databases.engines.{$sourceEngine}.label", $sourceEngine),
                ])),
            ]);
        }

        $label = (string) config("server.databases.engines.{$engine}.label", $engine);
        $target = $this->versions->version($engine);

        // Installed but not answering: nothing below can be asked, and none of it may read as free.
        if ($target === null) {
            return new CheckResult($this->key(), [
                Problem::checkFailed('database.engine', 'database', 'engine_down', ['engine' => $label]),
            ]);
        }

        $problems = [];

        // Versions compare within one flavour only: MySQL 8.0 and MariaDB 10.11 are not "older" or
        // "newer" than each other. Between the two the dump is adapted on import (DumpRewriter).
        if ($engine === $sourceEngine && $this->older($target, (string) $database['version'])) {
            $problems[] = new Problem('database.version', 'db_version_older', __('errors/migration.db_version_older', [
                'engine' => $label,
                'target' => $target,
                'source' => (string) $database['version'],
            ]));
        }

        $sql = $this->databases->engine($engine);

        foreach ([
            ['database.name', (string) $database['name'], fn (string $name) => $this->nameProblem($sql, $engine, $label, $name), self::MAX_NAME],
            ['database.user', (string) $database['user'], fn (string $user) => $this->userProblem($sql, $engine, $label, $user), self::MAX_USER],
        ] as [$field, $value, $ask, $max]) {
            $problem = $ask($value);

            if ($problem === null) {
                continue;
            }

            if ($problem->code !== 'check_failed') {
                $problem = new Problem($problem->field, $problem->code, $problem->message, $this->suggest($value, $max, $ask));
            }

            $problems[] = $problem;
        }

        return new CheckResult($this->key(), $problems, $engine === $sourceEngine ? null : __('errors/migration.db_flavour_detail', [
            'source' => (string) config("server.databases.engines.{$sourceEngine}.label", $sourceEngine).' '.$database['version'],
            'target' => $label.' '.$target,
        ]));
    }

    /**
     * The engine this server would hold the copy in: the source's own, or else the other MySQL
     * flavour (a server has one of the two: both listen on 3306). Null when neither is installed.
     */
    public function targetEngine(string $source): ?string
    {
        if ($this->databases->serverInstalled($source)) {
            return $source;
        }

        $other = ['mysql' => 'mariadb', 'mariadb' => 'mysql'][$source] ?? null;

        return $other !== null && $this->databases->serverInstalled($other) ? $other : null;
    }

    /**
     * Older as major.minor: a dump moves between patch releases, and MariaDB 10.11 into 10.6 is
     * the downgrade that breaks (system tables, collations it has never heard of).
     */
    private function older(string $target, string $source): bool
    {
        $minor = fn (string $version) => implode('.', array_slice(explode('.', $version), 0, 2));

        return version_compare($minor($target), $minor($source), '<');
    }

    private function nameProblem(SqlEngine $sql, string $engine, string $label, string $name): ?Problem
    {
        if (Database::query()->where('engine', $engine)->where('name', $name)->exists()) {
            return new Problem('database.name', 'db_taken', __('errors/migration.db_taken', ['db' => $name]));
        }

        try {
            $exists = $sql->databaseExists($name);
        } catch (DatabaseOperationException) {
            return Problem::checkFailed('database.name', 'database', 'no_answer');
        }

        return $exists
            ? new Problem('database.name', 'db_taken_on_engine', __('errors/migration.db_taken_on_engine', ['db' => $name, 'engine' => $label]))
            : null;
    }

    private function userProblem(SqlEngine $sql, string $engine, string $label, string $user): ?Problem
    {
        $tracked = DatabaseUser::query()
            ->where('username', $user)
            ->whereHas('database', fn ($query) => $query->where('engine', $engine))
            ->exists();

        if ($tracked) {
            return new Problem('database.user', 'db_user_taken', __('errors/migration.db_user_taken', ['user' => $user]));
        }

        try {
            $exists = $sql->userNameExists($user);
        } catch (DatabaseOperationException) {
            return Problem::checkFailed('database.user', 'database', 'no_answer');
        }

        return $exists
            ? new Problem('database.user', 'db_user_taken_on_engine', __('errors/migration.db_user_taken_on_engine', ['user' => $user, 'engine' => $label]))
            : null;
    }

    /**
     * `<value>_2`, `<value>_3`… within the engine's length limit, each asked the same two
     * questions; null when none answered free.
     *
     * @param  callable(string): ?Problem  $ask
     */
    private function suggest(string $value, int $max, callable $ask): ?string
    {
        for ($suffix = 2; $suffix < self::SUGGESTION_ATTEMPTS + 2; $suffix++) {
            $tail = "_{$suffix}";
            $candidate = substr($value, 0, $max - strlen($tail)).$tail;
            $problem = $ask($candidate);

            if ($problem === null) {
                return $candidate;
            }

            if ($problem->code === 'check_failed') {
                return null;
            }
        }

        return null;
    }
}
