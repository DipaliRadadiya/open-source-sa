<?php

use App\Models\ActivityLog;
use App\Models\DockerDatabase;
use App\Models\Role;
use App\Models\ServerCapability;
use App\Models\User;
use App\Services\Server\Applications\PortAllocator;
use App\Services\Server\Docker\DatabaseContainerManager;
use App\Services\Server\HostCpus;
use Database\Seeders\PermissionSeeder;
use Illuminate\Contracts\Process\ProcessResult;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Process;
use Symfony\Component\Yaml\Yaml;

/**
 * Databases running as containers, for the container sites to connect to.
 *
 * A Docker box manages no engine, so an app that wants a database brings one. That breaks down
 * when two sites want the same database or an app needs Redis too: the same service pasted into
 * every compose file, with no idea which volume belongs to whom.
 *
 * These are NOT applications. Every site has a required `domain`, a vhost and
 * `proxy_pass http://127.0.0.1:<port>`; a database speaks its own wire protocol, so as a site
 * it would hold a domain, be issued a certificate no browser can use, and answer 502 for ever.
 *
 * Mostly about the compose file, and three properties "the container came up" cannot show: the
 * publish is loopback-only, the password is generated per database, and the volume is the
 * panel's.
 */
beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();

    ServerCapability::query()->delete();
    ServerCapability::create([
        'stack' => 'docker', 'web_server' => 'nginx',
        'capabilities' => ['php' => true, 'node' => false, 'serving_profiles' => ['docker']],
        'source' => 'installer', 'verified_at' => now(),
    ]);

    // Faked per command. `compose ps --status running` decides the `running` flag on every
    // response, so a blanket empty answer would make every database read as stopped.
    Process::fake(function ($process) {
        $args = $process->command;

        while (in_array($args[0] ?? '', ['sudo', '-n', 'env'], true) || str_contains($args[0] ?? '', '=')) {
            array_shift($args);
        }

        if (($args[0] ?? '') === 'docker' && in_array('ps', $args, true)) {
            return Process::result(output: "abc123\n");
        }

        // The readiness wait asks Docker for the engine's health. Answered explicitly: a blank answer
        // means "nothing to wait for", so a test relying on it would pass for the wrong reason.
        if (($args[0] ?? '') === 'docker' && ($args[1] ?? '') === 'inspect') {
            return Process::result(output: "healthy\n");
        }

        return Process::result(exitCode: 0);
    });
});

function dbHeaders(): array
{
    return ['Authorization' => 'Bearer '.test()->admin->createToken('t')->plainTextToken];
}

function createDb(array $overrides = []): array
{
    $response = test()->withHeaders(dbHeaders())->postJson('/api/docker/databases', array_merge([
        'name' => 'shopdb',
        'engine' => 'postgres',
        'version' => '17',
    ], $overrides));

    return [$response, $response->json('database.id')];
}

/*
 * The catalog, which the form is built from.
 */

it('offers every engine the panel can actually render', function () {
    $response = $this->withHeaders(dbHeaders())->getJson('/api/docker/databases')->assertOk();

    $engines = collect($response->json('engines'))->keyBy('name');

    expect($engines->keys()->all())
        ->toEqualCanonicalizing(['postgres', 'mysql', 'mariadb', 'mongodb', 'redis', 'valkey'])
        ->and($engines['postgres']['port'])->toBe(5432)
        ->and($engines['redis']['port'])->toBe(6379)
        ->and($engines['mongodb']['port'])->toBe(27017);

    // Every version is a STRING. PHP keys `'18'` as an int and `'8.4'` as a string, so without a
    // cast the same field is a number for one engine and a string for another, and a client
    // echoing the number back fails a `string` rule.
    foreach ($engines as $engine) {
        foreach ($engine['versions'] as $version) {
            expect($version)->toBeString();
        }
    }

    // Every advertised version resolves to an image, or the form offers a choice that fails
    // minutes later at `docker pull`.
    foreach ($engines as $engine) {
        // Read out of the ARRAY, not through a dotted config path: a version like
        // `8.4` contains a dot, which `config()` would read as two more segments
        // and answer null for a value that is there.
        $versions = (array) config("server.docker_databases.engines.{$engine['name']}.versions");

        foreach ($engine['versions'] as $version) {
            expect($versions[$version] ?? null)->toBeString()->not->toBe('');
        }
    }
});

it('refuses a version that belongs to a different engine', function () {
    // `postgres` with MySQL's `8.4` resolves to no image. Caught on the field
    // rather than at provisioning, because the valid set depends on another field
    // and no single-field rule can see that.
    [$response] = createDb(['engine' => 'postgres', 'version' => '8.4']);

    $response->assertStatus(422)->assertJsonValidationErrors('version');

    // The message names the version that was asked for (it once read "no version :version").
    expect($response->json('errors.version.0'))
        ->toBe(__('errors/docker.database_version_unknown', ['version' => '8.4', 'engine' => 'postgres']))
        ->toContain('8.4')
        ->not->toContain(':version')
        ->and(DockerDatabase::count())->toBe(0);
});

