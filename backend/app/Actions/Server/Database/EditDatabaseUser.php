<?php

namespace App\Actions\Server\Database;

use App\Models\DatabaseUser;
use App\Services\ActivityLogger;
use App\Services\Server\Databases\DatabaseFirewall;
use App\Services\Server\Databases\DatabaseManager;
use App\Services\Server\Databases\LocalTwin;
use App\Services\Server\Databases\RemoteAccessPreparer;
use Illuminate\Validation\ValidationException;

/**
 * Edit an existing DB user's credentials: username, connection_preference/host
 * (remote toggle), and/or password — in one call. SQL uses RENAME USER
 * (grants preserved); Mongo (no rename) drops + recreates with the password.
 */
class EditDatabaseUser
{
    public function __construct(
        private DatabaseManager $manager,
        private DatabaseFirewall $firewall,
        private RemoteAccessPreparer $remoteAccess,
        private ActivityLogger $activityLogger,
        private LocalTwin $twin,
    ) {}

    /**
     * @param  array{username?: string, connection_preference?: string, host?: ?string, password?: ?string, restart_cluster?: bool}  $data
     */
    public function execute(DatabaseUser $user, array $data): DatabaseUser
    {
        // The panel's own account (and the engines' built-in
        // ones). Removing or renaming it breaks every database operation
        // with no way back through the panel — the screen only hid it.
        if ($this->manager->isSystemUser($user->username)) {
            throw ValidationException::withMessages([
                'username' => [__('errors/database.panel_user_protected', ['username' => $user->username])],
            ]);
        }

        $database = $user->database;
        $engine = $this->manager->engine($database->engine);

        $newUsername = $data['username'] ?? $user->username;
        $newPreference = $data['connection_preference'] ?? $user->connection_preference;
        $newHost = $this->resolveHost($newPreference, $data['host'] ?? null, $user);
        $newPassword = ($data['password'] ?? null) ?: $user->password;

        $renamed = $newUsername !== $user->username || $newHost !== $user->host;
        $passwordChanged = ! empty($data['password']);

        // Renaming onto a name the server already has failed inside
        // the engine as a 500. Asked first, as adding a user already does —
        // and only for a new name: a role's host is not part of it on
        // PostgreSQL, so a host-only change would find the user itself.
        if ($newUsername !== $user->username && $engine->userExists($newUsername, $newHost, $database->name)) {
            throw ValidationException::withMessages([
                'username' => [__('errors/database.user_exists', ['username' => $newUsername])],
            ]);
        }

        $this->ensureTwinPossible($user, $newUsername, $newHost, $newPassword);

        // Before anything is changed, for the same reason the firewall sync is:
        // a refusal must not leave the panel describing an account the engine
        // has already been told about. On PostgreSQL this is where a cluster
        // restart is asked for and consented to.
        $this->remoteAccess->prepare($database, $newPreference, (bool) ($data['restart_cluster'] ?? false));

        // Firewall setup can fail; perform it before mutating credentials so
        // the panel cannot be left describing an account the engine changed.
        $this->firewall->sync($database->engine, $newPreference, $newHost);

        if ($this->manager->driver($database->engine) === 'sql') {
            $this->applySql($user, $newUsername, $newHost, (string) $newPassword, $passwordChanged);
        } elseif ($renamed) {
            // Mongo recreates with $newPassword; PostgreSQL renames the role.
            $engine->renameUser($user->username, $user->host, $newUsername, $newHost, $newPassword, $database->name);
            if ($passwordChanged && $this->manager->renameKeepsPassword($database->engine)) {
                $engine->setPassword($newUsername, $newHost, $newPassword, $database->name);
            }
        } elseif ($passwordChanged) {
            $engine->setPassword($newUsername, $newHost, $newPassword, $database->name);
        }

        $oldPreference = $user->connection_preference;
        $oldHost = $user->host;

        $user->update([
            'username' => $newUsername,
            'host' => $newHost,
            'connection_preference' => $newPreference,
            'password' => $newPassword,
        ]);

        if ($oldPreference !== $newPreference || $oldHost !== $newHost) {
            $this->firewall->release($database->engine, $oldPreference, $oldHost);
        }

        $this->activityLogger->log('database.user_updated', $user, [
            'username' => $newUsername,
            'database' => $database->name,
        ]);

        return $user;
    }

