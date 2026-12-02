<?php

use App\Models\Database;
use App\Models\User;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Process;

/*
 * A MySQL/MariaDB user set to "from one address" keeps its local account.
 *
 * MySQL keys an account by name and host, so renaming `shop@localhost` to `shop@'10.0.0.9'`
 * took away the account every site on the server connects with, and a WordPress site using
 * that user went down. A remote user is now two accounts with the same password: the remote
 * one and its local twin (LocalTwin).
 */
beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->token = User::factory()->admin()->create()->createToken('t')->plainTextToken;
    config(['server.databases.auth_file_dir' => sys_get_temp_dir()]);
});

/**
 * A MySQL server holding these accounts (`name@host`); every statement is recorded.
 *
 * @param  array<int, string>  $accounts
 */
function twinServer(array $accounts): ArrayObject
{
    $sqls = new ArrayObject;

    Process::fake(function ($process) use ($sqls, $accounts) {
        $sql = (string) ($process->input ?? '');

        if (($process->command[0] ?? '') === 'ufw') {
            return Process::result(output: "Status: inactive\n");
        }

        if (preg_match("/FROM mysql\\.user WHERE user = '([^']*)' AND host = '([^']*)'/", $sql, $m)) {
            return Process::result(output: in_array($m[1].'@'.$m[2], $accounts, true) ? 'user_exists' : 'user_free');
        }

        if ($sql !== '') {
            $sqls[] = $sql;
        }

        return Process::result(exitCode: 0);
    });

    return $sqls;
}

function ranSql(ArrayObject $sqls, string $needle): bool
{
    return collect($sqls)->contains(fn (string $sql) => str_contains($sql, $needle));
}

function twinAuth(): array
{
    return ['Authorization' => 'Bearer '.test()->token];
}

it('keeps the local account when a user is opened to one address', function () {
    $sqls = twinServer(['wp_u@localhost']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'localhost', 'host' => 'localhost']);

    test()->withHeaders(twinAuth())->patchJson("/api/databases/{$db->id}/users/{$user->id}", [
        'connection_preference' => 'remote', 'host' => '10.0.0.9',
    ])->assertOk()->assertJsonPath('user.host', '10.0.0.9');

    expect(ranSql($sqls, "CREATE USER 'wp_u'@'10.0.0.9' IDENTIFIED BY 'pw'"))->toBeTrue()
        ->and(ranSql($sqls, 'RENAME USER'))->toBeFalse()
        ->and(ranSql($sqls, 'DROP USER'))->toBeFalse();
});

it('refuses to open a user with no stored password to one address, changing nothing', function () {
    $sqls = twinServer(['v7_u@localhost']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'v7_u', 'password' => null, 'connection_preference' => 'localhost', 'host' => 'localhost']);

    test()->withHeaders(twinAuth())->patchJson("/api/databases/{$db->id}/users/{$user->id}", [
        'connection_preference' => 'remote', 'host' => '10.0.0.9',
    ])->assertStatus(422)->assertJsonPath('errors.password.0', __('errors/database.remote_needs_password'));

    expect(ranSql($sqls, 'USER'))->toBeFalse()
        ->and($user->fresh()->host)->toBe('localhost');
});

it('accepts it when a new password comes with the change, setting it on both accounts', function () {
    $sqls = twinServer(['v7_u@localhost']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'v7_u', 'password' => null, 'connection_preference' => 'localhost', 'host' => 'localhost']);

    test()->withHeaders(twinAuth())->patchJson("/api/databases/{$db->id}/users/{$user->id}", [
        'connection_preference' => 'remote', 'host' => '10.0.0.9', 'password' => 'BrandNewPass55',
    ])->assertOk();

    expect(ranSql($sqls, "CREATE USER 'v7_u'@'10.0.0.9' IDENTIFIED BY 'BrandNewPass55'"))->toBeTrue()
        ->and(ranSql($sqls, "ALTER USER 'v7_u'@'localhost' IDENTIFIED BY 'BrandNewPass55'"))->toBeTrue();
});

it('drops only the remote account when the user goes back to this server only', function () {
    $sqls = twinServer(['wp_u@localhost', 'wp_u@10.0.0.9']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'remote', 'host' => '10.0.0.9']);

    test()->withHeaders(twinAuth())->patchJson("/api/databases/{$db->id}/users/{$user->id}", [
        'connection_preference' => 'localhost',
    ])->assertOk()->assertJsonPath('user.host', 'localhost');

    expect(ranSql($sqls, "DROP USER 'wp_u'@'10.0.0.9'"))->toBeTrue()
        ->and(ranSql($sqls, "DROP USER 'wp_u'@'localhost'"))->toBeFalse()
        ->and(ranSql($sqls, 'RENAME USER'))->toBeFalse();
});

it('moves the remote account and keeps the local one when the address changes', function () {
    $sqls = twinServer(['wp_u@localhost', 'wp_u@10.0.0.9']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'remote', 'host' => '10.0.0.9']);

    test()->withHeaders(twinAuth())->patchJson("/api/databases/{$db->id}/users/{$user->id}", [
        'connection_preference' => 'remote', 'host' => '10.0.0.10',
    ])->assertOk();

    expect(ranSql($sqls, "RENAME USER 'wp_u'@'10.0.0.9' TO 'wp_u'@'10.0.0.10'"))->toBeTrue()
        ->and(ranSql($sqls, "'wp_u'@'localhost'"))->toBeFalse();
});