/*
 * The compose file.
 */

it('publishes to loopback only, never to every address', function (string $engine, string $version, int $enginePort) {
    // The single most important line in the file. Docker writes its own rules into
    // the DOCKER chain ahead of the ones ufw manages, so `- "5432:5432"` — the form
    // every tutorial uses — puts a database on the public internet while the
    // panel's Firewall page says the port is closed.
    [$response, $id] = createDb(['name' => 'db'.$engine, 'engine' => $engine, 'version' => $version]);
    $response->assertCreated();

    $database = DockerDatabase::find($id);
    $compose = app(DatabaseContainerManager::class)->contents($database);
    $parsed = Yaml::parse($compose);

    expect($parsed['services']['db']['ports'])->toBe(["127.0.0.1:{$database->port}:{$enginePort}"])
        ->and($compose)->not->toContain('"0.0.0.0:')
        // And a bare `port:port`, which binds every address.
        ->and($compose)->not->toContain("- \"{$database->port}:{$enginePort}\"");
})->with([
    ['postgres', '17', 5432],
    ['mysql', '8.4', 3306],
    ['mariadb', '11.4', 3306],
    ['mongodb', '8', 27017],
    ['redis', '8', 6379],
    ['valkey', '8', 6379],
]);

it('gives every engine a memory ceiling and bounded logs', function (string $engine, string $version) {
    // An engine sizes its buffers from what it can see, and Docker's json-file
    // driver has no max size: a database logging every slow query fills the disk,
    // and the first symptom is every site on the box failing to write.
    [, $id] = createDb(['name' => 'lim'.$engine, 'engine' => $engine, 'version' => $version]);
    $service = Yaml::parse(app(DatabaseContainerManager::class)->contents(DockerDatabase::find($id)))['services']['db'];

    expect($service['mem_limit'])->not->toBeEmpty()
        ->and($service['logging']['driver'])->toBe('json-file')
        ->and($service['logging']['options']['max-size'])->toBe('10m');
})->with([['postgres', '17'], ['mysql', '8.4'], ['mongodb', '8'], ['redis', '8']]);

it('declares the volume external, so the panel owns the data', function () {
    // Declared without `external: true`, Compose would make its own volume — one
    // the Docker page cannot list, cannot attribute to this database, and does not
    // guard against deletion while something is using it.
    [, $id] = createDb();
    $database = DockerDatabase::find($id);
    $parsed = Yaml::parse(app(DatabaseContainerManager::class)->contents($database));

    expect($parsed['volumes'][$database->volume()]['external'])->toBeTrue()
        ->and($parsed['services']['db']['volumes'])->toBe([$database->volume().':/var/lib/postgresql/data']);
});

it('escapes every dollar sign, because Compose interpolates its own file', function (string $engine, string $version) {
    // MySQL's healthcheck reads `$MYSQL_ROOT_PASSWORD`; written plainly Compose would substitute
    // it away, leaving a healthcheck that authenticates with an empty password and a database that
    // never reports healthy.
    [, $id] = createDb(['name' => 'esc'.$engine, 'engine' => $engine, 'version' => $version]);
    $compose = app(DatabaseContainerManager::class)->contents(DockerDatabase::find($id));

    expect(preg_match('/(?<!\$)\$(?!\$)[A-Za-z_{]/', $compose))
        ->toBe(0, "{$engine} writes an unescaped \$variable that Compose will interpolate away");
})->with([['postgres', '17'], ['mysql', '8.4'], ['mariadb', '11.4'], ['mongodb', '8'], ['redis', '8']]);

/*
 * Credentials.
 */

it('generates a different password for every database', function () {
    // A password in a template would be shared by every panel-installed database
    // on every server. A password the user typed would be in their shell history.
    [, $first] = createDb(['name' => 'one']);
    [, $second] = createDb(['name' => 'two']);

    $a = DockerDatabase::find($first)->credential('password');
    $b = DockerDatabase::find($second)->credential('password');

    expect($a)->not->toBeNull()->and(strlen($a))->toBeGreaterThanOrEqual(24)->and($a)->not->toBe($b);
});

it('stores credentials encrypted, not as readable json', function () {
    [, $id] = createDb();
    $password = DockerDatabase::find($id)->credential('password');

    $raw = (string) DB::table('docker_databases')->where('id', $id)->value('credentials');

    expect($raw)->not->toContain($password)
        ->and(DockerDatabase::find($id)->credential('password'))->toBe($password);
});

it('keeps the password out of every listing', function () {
    [, $id] = createDb();
    $password = DockerDatabase::find($id)->credential('password');

    foreach (['/api/docker/databases'] as $url) {
        $response = $this->withHeaders(dbHeaders())->getJson($url);

        expect($response->getContent())->not->toContain($password);
    }

    // It comes from its own endpoint, gated on manage and recorded.
    $this->withHeaders(dbHeaders())
        ->getJson("/api/docker/databases/{$id}/credentials")
        ->assertOk()
        ->assertJsonPath('credentials.password', $password);

    expect(ActivityLog::where('type', 'docker_database')->where('action', 'credentials_viewed')->count())->toBe(1);
});