    /**
     * Refused before anything changes. A user that can log in on this server keeps that login
     * when it is opened to one address, which takes a second account (LocalTwin), and an
     * account cannot be made without its password: the engine holds only a hash, and a user
     * adopted from the server has none stored.
     */
    private function ensureTwinPossible(DatabaseUser $user, string $newUsername, string $newHost, ?string $newPassword): void
    {
        $engineName = $user->database->engine;

        if (! $this->twin->needed($engineName, $newHost) || $this->twin->needed($engineName, $user->host)) {
            return;
        }

        if ($newPassword === null || $newPassword === '') {
            throw ValidationException::withMessages([
                'password' => [__('errors/database.remote_needs_password')],
            ]);
        }

        $engine = $this->manager->engine($engineName);
        $database = $user->database->name;

        // The new remote account, and (from `%`, which had no local account) the new local one.
        $taken = $engine->userExists($newUsername, $newHost, $database)
            || ($user->host === '%' && $engine->userExists($newUsername, LocalTwin::HOST, $database))
            || ($newUsername !== $user->username && $this->twin->claimedElsewhere($engineName, $newUsername, $user->id));

        if ($taken) {
            throw ValidationException::withMessages([
                'username' => [__('errors/database.user_exists', ['username' => $newUsername])],
            ]);
        }
    }

    /**
     * MySQL / MariaDB: the account the row names, plus its local twin when the row names one
     * address (LocalTwin explains why).
     */
    private function applySql(DatabaseUser $user, string $newUsername, string $newHost, string $newPassword, bool $passwordChanged): void
    {
        $engineName = $user->database->engine;
        $database = $user->database->name;
        $engine = $this->manager->engine($engineName);
        $oldUsername = $user->username;
        $oldHost = $user->host;
        $local = LocalTwin::HOST;
        $nameChanged = $newUsername !== $oldUsername;

        $twinBefore = $this->twin->needed($engineName, $oldHost)
            && $this->twin->present($engineName, $oldUsername, $database, $user->id);
        $twinAfter = $this->twin->needed($engineName, $newHost);

        if ($oldHost === $local && $twinAfter) {
            // The account the server's own sites use stays; the remote one is added beside it.
            if ($nameChanged) {
                $engine->renameUser($oldUsername, $local, $newUsername, $local, $newPassword, $database);
            }
            $engine->createUser($newUsername, $newHost, $newPassword, $database);
        } elseif ($twinBefore && $newHost === $local) {
            // Back to this server only: the twin already is that account.
            $engine->dropUser($oldUsername, $oldHost, $database);
            if ($nameChanged) {
                $engine->renameUser($oldUsername, $local, $newUsername, $local, $newPassword, $database);
            }
        } elseif ($twinBefore) {
            if ($nameChanged || $newHost !== $oldHost) {
                $engine->renameUser($oldUsername, $oldHost, $newUsername, $newHost, $newPassword, $database);
            }
            if (! $twinAfter) {
                // To `%`, which covers this server too.
                $engine->dropUser($oldUsername, $local, $database);
            } elseif ($nameChanged) {
                $engine->renameUser($oldUsername, $local, $newUsername, $local, $newPassword, $database);
            }
        } else {
            if ($nameChanged || $newHost !== $oldHost) {
                $engine->renameUser($oldUsername, $oldHost, $newUsername, $newHost, $newPassword, $database);
            }
            // `%` let it log in here; one address alone would not.
            if ($twinAfter && $oldHost === '%') {
                $engine->createUser($newUsername, $local, $newPassword, $database);
            }
        }

        if ($passwordChanged) {
            $engine->setPassword($newUsername, $newHost, $newPassword, $database);
            if ($twinAfter && $this->twin->present($engineName, $newUsername, $database, $user->id)) {
                $engine->setPassword($newUsername, $local, $newPassword, $database);
            }
        }
    }

    private function resolveHost(string $preference, ?string $host, DatabaseUser $user): string
    {
        return match ($preference) {
            'anywhere' => '%',
            'remote' => (string) ($host ?? ($user->connection_preference === 'remote' ? $user->host : $host)),
            default => 'localhost',
        };
    }
}
