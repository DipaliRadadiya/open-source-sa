<?php

use App\Models\Application;
use App\Models\ApplicationPhpSettings;
use App\Models\Certificate;
use App\Models\Cronjob;
use App\Models\Database;
use App\Models\DatabaseUser;
use App\Models\SiteMigration;
use App\Models\SystemUser;
use App\Models\User;
use App\Models\WebConfiguration;
use App\Models\WebConfigurationRevision;
use App\Models\Worker;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\CentralTokenManager;
use App\Services\Server\Migrations\MigrationAuthorizedKeys;
use App\Services\Server\Migrations\MigrationSource;
use App\Services\Server\Migrations\SourceFacts;
use App\Support\ServerTimezone;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use Tests\Support\TestCertificates;

/**
 * Site migration, SOURCE end (routes/api/server/central-migrations.php, `source/...`).
 *
 * Faked at the process boundary. What is pinned: the key line grants exactly read-only rsync of
 * one folder, from the target only, until the expiry, with nothing else; the dump is consistent,
 * keeps the password off the command line and is readable by the site owner only; revoking takes
 * back the line, the dump and maintenance mode; nothing else about the site changes.
 */
class SourceMoveFake
{
    /** @var array<string, string> authorized_keys path => contents */
    public static array $authorizedKeys = [];

    public static string $shell = '/bin/bash';

    public static bool $rrsync = true;

    public static string $sshdConfig = "port 22\n";

    public static string $groups = 'shopowner';

    /** @var list<array<int, string>> */
    public static array $commands = [];

    /** @var array<string, string> root-only files `cat` can read (certificates) */
    public static array $files = [];

    /** @var array<string, string> what `install` put where: the content, or `from:<path>` for a root-to-root copy */
    public static array $installed = [];

    public static function reset(): void
    {
        self::$files = [];
        self::$installed = [];
        self::$authorizedKeys = [];
        self::$shell = '/bin/bash';
        self::$rrsync = true;
        self::$sshdConfig = "port 22\n";
        self::$groups = 'shopowner';
        self::$commands = [];
    }

    /** @return list<array<int, string>> */
    public static function ran(string $binary): array
    {
        return array_values(array_filter(self::$commands, fn (array $cmd) => ($cmd[0] ?? '') === $binary));
    }
}

const SM_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl panel-migration';

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    User::factory()->admin()->create();
    $this->token = app(CentralTokenManager::class)->enable()['central_token'];

    SourceMoveFake::reset();

    Process::fake(function ($process) {
        $cmd = (array) $process->command;

        if (($cmd[0] ?? null) === 'sudo') {
            $cmd = array_slice($cmd, 2);
        }

        // As the site's user: unwrap, the path is what matters.
        if (($cmd[0] ?? null) === 'runuser') {
            $cmd = array_slice($cmd, 4);
        }

        SourceMoveFake::$commands[] = $cmd;
        $bin = $cmd[0] ?? '';

        return match (true) {
            $bin === 'getent' => Process::result(output: "{$cmd[2]}:x:1500:1500::/home/{$cmd[2]}:".SourceMoveFake::$shell),
            $bin === 'test' => Process::result(exitCode: SourceMoveFake::$rrsync ? 0 : 1),
            $bin === 'sshd' => Process::result(output: SourceMoveFake::$sshdConfig),
            $bin === 'id' => Process::result(output: SourceMoveFake::$groups),
            $bin === 'find' && in_array('.htaccess', $cmd, true) => Process::result(output: implode("\n", array_filter(array_keys(SourceMoveFake::$files), fn ($path) => str_ends_with($path, '/.htaccess')))),
            $bin === 'cat' && array_key_exists($cmd[1], SourceMoveFake::$files) => Process::result(output: SourceMoveFake::$files[$cmd[1]]),
            $bin === 'install' && ! in_array('-d', $cmd, true) => (function () use ($cmd) {
                [$from, $to] = array_slice($cmd, -2);
                SourceMoveFake::$installed[$to] = is_readable($from) ? (string) file_get_contents($from) : 'from:'.$from;

                return Process::result();
            })(),
            $bin === 'cat' && str_ends_with($cmd[1], 'authorized_keys') => array_key_exists($cmd[1], SourceMoveFake::$authorizedKeys)
                ? Process::result(output: SourceMoveFake::$authorizedKeys[$cmd[1]])
                : Process::result(errorOutput: "cat: {$cmd[1]}: No such file or directory", exitCode: 1),
            $bin === 'cat' && str_contains($cmd[1], 'ssh_host_ed25519') => Process::result(output: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKeyEd25519xxxxxxxxxxxxxxxxxxxxxxxxx root@source'),
            $bin === 'cat' && str_contains($cmd[1], 'ssh_host_') => Process::result(errorOutput: 'No such file or directory', exitCode: 1),
            $bin === 'tee' => (function () use ($cmd, $process) {
                SourceMoveFake::$authorizedKeys[$cmd[1]] = (string) $process->input;

                return Process::result(output: (string) $process->input);
            })(),
            in_array($bin, ['mysqldump', 'mariadb-dump'], true) => (function () use ($cmd) {
                $file = substr((string) collect($cmd)->first(fn ($a) => str_starts_with($a, '--result-file=')), strlen('--result-file='));
                file_put_contents($file, "-- dump\nCREATE TABLE wp_posts (id int);\n");

                return Process::result();
            })(),
            default => Process::result(),
        };
    });
});

