<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Http\Requests\Server\SystemUser\StoreSystemUserRequest;
use App\Models\SystemUser;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\Problem;
use App\Services\Server\SystemUsers\ServerAccountNames;

/**
 * The Linux account that will own the moved site.
 *
 * v7 silently reused a target account with the source's username, so the site's files went to
 * someone else's account — one that may own other sites. Here a *new* user must be free in the
 * panel's table and on the box (user or group: `useradd` refuses both), and an *existing* one is
 * only ever used because the caller said `mode: existing` on purpose.
 */
class SystemUserCheck implements MigrationCheck
{
    /** useradd's limit on most distributions. */
    private const MAX_LENGTH = 32;

    private const SUGGESTION_ATTEMPTS = 10;

    private const FIELD = 'system_user.username';

    public function __construct(private ServerAccountNames $accounts) {}

    public function key(): string
    {
        return 'system_user';
    }

    public function field(): string
    {
        return self::FIELD;
    }

    public function run(array $input): CheckResult
    {
        $username = (string) $input['system_user']['username'];

        if ($input['system_user']['mode'] === 'existing') {
            // The panel's own record is what the move will attach the site to.
            return SystemUser::query()->where('username', $username)->exists()
                ? new CheckResult($this->key())
                : new CheckResult($this->key(), [
                    new Problem(self::FIELD, 'system_user_missing', __('errors/migration.system_user_missing', ['user' => $username])),
                ]);
        }

        $problem = $this->problem($username);

        if ($problem === null) {
            return new CheckResult($this->key());
        }

        if ($problem->code !== 'check_failed') {
            $problem = new Problem($problem->field, $problem->code, $problem->message, $this->suggest($username));
        }

        return new CheckResult($this->key(), [$problem]);
    }

    private function problem(string $username): ?Problem
    {
        if (in_array($username, StoreSystemUserRequest::RESERVED, true)) {
            return new Problem(self::FIELD, 'system_user_reserved', __('errors/migration.system_user_reserved', ['user' => $username]));
        }

        if (SystemUser::query()->where('username', $username)->exists()) {
            return $this->taken($username);
        }

        return match ($this->accounts->taken($username)) {
            true => $this->taken($username),
            false => null,
            // sudo refused, getent missing: unknown is not free.
            null => Problem::checkFailed(self::FIELD, 'system_user', 'no_answer'),
        };
    }

    private function taken(string $username): Problem
    {
        return new Problem(self::FIELD, 'system_user_taken', __('errors/migration.system_user_taken', ['user' => $username]));
    }

    /**
     * `<name>-2`, `<name>-3`… trimmed to useradd's limit, each asked of the table and the box; null
     * when none answered free.
     */
    private function suggest(string $username): ?string
    {
        for ($suffix = 2; $suffix < self::SUGGESTION_ATTEMPTS + 2; $suffix++) {
            $tail = "-{$suffix}";
            $candidate = rtrim(substr($username, 0, self::MAX_LENGTH - strlen($tail)), '-').$tail;
            $problem = $this->problem($candidate);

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