it('never gives the application user root', function () {
    // MySQL needs root to create the schema; nothing else should have it. Two
    // passwords, stored and shown separately.
    [, $id] = createDb(['name' => 'mydb', 'engine' => 'mysql', 'version' => '8.4']);
    $database = DockerDatabase::find($id);

    expect($database->credential('root_password'))->not->toBeNull()
        ->and($database->credential('root_password'))->not->toBe($database->credential('password'))
        ->and($database->credential('username'))->not->toBe('root');
});

it('gives Redis a password and nothing it does not have', function () {
    // Redis has no users and no databases, so the credential set is a password —
    // and the connection details show what exists rather than empty fields for
    // concepts the engine lacks.
    [, $id] = createDb(['name' => 'cache', 'engine' => 'redis', 'version' => '8']);
    $database = DockerDatabase::find($id);

    expect($database->credential('password'))->not->toBeNull()
        ->and($database->credential('username'))->toBeNull()
        ->and($database->credential('database'))->toBeNull();

    // And the password reaches the engine as a command argument, because the
    // official image reads none from the environment — started without it, Redis
    // accepts every connection that can reach it.
    $compose = app(DatabaseContainerManager::class)->contents($database);

    expect($compose)->toContain('--requirepass');
});

it('makes a database name an identifier the engine will accept', function () {
    // A display name is free text; an identifier is not. MySQL forbids a hyphen in
    // an unquoted one, so a database called "my shop-db" has to become something
    // the engine can be handed.
    [, $id] = createDb(['name' => 'my-shop-db', 'engine' => 'mysql', 'version' => '8.4']);
    $database = DockerDatabase::find($id);

    expect($database->credential('database'))->toMatch('/^[a-z0-9_]+$/')
        ->and($database->credential('username'))->toMatch('/^[a-z0-9_]+$/');
});

/*
 * The port, which is shared with the sites.
 */

it('does not hand a site a port a database already holds', function () {
    // The allocator reads both tables. Asked of the rows rather than of what is
    // listening, because between a database row being created and its container
    // starting the port is claimed and nothing is bound — and a site allocated in
    // that window would take it and then fail to bind.
    [, $id] = createDb();
    $port = DockerDatabase::find($id)->port;

    expect(app(PortAllocator::class)->allocate())->not->toBe($port);
});

/*
 * Two hosts, which is the confusing part.
 */

it('answers both the internal and the loopback address', function () {
    // From another container it is the name on a shared network; from the server itself it is
    // 127.0.0.1 and the allocated port. The API says both rather than leaving the UI to explain.
    [, $id] = createDb(['name' => 'shared', 'engine' => 'postgres', 'version' => '17']);

    $this->withHeaders(dbHeaders())
        ->getJson('/api/docker/databases')
        ->assertOk()
        ->assertJsonPath('databases.0.internal_host', 'shared')
        ->assertJsonPath('databases.0.internal_port', 5432)
        ->assertJsonPath('databases.0.host_port', DockerDatabase::find($id)->port);
});

/*
 * Deleting, where the data is a separate decision.
 */

it('keeps the data unless the delete asked for it', function () {
    [, $id] = createDb();
    $volume = DockerDatabase::find($id)->volume();

    $ran = [];
    Process::fake(function ($process) use (&$ran) {
        $args = $process->command;
        while (in_array($args[0] ?? '', ['sudo', '-n'], true)) {
            array_shift($args);
        }
        $ran[] = $args;

        return Process::result(exitCode: 0);
    });

    $this->withHeaders(dbHeaders())->deleteJson("/api/docker/databases/{$id}")->assertOk();

    $removedVolume = collect($ran)->contains(
        fn (array $args) => ($args[0] ?? '') === 'docker' && in_array('volume', $args, true) && in_array('rm', $args, true)
    );

    expect($removedVolume)->toBeFalse('a plain delete must not destroy the data')
        ->and(DockerDatabase::find($id))->toBeNull()
        ->and(collect($ran)->contains(fn (array $a) => in_array('down', $a, true)))->toBeTrue();
});

it('removes the data when the delete opted in', function () {
    [, $id] = createDb();

    $ran = [];
    Process::fake(function ($process) use (&$ran) {
        $args = $process->command;
        while (in_array($args[0] ?? '', ['sudo', '-n'], true)) {
            array_shift($args);
        }
        $ran[] = $args;

        return Process::result(exitCode: 0);
    });

    $this->withHeaders(dbHeaders())
        ->deleteJson("/api/docker/databases/{$id}", ['remove_data' => true])
        ->assertOk();

    expect(collect($ran)->contains(
        fn (array $args) => ($args[0] ?? '') === 'docker' && in_array('volume', $args, true) && in_array('rm', $args, true)
    ))->toBeTrue();

    expect(ActivityLog::where('type', 'docker_database')->where('action', 'deleted')->sole()->properties['data_removed'])
        ->toBeTrue();
});