function smSite(array $overrides = []): Application
{
    $owner = SystemUser::firstOrCreate(['username' => 'shopowner'], ['home_path' => '/home/shopowner']);

    $site = Application::forceCreate(array_merge([
        'system_user_id' => $owner->id,
        'name' => 'Shop', 'slug' => 'shop', 'domain' => 'shop.example.com',
        'site_type' => 'wordpress', 'serving_profile' => 'php', 'status' => 'active',
        'web_root' => '/', 'php_version' => '8.3', 'directory_size_bytes' => 5000,
    ], $overrides));

    $site->domains()->create(['domain' => $site->domain, 'type' => 'primary']);

    return $site;
}

function smDatabase(Application $site, string $engine = 'mariadb'): Database
{
    $database = Database::create(['name' => 'shop_db', 'engine' => $engine, 'application_id' => $site->id, 'size_bytes' => 4096, 'charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci']);
    DatabaseUser::create(['database_id' => $database->id, 'username' => 'shop_user', 'password' => 'old-secret-pass', 'host' => 'localhost']);

    return $database;
}

function smCall(string $method, string $uri, array $body = [])
{
    return test()->json($method, '/api/central/migrations/'.$uri, $body, ['Authorization' => 'Bearer '.test()->token]);
}

function smAuthorize(Application $site, array $overrides = [])
{
    return smCall('POST', "source/sites/{$site->id}/authorize", array_merge([
        'migration_id' => '6f1c2a34-1111-4a2b-9c3d-123456789abc',
        'public_key' => SM_KEY,
        'allow_from' => ['203.0.113.7'],
        'expires_in_minutes' => 120,
    ], $overrides));
}

// ── Access ──────────────────────────────────────────────────────────────────

it('is not there for anyone but Central', function () {
    $site = smSite();
    $admin = User::where('is_admin', true)->first();
    $uuid = (string) Str::uuid();

    foreach ([
        ['GET', "source/sites/{$site->id}"],
        ['POST', "source/sites/{$site->id}/authorize"],
        ['GET', "source/{$uuid}"],
        ['POST', "source/{$uuid}/dump"],
        ['POST', "source/{$uuid}/maintenance"],
        ['DELETE', "source/{$uuid}"],
    ] as [$method, $uri]) {
        $this->json($method, '/api/central/migrations/'.$uri)->assertUnauthorized();
        $this->actingAs($admin)->json($method, '/api/central/migrations/'.$uri)->assertNotFound();
        auth()->forgetGuards();
    }
});

// ── Facts ───────────────────────────────────────────────────────────────────

it('describes a site in the shape the target preflight takes', function () {
    $site = smSite();
    $site->domains()->create(['domain' => 'www.shop.example.com', 'type' => 'alias']);
    smDatabase($site);

    smCall('GET', "source/sites/{$site->id}")
        ->assertOk()
        ->assertJsonPath('data.site_type', 'wordpress')
        ->assertJsonPath('data.php_version', '8.3')
        ->assertJsonPath('data.domain', 'shop.example.com')
        ->assertJsonPath('data.aliases', ['www.shop.example.com'])
        ->assertJsonPath('data.system_user.username', 'shopowner')
        ->assertJsonPath('data.database.engine', 'mariadb')
        ->assertJsonPath('data.database.name', 'shop_db')
        ->assertJsonPath('data.database.user', 'shop_user')
        ->assertJsonPath('data.size_bytes', ['files' => 5000, 'database' => 4096])
        ->assertJsonPath('data.blockers', [])
        // Never the database password.
        ->assertJsonMissingPath('data.database.password');

    expect(json_encode(smCall('GET', "source/sites/{$site->id}")->json()))->not->toContain('old-secret-pass');
});

it('lists what stops a site from moving at all', function () {
    $site = smSite(['site_type' => 'nextcloud']);
    smDatabase($site, 'postgresql');
    Database::create(['name' => 'second', 'engine' => 'mysql', 'application_id' => $site->id]);

    $codes = collect(smCall('GET', "source/sites/{$site->id}")->assertOk()->json('data.blockers'))->pluck('code');

    expect($codes->all())->toContain('site_type_unsupported', 'multiple_databases', 'db_engine_unsupported');
});

// ── Authorize ───────────────────────────────────────────────────────────────

