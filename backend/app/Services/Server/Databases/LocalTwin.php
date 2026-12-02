<?php

namespace App\Services\Server\Databases;

use App\Models\DatabaseUser;

/**
 * The local account that keeps a "from one address" MySQL/MariaDB user working on this server.
 *
 * MySQL and MariaDB key an account by name **and** host: `shop@'10.0.0.9'` cannot log in from
 * the server itself, where every site connects as `@localhost`. Turning an existing user into a
 * remote one by renaming its account therefore took away its local access, and the WordPress
 * site using it went down. So a remote user is two accounts with the same name, password and
 * rights: `@'<address>'` (the one the panel row names) and its twin `@localhost`.
 *
 * `%` already covers the server itself, and PostgreSQL / MongoDB do not put the host in the
 * account, so none of those has a twin.
 *
 * A `@localhost` account is only treated as the twin when no other panel row claims it: a
 * server can hold a separate local user with the same name, and that one is never touched.
 */
class LocalTwin
{
    public const HOST = 'localhost';

    public function __construct(private DatabaseManager $manager) {}

    /** Whether a user on this engine with this host needs a local twin. */
    public function needed(string $engine, string $host): bool
    {
        return $this->manager->driver($engine) === 'sql'
            && ! in_array($host, [self::HOST, '%'], true);
    }

    /**
     * Whether `$username@localhost` is a twin this panel row may manage: it exists on the engine
     * and no other panel user is that account.
     */
    public function present(string $engine, string $username, string $database, ?int $exceptUserId = null): bool
    {
        if ($this->claimedElsewhere($engine, $username, $exceptUserId)) {
            return false;
        }

        return $this->manager->engine($engine)->userExists($username, self::HOST, $database);
    }

    /** Whether another panel row is `$username@localhost` on this engine. */
    public function claimedElsewhere(string $engine, string $username, ?int $exceptUserId = null): bool
    {
        return DatabaseUser::query()
            ->where('username', $username)
            ->where('host', self::HOST)
            ->whereHas('database', fn ($query) => $query->where('engine', $engine))
            ->when($exceptUserId !== null, fn ($query) => $query->whereKeyNot($exceptUserId))
            ->exists();
    }
}