/*
 * MongoDB declares `/data/configdb` beside `/data/db`; the file names only the data path, so Docker
 * gives the other an anonymous volume. `down` alone left it on disk after every delete.
 */
it('takes the image\'s unnamed volumes down with the container, keeping the named one', function (bool $removeData) {
    [, $id] = createDb(['name' => 'mongo'.($removeData ? 'x' : 'k'), 'engine' => 'mongodb', 'version' => '8']);
    $volume = DockerDatabase::find($id)->volume();

    $ran = [];
    Process::fake(function ($process) use (&$ran) {
        $args = $process->command;
        while (in_array($args[0] ?? '', ['sudo', '-n'], true)) {
            array_shift($args);
        }
        $ran[] = $args;

        return Process::result(exitCode: 0);
    });

    $this->withHeaders(dbHeaders())
        ->deleteJson("/api/docker/databases/{$id}", ['remove_data' => $removeData])
        ->assertOk();

    $down = collect($ran)->first(fn (array $a) => in_array('down', $a, true));
    $volumeRemoved = collect($ran)->contains(
        fn (array $a) => ($a[0] ?? '') === 'docker' && in_array('volume', $a, true) && in_array('rm', $a, true) && in_array($volume, $a, true)
    );

    // `--volumes` never removes an external volume: the data goes only when asked for.
    expect($down)->toContain('--volumes')
        ->and($volumeRemoved)->toBe($removeData);
})->with(['keep data' => false, 'remove data' => true]);

/*
 * A delete that did not happen on the server is not reported as one (`down` failed, the
 * container kept running, and the row and compose file were deleted anyway).
 */

/**
 * @param  callable(array<int, string>): ?ProcessResult  $answer
 * @param  list<array<int, string>>  $ran
 */
function fakeDockerDelete(callable $answer, array &$ran): void
{
    Process::fake(function ($process) use ($answer, &$ran) {
        $args = $process->command;
        while (in_array($args[0] ?? '', ['sudo', '-n'], true)) {
            array_shift($args);
        }
        $ran[] = $args;

        return $answer($args) ?? Process::result(exitCode: 0);
    });
}

function ranDirRemove(array $ran): bool
{
    return collect($ran)->contains(fn (array $a) => ($a[0] ?? '') === 'rm' && in_array('-rf', $a, true));
}

it('keeps the database listed when compose down fails and the container is still there', function () {
    [, $id] = createDb();
    $ran = [];

    fakeDockerDelete(fn (array $a) => match (true) {
        in_array('down', $a, true) => Process::result(exitCode: 1, errorOutput: 'Cannot connect to the Docker daemon'),
        ($a[1] ?? '') === 'ps' => Process::result(output: "3f2a9c1d\n"),
        default => null,
    }, $ran);

    $this->withHeaders(dbHeaders())->deleteJson("/api/docker/databases/{$id}")
        ->assertStatus(422)
        ->assertJsonPath('step', 'db_down')
        ->assertJsonPath('message', __('errors/docker.database_delete_failed', ['step' => 'db_down']));

    expect(DockerDatabase::find($id))->not->toBeNull()
        ->and(ranDirRemove($ran))->toBeFalse('the compose file is what a retry stops it with')
        ->and(ActivityLog::where('type', 'docker_database')->where('action', 'deleted')->exists())->toBeFalse();
});

it('writes the compose file again and retries once, so a missing file does not block the delete', function () {
    [, $id] = createDb();
    $ran = [];
    $downs = 0;

    fakeDockerDelete(function (array $a) use (&$downs) {
        if (in_array('down', $a, true)) {
            return ++$downs === 1 ? Process::result(exitCode: 1, errorOutput: 'open compose.yml: no such file or directory') : Process::result();
        }

        return ($a[1] ?? '') === 'ps' ? Process::result(output: "3f2a9c1d\n") : null;
    }, $ran);

    $this->withHeaders(dbHeaders())->deleteJson("/api/docker/databases/{$id}")->assertOk();

    expect($downs)->toBe(2)
        ->and(collect($ran)->contains(fn (array $a) => ($a[0] ?? '') === 'tee' && str_ends_with((string) ($a[1] ?? ''), '/compose.yml')))->toBeTrue()
        ->and(DockerDatabase::find($id))->toBeNull();
});

it('treats Docker not answering the check as the container still being there', function () {
    [, $id] = createDb();
    $ran = [];

    fakeDockerDelete(fn (array $a) => match (true) {
        in_array('down', $a, true), ($a[1] ?? '') === 'ps' => Process::result(exitCode: 1),
        default => null,
    }, $ran);

    $this->withHeaders(dbHeaders())->deleteJson("/api/docker/databases/{$id}")->assertStatus(422);

    expect(DockerDatabase::find($id))->not->toBeNull();
});