it('installs a key restricted to read-only rsync of the one site folder, from the target, until the expiry', function () {
    $this->travelTo(now()->setDate(2026, 12, 15)->setTime(1, 0));
    $site = smSite();

    smAuthorize($site)
        ->assertCreated()
        ->assertJsonPath('data.status', 'authorized')
        ->assertJsonPath('data.connection.ssh_user', 'shopowner')
        ->assertJsonPath('data.connection.ssh_port', 22)
        ->assertJsonPath('data.connection.files_path', 'public_html/')
        ->assertJsonPath('data.connection.dump_path', '.panel/migration/6f1c2a34-1111-4a2b-9c3d-123456789abc.sql')
        ->assertJsonPath('data.connection.host_keys', ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKeyEd25519xxxxxxxxxxxxxxxxxxxxxxxxx']);

    $file = SourceMoveFake::$authorizedKeys['/home/shopowner/.ssh/authorized_keys'];

    expect($file)
        ->toContain('# BEGIN panel-migration 6f1c2a34-1111-4a2b-9c3d-123456789abc')
        ->toContain('command="/usr/bin/rrsync -ro /home/shopowner/shop"')
        ->toContain('from="203.0.113.7"')
        ->toContain('expiry-time="202612150300"')
        ->toContain('restrict,no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-user-rc ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl')
        ->toContain('# END panel-migration 6f1c2a34-1111-4a2b-9c3d-123456789abc');

    // Written as the user, never root.
    Process::assertRan(fn ($process) => ($process->command[0] ?? null) !== 'tee' && in_array('runuser', (array) $process->command, true) && in_array('tee', (array) $process->command, true));
});

it('writes the expiry in the server\'s own time, without a zone', function (string $zone, string $expected) {
    // sshd reads a time without a zone as local. The `Z` form is refused by Ubuntu 22.04's
    // OpenSSH 8.9, so every move from such a server failed with `source_key_refused`; UTC without
    // the `Z` refuses the key at once in India and accepts it for hours too long in New York.
    $link = sys_get_temp_dir().'/sm-localtime-'.uniqid();
    symlink('/usr/share/zoneinfo/'.$zone, $link);
    config(['server.localtime_link' => $link]);
    ServerTimezone::forget();

    try {
        $line = MigrationSource::keyLine('ssh-ed25519 AAAAkey', '/home/shopowner/shop', ['203.0.113.7'], Carbon::parse('2026-12-15 03:00', 'UTC'), 'uuid');
    } finally {
        unlink($link);
        ServerTimezone::forget();
    }

    expect($line)->toContain('expiry-time="'.$expected.'",restrict');
})->with([
    'UTC' => ['Etc/UTC', '202612150300'],
    'ahead of UTC' => ['Asia/Kolkata', '202612150830'],
    'behind UTC, the day before' => ['America/New_York', '202612142200'],
]);

it('keeps every other line of authorized_keys, the panel block included, and takes only its own back', function () {
    $site = smSite();
    $before = "ssh-ed25519 AAAAhand added@laptop\n\n# BEGIN panel-managed keys (edit outside this block)\nssh-ed25519 AAAApanel key\n# END panel-managed keys\n";
    SourceMoveFake::$authorizedKeys['/home/shopowner/.ssh/authorized_keys'] = $before;

    smAuthorize($site)->assertCreated();
    expect(SourceMoveFake::$authorizedKeys['/home/shopowner/.ssh/authorized_keys'])->toStartWith(rtrim($before));

    smCall('DELETE', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc')->assertOk()->assertJsonPath('data.status', 'revoked');

    expect(SourceMoveFake::$authorizedKeys['/home/shopowner/.ssh/authorized_keys'])->toBe($before);
});

it('answers the same grant again unchanged and refuses a reused id with another key', function () {
    $site = smSite();

    smAuthorize($site)->assertCreated();
    smAuthorize($site)->assertOk();

    smAuthorize($site, ['public_key' => 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq5Ba1tx6PeG5x2e0V9kPWz1pTk6xAQDz2zp0c4ZbZ1 other'])
        ->assertStatus(409)
        ->assertJsonPath('code', 'migration_id_used');

    expect(SiteMigration::count())->toBe(1);
});

it('says why the key would be useless before installing it', function (string $setup, string $code, string $message) {
    $site = smSite();
    match ($setup) {
        'nologin' => SourceMoveFake::$shell = '/usr/sbin/nologin',
        'no_rrsync' => SourceMoveFake::$rrsync = false,
        'allowgroups' => SourceMoveFake::$sshdConfig = "port 22\nallowgroups ssh-users sudo root\n",
        'denyusers' => SourceMoveFake::$sshdConfig = "port 22\ndenyusers shop*\n",
    };

    smAuthorize($site)->assertStatus(422)->assertJsonPath('code', $code)->assertJsonPath('message', $message);

    expect(SiteMigration::count())->toBe(0)
        ->and(SourceMoveFake::$authorizedKeys)->toBe([]);
})->with([
    'a nologin shell' => ['nologin', 'source_shell_disabled', 'The system user “shopowner” on the source server can\'t log in (its shell is /usr/sbin/nologin), so the copy can\'t read the site. Give it a login shell such as /bin/bash in System Users, then try again.'],
    'no rrsync' => ['no_rrsync', 'source_rrsync_missing', 'The source server is missing rrsync (part of the rsync package), which keeps the copy read-only. Install rsync on the source server, then try again.'],
    'AllowGroups without the owner' => ['allowgroups', 'source_ssh_not_allowed', 'The source server\'s SSH settings don\'t let the system user “shopowner” log in. Turn on SSH access for “shopowner” in System Users on the source server for the move, then try again.'],
    'DenyUsers naming the owner' => ['denyusers', 'source_ssh_not_allowed', 'The source server\'s SSH settings don\'t let the system user “shopowner” log in. Turn on SSH access for “shopowner” in System Users on the source server for the move, then try again.'],
]);

it('lets the owner in when AllowGroups names one of its groups', function () {
    SourceMoveFake::$sshdConfig = "port 22\nallowgroups ssh-users sudo root\n";
    SourceMoveFake::$groups = 'shopowner ssh-users';

    smAuthorize(smSite())->assertCreated();
});

it('refuses a key that could smuggle options or is weak, and bad addresses', function (array $body, string $field) {
    smAuthorize(smSite(), $body)->assertStatus(422)->assertJsonValidationErrors($field);

    expect(SourceMoveFake::$authorizedKeys)->toBe([]);
})->with([
    'options before the key' => [['public_key' => 'command="/bin/sh" '.SM_KEY], 'public_key'],
    'two keys' => [['public_key' => SM_KEY."\n".SM_KEY], 'public_key'],
    'a DSA key' => [['public_key' => 'ssh-dss AAAAB3NzaC1kc3MAAACBAP'], 'public_key'],
    'no address' => [['allow_from' => []], 'allow_from'],
    'not an address' => [['allow_from' => ['0.0.0.0/0']], 'allow_from.0'],
    'too long' => [['expires_in_minutes' => 5000], 'expires_in_minutes'],
    'not a uuid' => [['migration_id' => 'abc'], 'migration_id'],
]);

// ── Dump ────────────────────────────────────────────────────────────────────

it('makes a consistent dump with the password off the command line, readable by the owner only', function () {
    $site = smSite();
    smDatabase($site, 'mysql');
    smAuthorize($site)->assertCreated();

    smCall('POST', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc/dump')->assertStatus(202);

    $dump = SourceMoveFake::ran('mysqldump')[0];

    expect($dump)->toContain('--single-transaction', '--routines', '--triggers', '--set-gtid-purged=OFF', 'shop_db')
        ->and(collect($dump)->first(fn ($a) => str_starts_with($a, '--defaults-extra-file=')))->not->toBeNull()
        ->and(implode(' ', $dump))->not->toContain('old-secret-pass');

    // `.panel` secured (planted links removed) before root writes into it.
    $unlink = collect(SourceMoveFake::$commands)->search(fn ($c) => $c[0] === 'find' && $c[1] === '/home/shopowner/shop/.panel' && in_array('-type', $c, true) && in_array('l', $c, true) && in_array('-delete', $c, true));
    $mkdir = collect(SourceMoveFake::$commands)->search(fn ($c) => $c === ['mkdir', '-p', '/home/shopowner/shop/.panel/migration']);
    expect($unlink)->toBeInt()->and($mkdir)->toBeInt()->and($unlink)->toBeLessThan($mkdir);

    $installs = SourceMoveFake::ran('install');

    expect($installs)->toHaveCount(2)
        ->and($installs[0])->toContain('-o', 'root', '-g', 'shopowner', '-m', '0640', '/home/shopowner/shop/.panel/migration/6f1c2a34-1111-4a2b-9c3d-123456789abc.sql')
        ->and($installs[1])->toContain('/home/shopowner/shop/.panel/migration/6f1c2a34-1111-4a2b-9c3d-123456789abc.json');

    smCall('GET', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc')
        ->assertOk()
        ->assertJsonPath('data.dump.status', 'ready')
        ->assertJsonPath('data.dump.sha256', hash('sha256', "-- dump\nCREATE TABLE wp_posts (id int);\n"))
        ->assertJsonPath('data.dump.frozen', false);

    // The working copy does not outlive the dump.
    expect(is_dir(storage_path('app/site-migrations/6f1c2a34-1111-4a2b-9c3d-123456789abc')))->toBeFalse();
});

it('marks a dump made in maintenance as frozen, and MariaDB without MySQL-only options', function () {
    $site = smSite();
    smDatabase($site, 'mariadb');
    smAuthorize($site)->assertCreated();
    $site->forceFill(['disabled_at' => now()])->save();

    smCall('POST', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc/dump')->assertStatus(202);

    expect(SourceMoveFake::ran('mariadb-dump')[0])->not->toContain('--set-gtid-purged=OFF');
    smCall('GET', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc')->assertJsonPath('data.dump.frozen', true);
});

it('reports a failed dump with a clear code', function () {
    $site = smSite();
    smDatabase($site, 'mariadb');
    smAuthorize($site)->assertCreated();

    Process::fake(fn ($process) => in_array('mariadb-dump', (array) $process->command, true)
        ? Process::result(errorOutput: "mariadb-dump: Got error: 2002: Can't connect", exitCode: 2)
        : Process::result());

    smCall('POST', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc/dump')->assertStatus(202);

    smCall('GET', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc')
        ->assertJsonPath('data.dump.status', 'failed')
        ->assertJsonPath('data.error.code', 'dump_failed')
        ->assertJsonPath('data.error.message', 'The database couldn\'t be exported on the source server. Check that the database server is running, then try again.');
});

// ── Maintenance and revoke ──────────────────────────────────────────────────

it('puts the site into maintenance for the cutover and back out on revoke', function () {
    $provisioner = Mockery::mock(ApplicationProvisioner::class);
    $provisioner->shouldReceive('disable')->once()->andReturnUsing(fn ($app) => $app->forceFill(['disabled_at' => now()])->save());
    $provisioner->shouldReceive('enable')->once()->andReturnUsing(fn ($app) => $app->forceFill(['disabled_at' => null])->save());
    app()->instance(ApplicationProvisioner::class, $provisioner);

    $site = smSite();
    smAuthorize($site)->assertCreated();

    smCall('POST', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc/maintenance', ['enabled' => true])
        ->assertOk()
        ->assertJsonPath('data.maintenance.enabled_by_migration', true)
        ->assertJsonPath('data.maintenance.site_disabled', true);

    smCall('DELETE', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc')->assertOk();

    expect($site->fresh()->disabled_at)->toBeNull();
    // The dump files go with the grant.
    expect(collect(SourceMoveFake::ran('rm'))->flatten()->implode(' '))->toContain('.panel/migration/6f1c2a34-1111-4a2b-9c3d-123456789abc.sql');
});

it('drops a frozen dump when maintenance goes off, so a cutover cannot lose what the live site wrote since', function () {
    $provisioner = Mockery::mock(ApplicationProvisioner::class);
    $provisioner->shouldReceive('disable')->once()->andReturnUsing(fn ($app) => $app->forceFill(['disabled_at' => now()])->save());
    $provisioner->shouldReceive('enable')->once()->andReturnUsing(fn ($app) => $app->forceFill(['disabled_at' => null])->save());
    app()->instance(ApplicationProvisioner::class, $provisioner);

    $site = smSite();
    smDatabase($site, 'mysql');
    smAuthorize($site)->assertCreated();
    $id = '6f1c2a34-1111-4a2b-9c3d-123456789abc';

    smCall('POST', "source/{$id}/maintenance", ['enabled' => true])->assertOk();
    smCall('POST', "source/{$id}/dump")->assertStatus(202);
    smCall('GET', "source/{$id}")->assertJsonPath('data.dump.status', 'ready')->assertJsonPath('data.dump.frozen', true);
    SourceMoveFake::$commands = [];

    smCall('POST', "source/{$id}/maintenance", ['enabled' => false])
        ->assertOk()
        ->assertJsonPath('data.maintenance.site_disabled', false)
        ->assertJsonPath('data.dump.frozen', false);

    expect(collect(SourceMoveFake::ran('rm'))->flatten()->implode(' '))
        ->toContain(".panel/migration/{$id}.json")
        ->toContain(".panel/migration/{$id}.sql")
        ->toContain(".panel/migration/{$id}.key");
    // The access itself stays: a new freeze and dump can follow.
    expect(SiteMigration::where('uuid', $id)->value('status'))->toBe('authorized');
});

it('never re-enables a site its owner had disabled', function () {
    $provisioner = Mockery::mock(ApplicationProvisioner::class);
    $provisioner->shouldNotReceive('disable');
    $provisioner->shouldNotReceive('enable');
    app()->instance(ApplicationProvisioner::class, $provisioner);

    $site = smSite(['disabled_at' => now()]);
    smAuthorize($site)->assertCreated();

    smCall('POST', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc/maintenance', ['enabled' => true])
        ->assertOk()->assertJsonPath('data.maintenance.enabled_by_migration', false);
    smCall('DELETE', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc')->assertOk();

    expect($site->fresh()->disabled_at)->not->toBeNull();
});

it('refuses to dump or freeze after the access was revoked or expired', function () {
    $site = smSite();
    smAuthorize($site)->assertCreated();
    smCall('DELETE', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc')->assertOk();

    smCall('POST', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc/dump')->assertStatus(409)->assertJsonPath('code', 'access_revoked');
    smCall('POST', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc/maintenance', ['enabled' => true])->assertStatus(409);
    // Revoking again is the same answer.
    smCall('DELETE', 'source/6f1c2a34-1111-4a2b-9c3d-123456789abc')->assertOk()->assertJsonPath('data.status', 'revoked');
});

it('revokes expired grants on schedule and leaves live ones', function () {
    $site = smSite();
    smAuthorize($site, ['expires_in_minutes' => 30])->assertCreated();
    smAuthorize($site, ['migration_id' => '7f1c2a34-1111-4a2b-9c3d-123456789abc', 'expires_in_minutes' => 600])->assertCreated();

    $this->travel(31)->minutes();
    $this->artisan('migrations:expire-access')->assertSuccessful();

    expect(SiteMigration::where('uuid', '6f1c2a34-1111-4a2b-9c3d-123456789abc')->value('status'))->toBe('revoked')
        ->and(SiteMigration::where('uuid', '7f1c2a34-1111-4a2b-9c3d-123456789abc')->value('status'))->toBe('authorized');

    $file = SourceMoveFake::$authorizedKeys['/home/shopowner/.ssh/authorized_keys'];
    expect($file)->not->toContain('6f1c2a34-1111-4a2b-9c3d-123456789abc')->toContain('7f1c2a34-1111-4a2b-9c3d-123456789abc');
});

it('removes only its own block from authorized_keys', function () {
    $keys = app(MigrationAuthorizedKeys::class);
    $file = "a\n".MigrationAuthorizedKeys::begin('x')."\nkey x\n".MigrationAuthorizedKeys::end('x')."\n".MigrationAuthorizedKeys::begin('y')."\nkey y\n".MigrationAuthorizedKeys::end('y')."\nb\n";

    expect($keys->without($file, 'x'))->toBe("a\n".MigrationAuthorizedKeys::begin('y')."\nkey y\n".MigrationAuthorizedKeys::end('y')."\nb\n");
});

// ── PHP settings and certificate ────────────────────────────────────────────

const SM_ID = '6f1c2a34-1111-4a2b-9c3d-123456789abc';
const SM_FULLCHAIN = '/etc/letsencrypt/live/shop/fullchain.pem';
const SM_PRIVKEY = '/etc/letsencrypt/live/shop/privkey.pem';

/** A site with PHP settings the owner changed and a live Let's Encrypt certificate. */
function smSiteWithExtras(int $days = 60): array
{
    $site = smSite();
    ApplicationPhpSettings::create([
        'application_id' => $site->id,
        'memory_limit' => '512M', 'upload_max_filesize' => '64M', 'post_max_size' => '64M',
        'max_execution_time' => 120, 'php_timezone' => 'Europe/Berlin',
        'open_basedir_paths' => '/home/shopowner/shop:/tmp',
        // Sized for this server's memory: never carried.
        'pm_max_children' => 7,
    ]);

    $pair = TestCertificates::pair('shop.example.com', $days);
    Certificate::create([
        'application_id' => $site->id, 'type' => 'letsencrypt', 'status' => 'active',
        'domains' => ['shop.example.com'], 'certificate_path' => SM_FULLCHAIN, 'private_key_path' => SM_PRIVKEY,
        'chain_path' => '/etc/letsencrypt/live/shop/chain.pem', 'force_https' => true,
        'expires_at' => now()->addDays($days),
    ]);
    SourceMoveFake::$files[SM_FULLCHAIN] = $pair['certificate'];

    return [$site, $pair];
}

function smMetaWritten(): array
{
    return json_decode(SourceMoveFake::$installed['/home/shopowner/shop/.panel/migration/'.SM_ID.'.json'], true);
}

it('reports the PHP settings the owner set and what certificate would be copied, never a key', function () {
    [$site, $pair] = smSiteWithExtras();

    $response = smCall('GET', "source/sites/{$site->id}")
        ->assertOk()
        ->assertJsonPath('data.php_settings', [
            'memory_limit' => '512M', 'upload_max_filesize' => '64M', 'post_max_size' => '64M',
            'max_execution_time' => 120, 'php_timezone' => 'Europe/Berlin',
            // Stored as the row says (the column defaults to off): that is what is in force.
            'open_basedir_enabled' => false, 'open_basedir_paths' => '/home/shopowner/shop:/tmp',
        ])
        ->assertJsonPath('data.ssl.type', 'letsencrypt')
        ->assertJsonPath('data.ssl.domain', 'shop.example.com')
        ->assertJsonPath('data.ssl.names', ['shop.example.com'])
        ->assertJsonPath('data.ssl.expired', false)
        ->assertJsonPath('data.ssl.force_https', true);

    expect(json_encode($response->json()))->not->toContain('PRIVATE KEY')->not->toContain('privkey');
});

it('reports no certificate and no settings for a site that has neither', function () {
    $site = smSite();

    smCall('GET', "source/sites/{$site->id}")->assertOk()->assertJsonPath('data.php_settings', [])->assertJsonPath('data.ssl', null);
});

it('exports the certificate next to the dump with its protection, copying the key root to root', function () {
    [$site, $pair] = smSiteWithExtras();
    smDatabase($site, 'mariadb');
    smAuthorize($site)->assertCreated();

    smCall('POST', 'source/'.SM_ID.'/dump')->assertStatus(202);

    $directory = '/home/shopowner/shop/.panel/migration/';
    $install = fn (string $to) => collect(SourceMoveFake::ran('install'))->first(fn ($cmd) => end($cmd) === $to);

    // Same protection as the dump: root-owned, readable by the site owner's group only.
    expect($install($directory.SM_ID.'.crt'))->toContain('-o', 'root', '-g', 'shopowner', '-m', '0640')
        ->and($install($directory.SM_ID.'.key'))->toContain('-o', 'root', '-g', 'shopowner', '-m', '0640', SM_PRIVKEY)
        ->and(SourceMoveFake::$installed[$directory.SM_ID.'.crt'])->toBe($pair['certificate'])
        ->and(SourceMoveFake::$installed[$directory.SM_ID.'.key'])->toBe('from:'.SM_PRIVKEY);

    // The key is never read by the panel here.
    expect(collect(SourceMoveFake::ran('cat'))->flatten()->all())->not->toContain(SM_PRIVKEY);

    $meta = smMetaWritten();
    expect($meta['ssl'])->toMatchArray([
        'status' => 'exported', 'type' => 'letsencrypt', 'names' => ['shop.example.com'], 'force_https' => true,
        'sha256' => hash('sha256', $pair['certificate']),
        'serial' => strtoupper(openssl_x509_parse($pair['certificate'])['serialNumberHex']),
    ])
        ->and($meta['php_settings'])->toMatchArray(['memory_limit' => '512M', 'max_execution_time' => 120])
        ->and($meta['php_settings'])->not->toHaveKey('pm_max_children')
        ->and($meta['paths'])->toBe(['root' => '/home/shopowner/shop', 'home' => '/home/shopowner'])
        ->and(json_encode($meta))->not->toContain('PRIVATE KEY');

    // The working copy of the certificate does not outlive the dump.
    expect(is_dir(storage_path('app/site-migrations/'.SM_ID)))->toBeFalse();
});

it('does not export an expired certificate, and says so in the facts', function () {
    // OpenSSL will not sign an already-expired certificate: make a one-day one and wait.
    [$site] = smSiteWithExtras(days: 1);
    $this->travel(2)->days();
    smAuthorize($site)->assertCreated();

    smCall('POST', 'source/'.SM_ID.'/dump')->assertStatus(202);

    expect(smMetaWritten()['ssl']['status'])->toBe('expired')
        ->and(array_keys(SourceMoveFake::$installed))->not->toContain('/home/shopowner/shop/.panel/migration/'.SM_ID.'.key');
});

it('says the certificate is unreadable when its files cannot be read', function () {
    [$site] = smSiteWithExtras();
    SourceMoveFake::$files = [];
    smAuthorize($site)->assertCreated();

    smCall('POST', 'source/'.SM_ID.'/dump')->assertStatus(202);

    expect(smMetaWritten()['ssl']['status'])->toBe('unreadable')
        ->and(array_keys(SourceMoveFake::$installed))->not->toContain('/home/shopowner/shop/.panel/migration/'.SM_ID.'.key');
});

it('removes the certificate and its key with the dump on revoke and at expiry', function (string $how) {
    [$site] = smSiteWithExtras();
    smAuthorize($site, ['expires_in_minutes' => 30])->assertCreated();
    smCall('POST', 'source/'.SM_ID.'/dump')->assertStatus(202);
    SourceMoveFake::$commands = [];

    if ($how === 'revoke') {
        smCall('DELETE', 'source/'.SM_ID)->assertOk();
    } else {
        $this->travel(31)->minutes();
        $this->artisan('migrations:expire-access')->assertSuccessful();
    }

    $removed = collect(SourceMoveFake::ran('rm'))->flatten()->all();
    expect($removed)->toContain('/home/shopowner/shop/.panel/migration/'.SM_ID.'.key', '/home/shopowner/shop/.panel/migration/'.SM_ID.'.crt');
})->with(['revoke', 'expiry']);

// ── Cron jobs and workers ─────────────────────────────────────────────────────

it('lists this site\'s cron jobs and workers in its facts and the facts file, and changes none of them', function () {
    $site = smSite();
    $other = smSite(['name' => 'Other', 'slug' => 'other', 'domain' => 'other.example.com']);
    Cronjob::create(['name' => 'wp-cron', 'slug' => 'wp-cron', 'username' => 'shopowner', 'system_user_id' => $site->system_user_id, 'application_id' => $site->id, 'application_owned' => true, 'command' => '/usr/bin/php8.3 /home/shopowner/shop/public_html/wp-cron.php', 'expression' => '* * * * *', 'active' => true]);
    Cronjob::create(['name' => 'as root', 'slug' => 'as-root', 'username' => 'root', 'application_id' => $site->id, 'command' => 'true', 'expression' => '0 * * * *', 'active' => false]);
    Cronjob::create(['name' => 'not this site', 'slug' => 'not-this-site', 'username' => 'shopowner', 'application_id' => $other->id, 'command' => 'true', 'expression' => '0 * * * *']);
    Worker::create(['application_id' => $site->id, 'name' => 'queue', 'command' => 'php8.3 artisan queue:work', 'kind' => 'queue', 'processes' => 2, 'enabled' => true, 'directory' => '/home/shopowner/shop/public_html']);
    Worker::create(['application_id' => $other->id, 'name' => 'other queue', 'command' => 'php artisan queue:work']);

    $facts = smCall('GET', "source/sites/{$site->id}")->assertOk()->json('data');

    expect(array_column($facts['cron_jobs'], 'name'))->toBe(['as root', 'wp-cron'])
        ->and($facts['cron_jobs'][1])->toBe([
            'name' => 'wp-cron', 'expression' => '* * * * *', 'command' => '/usr/bin/php8.3 /home/shopowner/shop/public_html/wp-cron.php',
            'user' => 'shopowner', 'runs_as_site_user' => true, 'active' => true, 'application_owned' => true,
        ])
        ->and($facts['cron_jobs'][0])->toMatchArray(['user' => 'root', 'runs_as_site_user' => false, 'active' => false])
        ->and(array_column($facts['workers'], 'name'))->toBe(['queue'])
        ->and($facts['workers'][0])->toMatchArray(['command' => 'php8.3 artisan queue:work', 'kind' => 'queue', 'processes' => 2, 'enabled' => true, 'user' => 'shopowner', 'runs_as_site_user' => true, 'directory' => '/home/shopowner/shop/public_html']);

    smAuthorize($site)->assertCreated();
    $before = [Cronjob::orderBy('id')->get()->toArray(), Worker::orderBy('id')->get()->toArray()];
    smCall('POST', 'source/'.SM_ID.'/dump')->assertStatus(202);

    $meta = smMetaWritten();
    expect($meta['php_version'])->toBe('8.3')
        ->and($meta['cron_jobs'])->toBe($facts['cron_jobs'])
        ->and($meta['workers'])->toBe($facts['workers'])
        // The source's own keep running: the move never touches them.
        ->and([Cronjob::orderBy('id')->get()->toArray(), Worker::orderBy('id')->get()->toArray()])->toBe($before)
        ->and(collect(SourceMoveFake::$commands)->flatten()->implode(' '))->not->toContain('supervisorctl')->not->toContain('/etc/cron.d');
});

it('says in the facts whether the site owner can log in over SSH, and why not', function () {
    $site = smSite();

    smCall('GET', "source/sites/{$site->id}")->assertOk()->assertJsonPath('data.ssh_login', ['ok' => true, 'user' => 'shopowner']);

    // Asked for an outside address: no target is known yet.
    expect(collect(SourceMoveFake::ran('sshd'))->flatten()->implode(' '))->toContain('addr='.SourceFacts::OUTSIDE_ADDRESS);

    SourceMoveFake::$shell = '/usr/sbin/nologin';
    smCall('GET', "source/sites/{$site->id}")->assertOk()
        ->assertJsonPath('data.ssh_login.ok', false)
        ->assertJsonPath('data.ssh_login.code', 'source_shell_disabled')
        ->assertJsonPath('data.ssh_login.params', ['user' => 'shopowner', 'shell' => '/usr/sbin/nologin']);
});

// ── Web server moves ─────────────────────────────────────────────

it('lists the .htaccess files with rules of their own and a hand-edited vhost, in the facts and the facts file', function () {
    $site = smSite();
    SourceMoveFake::$files['/home/shopowner/shop/public_html/.htaccess'] = "Redirect 301 /old-page /new-page\nHeader set X-Test 1\n# BEGIN WordPress\nRewriteEngine On\nRewriteRule . /index.php [L]\n# END WordPress\n";
    SourceMoveFake::$files['/home/shopowner/shop/public_html/wp-content/.htaccess'] = "# BEGIN WordPress\nRewriteEngine On\n# END WordPress\n";
    SourceMoveFake::$files['/home/shopowner/shop/public_html/private/.htaccess'] = "Require all denied\n";
    WebConfiguration::create(['application_id' => $site->id, 'mode' => WebConfiguration::CUSTOM]);
    WebConfigurationRevision::create(['application_id' => $site->id, 'source' => 'user', 'mode' => 'custom', 'files' => ['/etc/nginx/sites-available/shop.conf' => 'server {}'], 'checksum' => str_repeat('a', 64), 'web_server' => 'nginx']);

    $facts = smCall('GET', "source/sites/{$site->id}")->assertOk()->json('data');

    expect($facts['htaccess'])->toBe([
        ['path' => 'public_html/.htaccess', 'rules' => ['redirects', 'headers'], 'lines' => 2],
        ['path' => 'public_html/private/.htaccess', 'rules' => ['access'], 'lines' => 1],
    ])
        ->and($facts['web_config'])->toBe(['custom' => true, 'files' => ['/etc/nginx/sites-available/shop.conf']])
        ->and($facts)->toHaveKey('stack');

    // Read as the site's owner, found without following links.
    $find = collect(SourceMoveFake::ran('find'))->first(fn ($cmd) => in_array('.htaccess', $cmd, true));
    expect($find)->toContain('-P', '/home/shopowner/shop/public_html', '-type', 'f');
    // Each file is read as the site's owner, never as root.
    Process::assertRan(fn ($process) => in_array('cat', (array) $process->command, true) && end($process->command) === '/home/shopowner/shop/public_html/.htaccess'
        && in_array('runuser', (array) $process->command, true) && in_array('shopowner', (array) $process->command, true));
    Process::assertNotRan(fn ($process) => is_array($process->command) && in_array('cat', $process->command, true) && str_ends_with((string) end($process->command), '/.htaccess') && ! in_array('runuser', $process->command, true));

    smAuthorize($site)->assertCreated();
    smCall('POST', 'source/'.SM_ID.'/dump')->assertStatus(202);
    $meta = smMetaWritten();
    expect($meta['htaccess'])->toBe($facts['htaccess'])
        ->and($meta['web_config'])->toBe($facts['web_config'])
        ->and($meta)->toHaveKey('web_server');
});