it('drops the local twin when the user is opened to any address, which covers this server', function () {
    $sqls = twinServer(['wp_u@localhost', 'wp_u@10.0.0.9']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'remote', 'host' => '10.0.0.9']);

    test()->withHeaders(twinAuth())->patchJson("/api/databases/{$db->id}/users/{$user->id}", [
        'connection_preference' => 'anywhere',
    ])->assertOk()->assertJsonPath('user.host', '%');

    expect(ranSql($sqls, "RENAME USER 'wp_u'@'10.0.0.9' TO 'wp_u'@'%'"))->toBeTrue()
        ->and(ranSql($sqls, "DROP USER 'wp_u'@'localhost'"))->toBeTrue();
});

it('renames both accounts together', function () {
    $sqls = twinServer(['wp_u@localhost', 'wp_u@10.0.0.9']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'remote', 'host' => '10.0.0.9']);

    test()->withHeaders(twinAuth())->patchJson("/api/databases/{$db->id}/users/{$user->id}", ['username' => 'shop_u'])->assertOk();

    expect(ranSql($sqls, "RENAME USER 'wp_u'@'10.0.0.9' TO 'shop_u'@'10.0.0.9'"))->toBeTrue()
        ->and(ranSql($sqls, "RENAME USER 'wp_u'@'localhost' TO 'shop_u'@'localhost'"))->toBeTrue();
});

it('creates a new remote user with a local twin', function () {
    $sqls = twinServer([]);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);

    test()->withHeaders(twinAuth())->postJson("/api/databases/{$db->id}/users", [
        'username' => 'api_u', 'password' => 'AnotherPass88', 'connection_preference' => 'remote', 'host' => '10.0.0.9',
    ])->assertCreated();

    expect(ranSql($sqls, "CREATE USER 'api_u'@'10.0.0.9'"))->toBeTrue()
        ->and(ranSql($sqls, "CREATE USER 'api_u'@'localhost'"))->toBeTrue();
});

it('refuses a new remote user whose local name is taken', function () {
    $sqls = twinServer(['api_u@localhost']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);

    test()->withHeaders(twinAuth())->postJson("/api/databases/{$db->id}/users", [
        'username' => 'api_u', 'password' => 'AnotherPass88', 'connection_preference' => 'remote', 'host' => '10.0.0.9',
    ])->assertStatus(422)->assertJsonValidationErrors('username');

    expect(ranSql($sqls, 'CREATE USER'))->toBeFalse();
});

it('changes the password on both accounts', function () {
    $sqls = twinServer(['wp_u@localhost', 'wp_u@10.0.0.9']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'remote', 'host' => '10.0.0.9']);

    test()->withHeaders(twinAuth())->putJson("/api/databases/{$db->id}/users/{$user->id}/password", ['password' => 'BrandNewPass77'])->assertOk();

    expect(ranSql($sqls, "ALTER USER 'wp_u'@'10.0.0.9'"))->toBeTrue()
        ->and(ranSql($sqls, "ALTER USER 'wp_u'@'localhost'"))->toBeTrue();
});

it('deletes the local twin with the user', function () {
    $sqls = twinServer(['wp_u@localhost', 'wp_u@10.0.0.9']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'remote', 'host' => '10.0.0.9']);

    test()->withHeaders(twinAuth())->deleteJson("/api/databases/{$db->id}/users/{$user->id}")->assertSuccessful();

    expect(ranSql($sqls, "DROP USER 'wp_u'@'10.0.0.9'"))->toBeTrue()
        ->and(ranSql($sqls, "DROP USER 'wp_u'@'localhost'"))->toBeTrue();
});

it('never touches a local account another panel user is', function () {
    $sqls = twinServer(['wp_u@localhost', 'wp_u@10.0.0.9']);
    $other = Database::create(['name' => 'blog', 'engine' => 'mysql']);
    $other->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'localhost', 'host' => 'localhost']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $user = $db->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'remote', 'host' => '10.0.0.9']);

    test()->withHeaders(twinAuth())->deleteJson("/api/databases/{$db->id}/users/{$user->id}")->assertSuccessful();

    expect(ranSql($sqls, "DROP USER 'wp_u'@'10.0.0.9'"))->toBeTrue()
        ->and(ranSql($sqls, "DROP USER 'wp_u'@'localhost'"))->toBeFalse();
});

it('drops the local twin when the database is deleted', function () {
    $sqls = twinServer(['wp_u@localhost', 'wp_u@10.0.0.9']);
    $db = Database::create(['name' => 'wp', 'engine' => 'mysql']);
    $db->users()->create(['username' => 'wp_u', 'password' => 'pw', 'connection_preference' => 'remote', 'host' => '10.0.0.9']);

    test()->withHeaders(twinAuth())->deleteJson("/api/databases/{$db->id}")->assertNoContent();

    expect(ranSql($sqls, "DROP USER 'wp_u'@'10.0.0.9'"))->toBeTrue()
        ->and(ranSql($sqls, "DROP USER 'wp_u'@'localhost'"))->toBeTrue();
});

it('gives PostgreSQL no twin: a role is not tied to a host', function () {
    $sqls = twinServer([]);
    $db = Database::create(['name' => 'wp', 'engine' => 'postgresql']);
    $user = $db->users()->create(['username' => 'pg_u', 'password' => 'pw', 'connection_preference' => 'remote', 'host' => '10.0.0.9']);

    test()->withHeaders(twinAuth())->putJson("/api/databases/{$db->id}/users/{$user->id}/password", ['password' => 'BrandNewPass77'])->assertOk();

    expect(ranSql($sqls, 'localhost'))->toBeFalse();
});