it('finishes the delete when down fails over a container that is already gone', function () {
    [, $id] = createDb();
    $ran = [];

    fakeDockerDelete(fn (array $a) => match (true) {
        in_array('down', $a, true) => Process::result(exitCode: 1, errorOutput: 'open compose.yml: no such file or directory'),
        ($a[1] ?? '') === 'ps' => Process::result(output: ''),
        default => null,
    }, $ran);

    $this->withHeaders(dbHeaders())->deleteJson("/api/docker/databases/{$id}")->assertOk();

    expect(DockerDatabase::find($id))->toBeNull()
        ->and(ranDirRemove($ran))->toBeTrue();
});

it('keeps the database listed when the data was asked to go and the volume would not', function () {
    [, $id] = createDb();
    $ran = [];

    fakeDockerDelete(fn (array $a) => in_array('volume', $a, true) && in_array('rm', $a, true)
        ? Process::result(exitCode: 1, errorOutput: 'Error response from daemon: remove sv-db: volume is in use')
        : null, $ran);

    $this->withHeaders(dbHeaders())
        ->deleteJson("/api/docker/databases/{$id}", ['remove_data' => true])
        ->assertStatus(422)
        ->assertJsonPath('step', 'volume_remove');

    expect(DockerDatabase::find($id))->not->toBeNull()
        ->and(ActivityLog::where('type', 'docker_database')->where('action', 'deleted')->exists())->toBeFalse();
});

it('counts a volume that is already gone as removed, so a retry can finish', function () {
    [, $id] = createDb();
    $ran = [];

    fakeDockerDelete(fn (array $a) => in_array('volume', $a, true) && in_array('rm', $a, true)
        ? Process::result(exitCode: 1, errorOutput: 'Error response from daemon: get sv-db_data: no such volume')
        : null, $ran);

    $this->withHeaders(dbHeaders())
        ->deleteJson("/api/docker/databases/{$id}", ['remove_data' => true])
        ->assertOk();

    expect(DockerDatabase::find($id))->toBeNull();
});

/*
 * The image the database ran (`redis:8-alpine`) stayed on the server, and only a site's delete
 * offered to remove images. Opt-in, and only when no other container, running or stopped, uses it.
 */

function ranImageRemove(array $ran): bool
{
    return collect($ran)->contains(fn (array $a) => ($a[0] ?? '') === 'docker' && ($a[1] ?? '') === 'image' && ($a[2] ?? '') === 'rm');
}

function askedImageUsers(array $ran): bool
{
    return collect($ran)->contains(fn (array $a) => ($a[0] ?? '') === 'docker' && collect($a)->contains(fn (string $arg) => str_starts_with($arg, 'ancestor=')));
}

it('removes the image when asked and no other container uses it', function () {
    [, $id] = createDb(['engine' => 'redis', 'version' => '8']);
    $image = DockerDatabase::find($id)->image();
    $ran = [];

    fakeDockerDelete(fn (array $a) => null, $ran);

    $this->withHeaders(dbHeaders())
        ->deleteJson("/api/docker/databases/{$id}", ['remove_image' => true])
        ->assertOk()
        ->assertJsonPath('image', ['name' => $image, 'removed' => true])
        ->assertJsonMissingPath('warning');

    expect(collect($ran)->contains(fn (array $a) => $a === ['docker', 'ps', '-a', '--no-trunc', '--filter', "ancestor={$image}", '--format', '{{.Names}}']))->toBeTrue()
        ->and(collect($ran)->contains(fn (array $a) => $a === ['docker', 'image', 'rm', '--', $image]))->toBeTrue()
        ->and(DockerDatabase::find($id))->toBeNull()
        ->and(ActivityLog::where('type', 'docker_database')->where('action', 'deleted')->sole()->properties['image']['removed'])->toBeTrue();
});

it('keeps the image another container uses, stopped or not, and says which', function () {
    [, $id] = createDb(['engine' => 'redis', 'version' => '8']);
    $image = DockerDatabase::find($id)->image();
    $ran = [];

    fakeDockerDelete(fn (array $a) => askedImageUsers([$a]) ? Process::result(output: "sv-db-cache-redis-1\n") : null, $ran);

    $this->withHeaders(dbHeaders())
        ->deleteJson("/api/docker/databases/{$id}", ['remove_image' => true])
        ->assertOk()
        ->assertJsonPath('image.removed', false)
        ->assertJsonPath('image.reason', 'in_use')
        ->assertJsonPath('image.used_by', ['sv-db-cache-redis-1'])
        ->assertJsonPath('warning', __('errors/docker.database_image_in_use', ['image' => $image, 'containers' => 'sv-db-cache-redis-1']));

    expect(ranImageRemove($ran))->toBeFalse()
        ->and(DockerDatabase::find($id))->toBeNull();
});

it('keeps the image when Docker cannot say who uses it', function () {
    [, $id] = createDb(['engine' => 'redis', 'version' => '8']);
    $ran = [];

    fakeDockerDelete(fn (array $a) => askedImageUsers([$a]) ? Process::result(exitCode: 1, errorOutput: 'Cannot connect to the Docker daemon') : null, $ran);

    $this->withHeaders(dbHeaders())
        ->deleteJson("/api/docker/databases/{$id}", ['remove_image' => true])
        ->assertOk()
        ->assertJsonPath('image.reason', 'unknown');

    expect(ranImageRemove($ran))->toBeFalse();
});

