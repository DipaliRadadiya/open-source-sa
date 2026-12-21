<?php

use App\Contracts\DatabaseEngine;
use App\Contracts\ListensRemotely;
use App\Models\Application;
use App\Models\Database;
use App\Models\User;
use App\Services\Server\Databases\DatabaseManager;
use Database\Seeders\PermissionSeeder;

/*
 * What the Databases page needs, in fewer requests: untracked databases of every engine, each
 * engine's remote access state, and the count of databases without an application.
 */

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->actingAs(User::factory()->admin()->create(), 'sanctum');
});

/**
 * Engines by name: `running`, and what `listDatabases()` answers (a list, or an error to throw).
 *
 * @param  array<string, array{running: bool, databases?: array<int, string>|Throwable, remote?: bool}>  $engines
 */
function summaryEngines(array $engines): void
{
    $manager = Mockery::mock(app(DatabaseManager::class))->makePartial();
    $manager->shouldReceive('capabilities')->andReturn(array_map(fn (string $name): array => [
        'engine' => $name, 'driver' => 'sql', 'running' => $engines[$name]['running'], 'version' => null,
        'installed' => true, 'charsets' => [], 'supports_remote_users' => true,
    ], array_keys($engines)));

    foreach ($engines as $name => $state) {
        $remote = $state['remote'] ?? false;
        $engine = $remote ? Mockery::mock(DatabaseEngine::class, ListensRemotely::class) : Mockery::mock(DatabaseEngine::class);
        $databases = $state['databases'] ?? [];
        $state['running'] || $engine->shouldNotReceive('listDatabases', 'available');
        $engine->shouldReceive('available')->andReturn($state['running']);
        $databases instanceof Throwable
            ? $engine->shouldReceive('listDatabases')->andThrow($databases)
            : $engine->shouldReceive('listDatabases')->andReturn($databases);

        if ($remote) {
            $engine->shouldReceive('listensRemotely')->andReturn(true);
            $engine->shouldReceive('remoteListeningOpenedByPanel')->andReturn(true);
        }

        $manager->shouldReceive('engine')->with($name)->andReturn($engine);
    }

    app()->instance(DatabaseManager::class, $manager);
}

describe('untracked databases', function () {
    it('answers for every running engine when none is named', function () {
        summaryEngines([
            'mysql' => ['running' => true, 'databases' => ['shop', 'old_shop']],
            'postgresql' => ['running' => true, 'databases' => []],
            'mongodb' => ['running' => false],
        ]);
        Database::create(['name' => 'shop', 'engine' => 'mysql']);
        // The same name on another engine is another database.
        Database::create(['name' => 'old_shop', 'engine' => 'postgresql']);

        $this->getJson('/api/databases/untracked')->assertOk()
            ->assertExactJson(['untracked' => ['mysql' => ['old_shop'], 'postgresql' => []]]);
    });

    it('still answers for the others when one engine fails', function () {
        summaryEngines([
            'mysql' => ['running' => true, 'databases' => new RuntimeException('no')],
            'postgresql' => ['running' => true, 'databases' => ['crm']],
        ]);

        $this->getJson('/api/databases/untracked')->assertOk()
            ->assertExactJson(['untracked' => ['mysql' => null, 'postgresql' => ['crm']]]);
    });

    it('is an empty object, not a list, when no engine runs', function () {
        summaryEngines(['mysql' => ['running' => false]]);

        expect($this->getJson('/api/databases/untracked')->assertOk()->getContent())->toBe('{"untracked":{}}');
    });

    it('keeps the plain list for one named engine, and refuses an unknown or empty one', function () {
        summaryEngines(['mysql' => ['running' => true, 'databases' => ['old_shop']]]);

        $this->getJson('/api/databases/untracked?engine=mysql')->assertOk()->assertExactJson(['untracked' => ['old_shop']]);
        $this->getJson('/api/databases/untracked?engine=oracle')->assertUnprocessable()->assertJsonValidationErrors('engine');
        $this->getJson('/api/databases/untracked?engine=')->assertUnprocessable()->assertJsonValidationErrors('engine');
    });
});

describe('remote access with the engines', function () {
    it('adds the same state as its own endpoint, only when asked', function () {
        summaryEngines([
            'mysql' => ['running' => true, 'remote' => true],
            'postgresql' => ['running' => false, 'remote' => true],
            'mongodb' => ['running' => true],
        ]);
        $own = $this->getJson('/api/databases/connections/mysql/remote-access')->assertOk()->json('remote_access');

        $engines = collect($this->getJson('/api/databases/engines?include=remote_access')->assertOk()->json('engines'))->keyBy('engine');

        expect($engines['mysql']['remote_access'])->toBe($own)
            ->and($own['listening_remotely'])->toBeTrue()
            // Not running, or no such setting: unknown, never "closed".
            ->and($engines['postgresql'])->toHaveKey('remote_access', null)
            ->and($engines['mongodb'])->toHaveKey('remote_access', null);

        $this->getJson('/api/databases/engines')->assertOk()->assertJsonMissingPath('engines.0.remote_access');
        $this->getJson('/api/databases/engines?include=passwords')->assertUnprocessable()->assertJsonValidationErrors('include');
    });

    it('reads it fresh although the engine list is remembered', function () {
        config(['server.probe_cache_seconds' => 30]);
        $listening = true;
        $engine = Mockery::mock(DatabaseEngine::class, ListensRemotely::class);
        $engine->shouldReceive('available')->andReturn(true);
        $engine->shouldReceive('remoteListeningOpenedByPanel')->andReturn(true);
        $engine->shouldReceive('listensRemotely')->andReturnUsing(function () use (&$listening) {
            return $listening;
        });
        $manager = Mockery::mock(app(DatabaseManager::class))->makePartial();
        $manager->shouldReceive('capabilities')->once()->andReturn([['engine' => 'mysql', 'driver' => 'sql', 'running' => true, 'installed' => true]]);
        $manager->shouldReceive('engine')->andReturn($engine);
        app()->instance(DatabaseManager::class, $manager);

        $this->getJson('/api/databases/engines?include=remote_access')->assertJsonPath('engines.0.remote_access.listening_remotely', true);
        $listening = false;
        $this->getJson('/api/databases/engines?include=remote_access')->assertJsonPath('engines.0.remote_access.listening_remotely', false);
    });
});

it('counts every database without an application, whatever the list is filtered to', function () {
    $application = Application::factory()->create();
    Database::create(['name' => 'linked', 'engine' => 'mysql', 'application_id' => $application->id]);
    Database::create(['name' => 'loose_one', 'engine' => 'mysql']);
    Database::create(['name' => 'loose_two', 'engine' => 'postgresql']);

    $this->getJson('/api/databases')->assertOk()->assertJsonPath('meta.total', 3)->assertJsonPath('meta.unlinked_total', 2);
    $this->getJson('/api/databases?search=linked')->assertOk()->assertJsonPath('meta.total', 1)->assertJsonPath('meta.unlinked_total', 2);
});

it('refuses both to someone who cannot see databases', function () {
    $this->actingAs(User::factory()->create(), 'sanctum');

    $this->getJson('/api/databases/untracked')->assertForbidden();
    $this->getJson('/api/databases/engines?include=remote_access')->assertForbidden();
});
