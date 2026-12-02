<?php

namespace App\Actions\Server\Database;

use App\Models\DatabaseUser;
use App\Services\ActivityLogger;
use App\Services\Server\Databases\DatabaseManager;
use App\Services\Server\Databases\LocalTwin;

class ChangeDatabaseUserPassword
{
    public function __construct(
        private DatabaseManager $manager,
        private ActivityLogger $activityLogger,
        private LocalTwin $twin,
    ) {}

    /**
     * Ordered + isolated: (1) engine ALTER USER must succeed; (2) update the
     * stored credential. The optional app `.env` resync is P3 (with the
     * Application feature) and is best-effort — it never breaks this op.
     */
    public function execute(DatabaseUser $user, string $password): DatabaseUser
    {
        $database = $user->database;
        $engine = $this->manager->engine($database->engine);

        $engine->setPassword($user->username, $user->host, $password, $database->name);

        // The local twin of a "from one address" user is the account this server's sites use.
        if ($this->twin->needed($database->engine, $user->host)
            && $this->twin->present($database->engine, $user->username, $database->name, $user->id)) {
            $engine->setPassword($user->username, LocalTwin::HOST, $password, $database->name);
        }

        $user->update(['password' => $password]);

        $this->activityLogger->log('database.password_reset', $user, [
            'username' => $user->username,
            'database' => $database->name,
        ]);

        return $user;
    }
}