it('leaves the image alone by default', function () {
    [, $id] = createDb(['engine' => 'redis', 'version' => '8']);
    $ran = [];

    fakeDockerDelete(fn (array $a) => null, $ran);

    $this->withHeaders(dbHeaders())
        ->deleteJson("/api/docker/databases/{$id}")
        ->assertOk()
        ->assertJsonMissingPath('image');

    expect(ranImageRemove($ran))->toBeFalse()
        ->and(askedImageUsers($ran))->toBeFalse();
});

it('refuses a remove_image it cannot read, before removing anything', function () {
    [, $id] = createDb(['engine' => 'redis', 'version' => '8']);
    $ran = [];

    fakeDockerDelete(fn (array $a) => null, $ran);

    $this->withHeaders(dbHeaders())
        ->deleteJson("/api/docker/databases/{$id}?remove_image=maybe")
        ->assertUnprocessable()
        ->assertJsonValidationErrors('remove_image');

    expect(DockerDatabase::find($id))->not->toBeNull()
        ->and(collect($ran)->contains(fn (array $a) => in_array('down', $a, true)))->toBeFalse();
});

it('accepts remove_image as a query parameter', function () {
    [, $id] = createDb(['engine' => 'redis', 'version' => '8']);
    $ran = [];

    fakeDockerDelete(fn (array $a) => null, $ran);

    $this->withHeaders(dbHeaders())->deleteJson("/api/docker/databases/{$id}?remove_image=true")->assertOk();

    expect(ranImageRemove($ran))->toBeTrue();
});

it('refuses removing a database, image and all, without docker manage', function () {
    [, $id] = createDb(['engine' => 'redis', 'version' => '8']);
    $viewer = User::factory()->create();
    $viewer->roles()->attach(Role::create(['name' => 'Viewer', 'slug' => 'viewer']));
    $ran = [];

    fakeDockerDelete(fn (array $a) => null, $ran);
    // The guard keeps the admin the create request authenticated; the next request must resolve its own.
    app('auth')->forgetGuards();

    $this->withHeaders(['Authorization' => 'Bearer '.$viewer->createToken('t')->plainTextToken])
        ->deleteJson("/api/docker/databases/{$id}", ['remove_image' => true])
        ->assertForbidden();

    expect(DockerDatabase::find($id))->not->toBeNull()
        ->and(ranImageRemove($ran))->toBeFalse();
});

/*
 * Access and availability.
 */

it('refuses every mutation without docker manage', function () {
    $viewer = User::factory()->create();
    $viewer->roles()->attach(Role::create(['name' => 'Viewer', 'slug' => 'viewer']));
    $headers = ['Authorization' => 'Bearer '.$viewer->createToken('t')->plainTextToken];

    $this->withHeaders($headers)
        ->postJson('/api/docker/databases', ['name' => 'x', 'engine' => 'postgres', 'version' => '17'])
        ->assertForbidden();
});

it('is unavailable on a server that hosts no containers', function () {
    ServerCapability::query()->delete();
    ServerCapability::create([
        'stack' => 'lemp', 'web_server' => 'nginx',
        'capabilities' => ['php' => true, 'node' => true, 'serving_profiles' => ['php']],
        'source' => 'installer', 'verified_at' => now(),
    ]);

    $this->withHeaders(dbHeaders())->getJson('/api/docker/databases')->assertStatus(409);
});

it('records the engine and the port, never a credential', function () {
    [, $id] = createDb();
    $row = ActivityLog::where('type', 'docker_database')->where('action', 'created')->sole();

    expect(json_encode($row->properties))
        ->not->toContain(DockerDatabase::find($id)->credential('password'))
        ->and($row->properties['engine'])->toBe('postgres');
});

/*
 * Readiness, which is what makes the connection details usable rather than merely
 * correct.
 */

it('waits for the engine to answer before reporting success', function () {
    // `up -d` returns as soon as the container is created, which for a database is well before it
    // accepts connections: a connection made right after the 201 with the credentials just handed
    // over was refused while Postgres was still initialising.
    $asked = [];

    Process::fake(function ($process) use (&$asked) {
        $args = $process->command;
        while (in_array($args[0] ?? '', ['sudo', '-n'], true)) {
            array_shift($args);
        }

        if (($args[0] ?? '') === 'docker' && ($args[1] ?? '') === 'inspect') {
            $asked[] = $args;

            // Starting, then healthy — the shape of a real first boot.
            return Process::result(output: count($asked) < 2 ? "starting\n" : "healthy\n");
        }

        if (($args[0] ?? '') === 'docker' && in_array('ps', $args, true)) {
            return Process::result(output: "abc123\n");
        }

        return Process::result(exitCode: 0);
    });

    createDb(['name' => 'waitdb'])[0]->assertCreated();

    expect(count($asked))->toBeGreaterThanOrEqual(2, 'it should have polled until healthy');
});

it('rolls back a database that never becomes ready', function () {
    // Two minutes of `starting` is broken, not slow (bad volume permission, OOM, an image that
    // cannot initialise). Leaving the row would keep connection details that connect to nothing
    // and a port the allocator keeps reserving.
    config(['server.docker_databases.ready_timeout' => 0]);

    Process::fake(function ($process) {
        $args = $process->command;
        while (in_array($args[0] ?? '', ['sudo', '-n'], true)) {
            array_shift($args);
        }

        if (($args[0] ?? '') === 'docker' && ($args[1] ?? '') === 'inspect') {
            return Process::result(output: "starting\n");
        }

        return Process::result(exitCode: 0);
    });

    [$response] = createDb(['name' => 'neverready']);

    $response->assertStatus(422)->assertJsonPath('step', 'not_ready');

    expect(DockerDatabase::count())->toBe(0);

    // The volume goes too: a failed create used to leave `sv-db-8_data` behind with nothing
    // pointing at it, while the API said nothing was left behind.
    //
    // Safe to remove unconditionally on THIS path (on delete it is opt-in): the volume was made
    // seconds earlier by this same call, for a database that never started.
    Process::assertRan(fn ($process): bool => in_array('volume', $process->command, true)
        && in_array('rm', $process->command, true));
});

it('does not hang when the health status cannot be read', function () {
    // Only `starting` and `unhealthy` mean wait. Written as "wait unless healthy", an unanswered
    // inspect looks like starting and the whole timeout elapses on every call; this asserts the
    // permissive direction.
    Process::fake(function ($process) {
        $args = $process->command;
        while (in_array($args[0] ?? '', ['sudo', '-n'], true)) {
            array_shift($args);
        }

        if (($args[0] ?? '') === 'docker' && ($args[1] ?? '') === 'inspect') {
            return Process::result(output: '');
        }

        return Process::result(exitCode: 0);
    });

    createDb(['name' => 'unreadable'])[0]->assertCreated();
});

/*
 * Per-instance sizes.
 *
 * A database used to read one server-wide value, so a Redis session store and the primary
 * Postgres were sized identically. The size is the product for anyone selling compute and
 * decides how a database performs, so it has to be per row.
 */

it('sizes each database from its own row, not one server-wide number', function () {
    [, $small] = createDb(['name' => 'cache', 'engine' => 'redis', 'version' => '8', 'memory_limit' => '128m', 'cpu_limit' => '0.5']);
    [, $large] = createDb(['name' => 'primary', 'engine' => 'postgres', 'version' => '17', 'memory_limit' => '2g', 'cpu_limit' => '2']);

    $manager = app(DatabaseContainerManager::class);
    $cache = Yaml::parse($manager->contents(DockerDatabase::find($small)))['services']['db'];
    $primary = Yaml::parse($manager->contents(DockerDatabase::find($large)))['services']['db'];

    expect($cache['mem_limit'])->toBe('128m')
        ->and($cache['cpus'])->toBe(0.5)
        ->and($primary['mem_limit'])->toBe('2g')
        ->and($primary['cpus'])->toBe(2);
});

it('falls back to the configured default for memory and to no quota for cpu', function () {
    // The asymmetry is the design: a database with no memory ceiling can take the box down, so it
    // has a default; one with no CPU quota is merely unthrottled, and defaulting it would have
    // capped every running engine the next time it was recreated.
    [, $id] = createDb(['name' => 'plain']);
    $service = Yaml::parse(app(DatabaseContainerManager::class)->contents(DockerDatabase::find($id)))['services']['db'];

    expect($service['mem_limit'])->toBe((string) config('server.docker.default_db_memory_limit'))
        ->and($service)->not->toHaveKey('cpus');
});

it('refuses a cpu quota larger than the machine, at the form', function () {
    // Docker refuses it too ("range of CPUs is from 0.01 to 4.00") but at deploy time: the row is
    // created, the container never starts and `CreateDockerDatabase` rolls everything back. A
    // field error is the same refusal where somebody can act on it.
    app()->instance(HostCpus::class, new class extends HostCpus
    {
        public function count(): int
        {
            return 2;
        }
    });

    [$response] = createDb(['name' => 'toobig', 'cpu_limit' => '8']);

    $response->assertStatus(422)->assertJsonValidationErrors('cpu_limit');

    expect(DockerDatabase::query()->where('name', 'toobig')->exists())->toBeFalse();
});

it('refuses a memory ceiling Docker would not start', function () {
    // Docker's own floor is 6MB ("Minimum memory limit allowed is 6MB"). Accepted here it would be
    // a database that saves and never runs.
    [$tooSmall] = createDb(['name' => 'tiny', 'memory_limit' => '2m']);
    $tooSmall->assertStatus(422)->assertJsonValidationErrors('memory_limit');

    // A bare number is BYTES to Docker, not megabytes: the mistake the message exists to name, and
    // it must be the message that fires. 512 bytes is also below the 6m floor, so the size check
    // would answer first and hide the cause from someone who meant 512 megabytes.
    [$noUnit] = createDb(['name' => 'nounit', 'memory_limit' => '512']);
    $noUnit->assertStatus(422)->assertJsonValidationErrors('memory_limit');

    expect($noUnit->json('errors.memory_limit.0'))->toContain('bytes to Docker, not megabytes');
});

it('records the size it was created at', function () {
    createDb(['name' => 'sized', 'memory_limit' => '1g', 'cpu_limit' => '1']);

    $log = ActivityLog::where('type', 'docker_database')->where('action', 'created')->sole();

    expect($log->properties['memory_limit'])->toBe('1g')
        ->and($log->properties['cpu_limit'])->toBe('1');
});

it('answers the size it was given, and what an empty field would have meant', function () {
    // The raw value, not a resolved one: the UI has to be able to distinguish
    // "chosen" from "inherited", and a resolved number hides that difference.
    [, $id] = createDb(['name' => 'shown', 'memory_limit' => '1g']);

    $row = collect($this->withHeaders(dbHeaders())->getJson('/api/docker/databases')->json('databases'))
        ->firstWhere('id', $id);

    expect($row['memory_limit'])->toBe('1g')
        ->and($row['cpu_limit'])->toBeNull()
        ->and($row['default_memory_limit'])->toBe((string) config('server.docker.default_db_memory_limit'));
});

/*
 * Where an image keeps its data, which is not always the engine's default.
 *
 * Postgres 18 (the newest catalog version, so the one-click default) could not start: the
 * image wants a single mount at /var/lib/postgresql, with the data in a subdirectory. 16 and 17
 * have `PGDATA=/var/lib/postgresql/data` and declare their volume there; 18 has
 * `PGDATA=/var/lib/postgresql/18/docker` and declares `/var/lib/postgresql`.
 *
 * The failed create is rolled back with nothing left to inspect, which is why this is a test.
 */

it('mounts Postgres 18 where Postgres 18 keeps its data', function () {
    [, $id] = createDb(['name' => 'pg18', 'engine' => 'postgres', 'version' => '18']);

    $parsed = Yaml::parse(app(DatabaseContainerManager::class)->contents(DockerDatabase::find($id)));

    expect($parsed['services']['db']['volumes'][0])->toEndWith(':/var/lib/postgresql')
        // And NOT the path that makes it refuse to start.
        ->and($parsed['services']['db']['volumes'][0])->not->toEndWith(':/var/lib/postgresql/data');
});

it('leaves the older Postgres versions where they were', function () {
    // The override is per version, so 16 and 17 must be untouched — moving them
    // would be an existing database whose data directory the panel stopped mounting.
    foreach (['17', '16'] as $version) {
        [, $id] = createDb(['name' => 'pg'.$version, 'engine' => 'postgres', 'version' => $version]);

        $parsed = Yaml::parse(app(DatabaseContainerManager::class)->contents(DockerDatabase::find($id)));

        expect($parsed['services']['db']['volumes'][0])
            ->toEndWith(':/var/lib/postgresql/data', "postgres {$version} moved");
    }
});

it('matches a data path override by version string, not by PHP array key', function () {
    // `'18' => …` keys as the INT 18 in PHP, so a lookup with the string '18' misses unless both
    // sides are cast.
    $database = DockerDatabase::find(createDb(['name' => 'pgcast', 'engine' => 'postgres', 'version' => '18'])[1]);

    expect($database->dataPath())->toBe('/var/lib/postgresql')
        ->and($database->version)->toBeString();
});

it('falls back to the engine default for an engine with no overrides', function () {
    [, $id] = createDb(['name' => 'mysqlpath', 'engine' => 'mysql', 'version' => '8.4']);

    expect(DockerDatabase::find($id)->dataPath())->toBe('/var/lib/mysql');
});

it('pings MariaDB with the tool MariaDB 12 actually ships', function () {
    // MariaDB 12.3 dropped the `mysqladmin` symlink (renamed `mariadb-admin` in 11); only
    // `/usr/bin/mariadb-admin` exists. The healthcheck could never pass and the create rolled
    // back with `not_ready`. 12.3 is the newest MariaDB, so it is what the one-click tile offers.
    //
    // One line serves both engines because of the `||`: MySQL has no `mariadb-admin`, so the
    // shell answers 127 and falls through.
    foreach ([['mariadb', '12.3'], ['mysql', '8.4']] as [$engine, $version]) {
        [, $id] = createDb(['name' => 'ping'.$engine, 'engine' => $engine, 'version' => $version]);

        $test = Yaml::parse(app(DatabaseContainerManager::class)->contents(DockerDatabase::find($id)))['services']['db']['healthcheck']['test'][1];

        expect($test)->toContain('mariadb-admin ping')
            ->and($test)->toContain('|| mysqladmin ping')
            // `mariadb-admin` has to come FIRST: on MariaDB 12 the fallback is the
            // one that does not exist, so the order is what makes it work.
            ->and(strpos($test, 'mariadb-admin'))->toBeLessThan(strpos($test, '|| mysqladmin'));
    }
});
