<?php

use App\Jobs\RunSiteMigration;
use App\Models\Application;
use App\Models\Database;
use App\Models\ServerCapability;
use App\Models\SiteMigration;
use App\Models\SystemUser;
use App\Models\User;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\Backups\Storage\LocalBackupFolder;
use App\Services\Server\CentralTokenManager;
use App\Services\Server\Migrations\ConfigFixups;
use App\Services\Server\Migrations\DumpRewriter;
use App\Services\Server\Migrations\MigrationTarget;
use App\Services\Server\Migrations\TransferChannel;
use App\Services\Server\Php\PhpVersionManager;
use App\Services\Server\ServerOpsResult;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Process;

/**
 * Site migration, TARGET end (routes/api/server/central-migrations.php).
 *
 * Faked at the process boundary, with the provisioner's server work mocked (its own tests cover
 * it). What is pinned: create re-runs every check and makes exactly the site, user and database
 * asked for; the transfer pins the host key and maps ownership; the copy is checksum-verified
 * before anything is changed on purpose; the database is imported as the site's own user after
 * being adapted; credentials and URLs are rewritten; cancel removes what the target made and
 * nothing else; every failure has a code and a message.
 */
class TargetMoveFake
{
    /** @var list<string> engines dpkg reports installed */
    public static array $installed = ['mariadb'];

    public static string $version = '10.11.6-MariaDB-0ubuntu0.24.04.1';

    /** @var array<string, mixed>|null the source's facts file; null = not there */
    public static ?array $meta = null;

    public static string $dump = "CREATE TABLE `wp_options` (id int) COLLATE=utf8mb4_0900_ai_ci;\nINSERT INTO wp_options VALUES (1);\n";

    public static ?string $listError = null;

    public static ?string $filesError = null;

    public static string $verifyOutput = '';

    public static string $wpConfig = "<?php\ndefine( 'DB_NAME', 'old_db' );\ndefine( 'DB_USER', 'old_user' );\ndefine( 'DB_PASSWORD', 'old-secret' );\ndefine( 'DB_HOST', 'localhost' );\ndefine( 'WP_MEMORY_LIMIT', '256M' );\n";

    /** @var array<string, string> path => contents written as the site user */
    public static array $written = [];

    /** @var list<array<int, string>> */
    public static array $commands = [];

    /** @var list<string> */
    public static array $imported = [];

    /** @var list<string> */
    public static array $sql = [];

    public static string $ps = '';

    public static bool $wpCli = true;

    public static function reset(): void
    {
        self::$installed = ['mariadb'];
        self::$version = '10.11.6-MariaDB-0ubuntu0.24.04.1';
        self::$meta = null;
        self::$listError = null;
        self::$filesError = null;
        self::$verifyOutput = '';
        self::$written = [];
        self::$commands = [];
        self::$imported = [];
        self::$sql = [];
        self::$ps = '';
        self::$wpCli = true;
    }

    /** @return list<array<int, string>> */
    public static function ran(string $binary): array
    {
        return array_values(array_filter(self::$commands, fn (array $cmd) => ($cmd[0] ?? '') === $binary));
    }
}

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    User::factory()->admin()->create();
    $this->token = app(CentralTokenManager::class)->enable()['central_token'];

    ServerCapability::create([
        'stack' => 'lemp', 'web_server' => 'nginx', 'capabilities' => ['php' => true],
        'source' => 'installer', 'verified_at' => now(),
    ]);

    TargetMoveFake::reset();

    $versions = Mockery::mock(PhpVersionManager::class);
    $versions->shouldReceive('versions')->andReturn(['8.4', '8.3'])->byDefault();
    app()->instance(PhpVersionManager::class, $versions);

    $folder = Mockery::mock(LocalBackupFolder::class);
    $folder->shouldReceive('space')->andReturn(['free' => 50 * 1024 ** 3, 'total' => 100 * 1024 ** 3])->byDefault();
    $folder->shouldReceive('sameDisk')->andReturn(true)->byDefault();
    app()->instance(LocalBackupFolder::class, $folder);

    // The server work of provisioning has its own tests; here only whether it is asked.
    $this->provisioner = $this->partialMock(ApplicationProvisioner::class, function ($mock) {
        $mock->shouldReceive('provision')->andReturn([])->byDefault();
        $mock->shouldReceive('deprovision')->andReturnNull()->byDefault();
    });

    Process::fake(fn ($process) => smTargetAnswer($process));
});

function smTargetAnswer($process)
{
    $cmd = (array) $process->command;

    if (($cmd[0] ?? null) === 'sudo') {
        $cmd = array_slice($cmd, 2);
    }

    if (($cmd[0] ?? null) === 'runuser') {
        $cmd = array_slice($cmd, 4);
    }

    TargetMoveFake::$commands[] = $cmd;
    $bin = $cmd[0] ?? '';

    if ($bin === 'dpkg-query') {
        $package = (string) end($cmd);
        $engine = str_contains($package, 'mariadb') ? 'mariadb' : (str_contains($package, 'mysql') ? 'mysql' : null);

        return $engine !== null && in_array($engine, TargetMoveFake::$installed, true)
            ? Process::result(output: 'install ok installed')
            : Process::result(exitCode: 1);
    }

    if ($bin === 'getent') {
        return Process::result(exitCode: 2);
    }

    if (in_array($bin, ['mysql', 'mariadb'], true)) {
        $input = $process->input;
        $sql = is_resource($input) ? stream_get_contents($input) : (string) $input;

        if (in_array('--binary-mode', $cmd, true)) {
            TargetMoveFake::$imported[] = $sql;

            return Process::result();
        }

        TargetMoveFake::$sql[] = $sql;

        return match (true) {
            str_contains($sql, 'SELECT VERSION()') => Process::result(output: TargetMoveFake::$version),
            (bool) preg_match('/schema_name = /', $sql) => Process::result(output: 'db_free'),
            (bool) preg_match('/mysql\.user WHERE user = /', $sql) => Process::result(output: 'user_free'),
            default => Process::result(),
        };
    }

    if ($bin === 'rsync') {
        $last = (string) end($cmd);
        $remote = (string) $cmd[count($cmd) - 2];

        if (in_array('--list-only', $cmd, true)) {
            return TargetMoveFake::$listError === null
                ? Process::result(output: 'drwxr-x--- 4,096 2026/12/14 10:00:00 public_html')
                : Process::result(errorOutput: TargetMoveFake::$listError, exitCode: 255);
        }

        if (str_ends_with($remote, '.json')) {
            if (TargetMoveFake::$meta === null) {
                return Process::result(errorOutput: 'rsync: [sender] change_dir "/.panel/migration" failed: No such file or directory (2)', exitCode: 23);
            }

            file_put_contents($last, json_encode(TargetMoveFake::$meta));

            return Process::result();
        }

        if (str_ends_with($remote, '.sql')) {
            file_put_contents($last, TargetMoveFake::$dump);

            return Process::result();
        }

        if (in_array('--dry-run', $cmd, true)) {
            return Process::result(output: TargetMoveFake::$verifyOutput);
        }

        return TargetMoveFake::$filesError === null
            ? Process::result()
            : Process::result(errorOutput: TargetMoveFake::$filesError, exitCode: 20);
    }

    if ($bin === 'cat') {
        if (str_ends_with($cmd[1], 'wp-config.php')) {
            return Process::result(output: TargetMoveFake::$written[$cmd[1]] ?? TargetMoveFake::$wpConfig);
        }

        if (array_key_exists($cmd[1], TargetMoveFake::$written)) {
            return Process::result(output: TargetMoveFake::$written[$cmd[1]]);
        }

        return Process::result(errorOutput: "cat: {$cmd[1]}: No such file or directory", exitCode: 1);
    }

    if ($bin === 'tee') {
        TargetMoveFake::$written[$cmd[1]] = (string) $process->input;

        return Process::result(output: (string) $process->input);
    }

    if ($bin === 'test' && str_ends_with((string) end($cmd), '/wp')) {
        return Process::result(exitCode: TargetMoveFake::$wpCli ? 0 : 1);
    }

    if ($bin === 'ps') {
        return Process::result(output: TargetMoveFake::$ps);
    }

    return Process::result();
}

function smBody(array $overrides = []): array
{
    return array_replace_recursive([
        'site_type' => 'wordpress',
        'web_server' => 'nginx',
        'php_version' => '8.3',
        'name' => 'shop',
        'domain' => 'shop.test.example.com',
        'aliases' => ['www.shop.test.example.com'],
        'system_user' => ['mode' => 'new', 'username' => 'shop'],
        'database' => ['engine' => 'mysql', 'version' => '8.0', 'name' => 'shop_db', 'user' => 'shop_user'],
        'size_bytes' => ['files' => 1000, 'database' => 1000],
        'source' => ['host' => '198.51.100.20', 'domain' => 'shop.example.com'],
    ], $overrides);
}

function smTarget(string $method, string $uri, array $body = [])
{
    return test()->json($method, '/api/central/migrations'.$uri, $body, ['Authorization' => 'Bearer '.test()->token]);
}

function smConnectBody(array $overrides = []): array
{
    return array_merge([
        'host' => '198.51.100.20',
        'ssh_port' => 22,
        'ssh_user' => 'shopowner',
        'host_keys' => ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKeyEd25519xxxxxxxxxxxxxxxxxxxxxxxxx'],
        'files_path' => 'public_html/',
        'dump_path' => '.panel/migration/x.sql',
        'meta_path' => '.panel/migration/x.json',
    ], $overrides);
}

function smMeta(SiteMigration $migration, array $overrides = []): array
{
    return array_replace_recursive([
        'migration_id' => $migration->uuid,
        'frozen' => false,
        'database' => [
            'engine' => 'mysql', 'version' => '8.0.40', 'name' => 'old_db',
            'users' => [['username' => 'old_user', 'password' => 'old-secret']],
            'sha256' => hash('sha256', TargetMoveFake::$dump),
        ],
    ], $overrides);
}

/** A migration created and connected, ready to sync. */
function smConnected(array $body = []): SiteMigration
{
    $id = smTarget('POST', '', smBody($body))->assertStatus(202)->json('data.id');
    smTarget('POST', "/{$id}/connect", smConnectBody())->assertOk();

    return SiteMigration::where('uuid', $id)->firstOrFail();
}

// ── Access ──────────────────────────────────────────────────────────────────

it('is not there for anyone but Central', function () {
    $admin = User::where('is_admin', true)->first();
    $id = '6f1c2a34-1111-4a2b-9c3d-123456789abc';

    foreach ([['POST', ''], ['GET', "/{$id}"], ['POST', "/{$id}/connect"], ['POST', "/{$id}/sync"], ['POST', "/{$id}/cutover"], ['POST', "/{$id}/cancel"]] as [$method, $uri]) {
        $this->json($method, '/api/central/migrations'.$uri)->assertUnauthorized();
        $this->actingAs($admin)->json($method, '/api/central/migrations'.$uri)->assertNotFound();
        auth()->forgetGuards();
    }
});

// ── Create ──────────────────────────────────────────────────────────────────

it('creates the site, a new system user and the database in the other MySQL flavour', function () {
    $response = smTarget('POST', '', smBody())
        ->assertStatus(202)
        ->assertJsonPath('data.status', 'created')
        ->assertJsonPath('data.created_system_user', true)
        ->assertJsonMissingPath('data.private_key');

    expect($response->json('data.public_key'))->toStartWith('ssh-ed25519 ');

    $migration = SiteMigration::firstOrFail();
    $site = $migration->application;

    expect($site->name)->toBe('shop')
        ->and($site->slug)->toBe('shop')
        ->and($site->systemUser->username)->toBe('shop')
        ->and($site->domains()->pluck('domain')->sort()->values()->all())->toBe(['shop.test.example.com', 'www.shop.test.example.com'])
        ->and($migration->database->engine)->toBe('mariadb')
        ->and($migration->database->name)->toBe('shop_db')
        ->and($migration->database->users->first()->username)->toBe('shop_user')
        // A new password, never the source's.
        ->and(strlen((string) $migration->database->users->first()->password))->toBe(32)
        ->and($migration->private_key)->toStartWith('-----BEGIN OPENSSH PRIVATE KEY-----');

    $this->provisioner->shouldHaveReceived('provision')->withArgs(fn ($app, $skip) => $app->id === $site->id && $skip === true)->once();
});

it('uses an existing system user only when asked to, and never deletes it', function () {
    $owner = SystemUser::create(['username' => 'deploy', 'home_path' => '/home/deploy']);

    $id = smTarget('POST', '', smBody(['system_user' => ['mode' => 'existing', 'username' => 'deploy']]))
        ->assertStatus(202)->assertJsonPath('data.created_system_user', false)->json('data.id');

    expect(SystemUser::count())->toBe(1);

    smTarget('POST', "/{$id}/cancel")->assertStatus(202);

    expect(SystemUser::find($owner->id))->not->toBeNull();
});

it('creates nothing when a check fails, and says every problem at once', function () {
    SystemUser::create(['username' => 'shop', 'home_path' => '/home/shop']);
    Application::factory()->create(['name' => 'shop', 'slug' => 'shop', 'domain' => 'other.example.com']);

    smTarget('POST', '', smBody())
        ->assertStatus(422)
        ->assertJsonPath('codes.name', 'name_taken')
        ->assertJson(['codes' => ['system_user.username' => 'system_user_taken']]);

    expect(SiteMigration::count())->toBe(0)->and(Application::count())->toBe(1);
});

it('says when neither MySQL nor MariaDB is installed', function () {
    TargetMoveFake::$installed = [];

    smTarget('POST', '', smBody())->assertStatus(422)->assertJsonPath('codes', ['database.engine' => 'db_engine_missing']);
});

it('compares versions only within one flavour', function () {
    TargetMoveFake::$installed = ['mysql'];
    TargetMoveFake::$version = '8.0.40-0ubuntu0.24.04.1';

    // MariaDB 10.11 → MySQL 8.0 is not "older".
    $this->postJson('/api/central/migrations/preflight', smBody(['database' => ['engine' => 'mariadb', 'version' => '10.11']]), ['Authorization' => 'Bearer '.$this->token])
        ->assertOk()
        ->assertJsonFragment(['check' => 'database', 'status' => 'ok', 'detail' => 'MariaDB 10.11 → MySQL 8.0.40 (the dump is adapted on import)']);

    // MySQL 8.4 → MySQL 8.0 is.
    $this->postJson('/api/central/migrations/preflight', smBody(['database' => ['version' => '8.4']]), ['Authorization' => 'Bearer '.$this->token])
        ->assertStatus(422)->assertJsonPath('codes', ['database.version' => 'db_version_older']);
});

it('removes the half-made site when creating it fails', function () {
    $this->provisioner->shouldReceive('provision')->andThrow(new RuntimeException('vhost test failed'));

    smTarget('POST', '', smBody())->assertStatus(202);

    $migration = SiteMigration::firstOrFail();

    expect($migration->status)->toBe('failed')
        ->and($migration->error_code)->toBe('create_failed')
        ->and(Application::count())->toBe(0)
        ->and(SystemUser::count())->toBe(0);

    smTarget('GET', "/{$migration->uuid}")->assertJsonPath('data.error.message', 'The site couldn\'t be set up on this server. Nothing was left behind; check the reference and start again.');
});

// ── Connect ─────────────────────────────────────────────────────────────────

it('pins the source host key and tests the restricted access', function () {
    $migration = smConnected();

    expect($migration->status)->toBe('connected');

    $test = collect(TargetMoveFake::ran('rsync'))->first(fn ($cmd) => in_array('--list-only', $cmd, true));
    $ssh = $test[2];

    expect($ssh)->toContain('StrictHostKeyChecking=yes')
        ->toContain('UserKnownHostsFile='.storage_path('app/site-migrations/'.$migration->uuid.'/known_hosts'))
        ->toContain('GlobalKnownHostsFile=/dev/null')
        ->toContain('IdentitiesOnly=yes')
        ->toContain('BatchMode=yes')
        ->not->toContain('StrictHostKeyChecking=no')
        ->and(end($test))->toBe('shopowner@198.51.100.20:public_html/');

    $knownHosts = file_get_contents(storage_path('app/site-migrations/'.$migration->uuid.'/known_hosts'));
    expect($knownHosts)->toBe("198.51.100.20 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKeyEd25519xxxxxxxxxxxxxxxxxxxxxxxxx\n")
        ->and(substr(sprintf('%o', fileperms(storage_path('app/site-migrations/'.$migration->uuid.'/id_ed25519'))), -4))->toBe('0600');
});

it('pins a non-standard port as [host]:port', function () {
    $id = smTarget('POST', '', smBody())->json('data.id');
    smTarget('POST', "/{$id}/connect", smConnectBody(['ssh_port' => 2222]))->assertOk();

    expect(file_get_contents(storage_path("app/site-migrations/{$id}/known_hosts")))->toStartWith('[198.51.100.20]:2222 ssh-ed25519');
});

it('turns ssh failures into messages a user can act on', function (string $stderr, string $code) {
    $id = smTarget('POST', '', smBody())->json('data.id');
    TargetMoveFake::$listError = $stderr;

    smTarget('POST', "/{$id}/connect", smConnectBody())
        ->assertStatus(422)
        ->assertJsonPath('code', $code)
        ->assertJsonPath('message', __("errors/migration.step.{$code}"));

    expect(SiteMigration::where('uuid', $id)->value('status'))->toBe('created');
})->with([
    'expired or revoked key' => ["shopowner@198.51.100.20: Permission denied (publickey).\r\nrsync: connection unexpectedly closed", 'source_key_refused'],
    'another host key' => ["@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.", 'source_host_key_mismatch'],
    'firewall' => ['ssh: connect to host 198.51.100.20 port 22: Connection timed out', 'source_unreachable'],
    'refused' => ['ssh: connect to host 198.51.100.20 port 22: Connection refused', 'source_unreachable'],
    'gone folder' => ['rsync: [sender] change_dir "/public_html" failed: No such file or directory (2)', 'source_path_missing'],
]);

it('refuses connection details that could reach a shell argument', function (array $body, string $field) {
    $id = smTarget('POST', '', smBody())->json('data.id');

    smTarget('POST', "/{$id}/connect", smConnectBody($body))->assertStatus(422)->assertJsonValidationErrors($field);
})->with([
    'path with ..' => [['files_path' => '../etc/'], 'files_path'],
    'absolute path' => [['dump_path' => '/etc/shadow'], 'dump_path'],
    'path with a space' => [['files_path' => 'public_html -e sh'], 'files_path'],
    'user with options' => [['ssh_user' => '-oProxyCommand=x'], 'ssh_user'],
    'host not an ip' => [['host' => 'example.com;id'], 'host'],
    'host key with a newline' => [['host_keys' => ["ssh-ed25519 AAAA\n* ssh-rsa BBBB"]], 'host_keys.0'],
]);

// ── Sync ────────────────────────────────────────────────────────────────────

it('copies files, imports the adapted dump as the site user and rewrites wp-config and URLs', function () {
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $migration->refresh();
    $database = $migration->database()->with('users')->first();
    $password = (string) $database->users->first()->password;

    expect($migration->status)->toBe('synced')
        ->and($migration->synced_at)->not->toBeNull()
        ->and($migration->application->status->value)->toBe('active');

    // Files: ownership mapped to the new site's user, an exact image, no numeric ids.
    $pull = collect(TargetMoveFake::ran('rsync'))->first(fn ($cmd) => end($cmd) === $migration->application->publicHtmlPath().'/');
    expect($pull)->toContain('-rlptog', '--delete', '--chown=shop:shop')->not->toContain('--numeric-ids');

    // Imported as the site's own user, MySQL's collation mapped for MariaDB.
    expect(TargetMoveFake::$imported)->toHaveCount(1)
        ->and(TargetMoveFake::$imported[0])->toContain('utf8mb4_unicode_520_ci')->not->toContain('0900');
    expect(collect(TargetMoveFake::$sql)->implode("\n"))->toContain('DROP DATABASE')->toContain('CREATE DATABASE');

    // wp-config: the three defines, everything else kept.
    $config = TargetMoveFake::$written[$migration->application->documentRoot().'/wp-config.php'];
    expect($config)->toContain("define( 'DB_NAME', 'shop_db' );")
        ->toContain("define( 'DB_USER', 'shop_user' );")
        ->toContain("define( 'DB_PASSWORD', '".$password."' );")
        ->toContain("define( 'WP_MEMORY_LIMIT', '256M' );")
        ->not->toContain('old-secret');

    // URLs: the source's domain to the test domain, serialized-safe, as the site user.
    $replaces = collect(TargetMoveFake::$commands)->filter(fn ($cmd) => in_array('search-replace', $cmd, true));
    expect($replaces->first(fn ($cmd) => in_array('https://shop.example.com', $cmd, true)))->toContain('http://shop.test.example.com', '--precise', '--recurse-objects', '--skip-columns=guid');

    smTarget('GET', "/{$migration->uuid}")
        ->assertJsonPath('data.status', 'synced')
        ->assertJsonPath('data.warnings.0.code', 'credentials_rewritten');

    // The pulled dump does not stay on disk between passes.
    expect(file_exists(storage_path("app/site-migrations/{$migration->uuid}/db.sql")))->toBeFalse();
});

it('fetches wp-cli first on a server that never installed WordPress itself', function () {
    TargetMoveFake::$wpCli = false;
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $download = collect(TargetMoveFake::$commands)->search(fn ($cmd) => $cmd[0] === 'curl' && in_array('--fail', $cmd, true));
    $replace = collect(TargetMoveFake::$commands)->search(fn ($cmd) => in_array('search-replace', $cmd, true));

    expect($migration->fresh()->status)->toBe('synced')
        ->and($download)->not->toBeFalse()
        ->and($download)->toBeLessThan($replace);
});

it('asks for a dump when the source has not made one', function () {
    $migration = smConnected();

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    smTarget('GET', "/{$migration->uuid}")
        ->assertJsonPath('data.status', 'failed')
        ->assertJsonPath('data.error.code', 'source_dump_missing')
        ->assertJsonPath('data.error.message', 'The source server hasn\'t exported the database for this migration yet. Ask the source for a dump first, then try again.');
});

it('refuses a dump whose checksum does not match the source', function () {
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration, ['database' => ['sha256' => str_repeat('0', 64)]]);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    expect($migration->fresh()->error_code)->toBe('dump_checksum_mismatch')
        ->and(TargetMoveFake::$imported)->toBe([]);
});

it('refuses facts that belong to another migration', function () {
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration, ['migration_id' => 'someone-else']);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    expect($migration->fresh()->error_code)->toBe('source_dump_unreadable');
});

it('can retry a failed sync, and not two at once', function () {
    $migration = smConnected();
    TargetMoveFake::$filesError = 'rsync error: some files could not be transferred';
    TargetMoveFake::$meta = smMeta($migration);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    expect($migration->fresh()->status)->toBe('failed');

    TargetMoveFake::$filesError = null;
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    expect($migration->fresh()->status)->toBe('synced');

    $migration->fresh()->update(['status' => 'syncing']);
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(409)->assertJsonPath('code', 'wrong_state');
});

it('rewrites a plain PHP site\'s config files that hold the old password, and warns when none does', function () {
    $migration = smConnected(['site_type' => 'php']);
    TargetMoveFake::$meta = smMeta($migration);
    $config = $migration->application->codePath().'/config.php';
    TargetMoveFake::$written[$config] = "<?php \$db = new mysqli('localhost', 'old_user', 'old-secret', 'old_db'); // old_db stays in comments";

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $password = (string) $migration->fresh()->database->users->first()->password;
    expect(rtrim(TargetMoveFake::$written[$config]))->toBe("<?php \$db = new mysqli('localhost', 'shop_user', '{$password}', 'shop_db'); // old_db stays in comments");

    unset(TargetMoveFake::$written[$config]);
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    smTarget('GET', "/{$migration->uuid}")->assertJsonPath('data.warnings.0.code', 'credentials_not_found');
});

// ── Cutover ─────────────────────────────────────────────────────────────────

it('refuses the final move before a first copy', function () {
    $migration = smConnected();

    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(409)->assertJsonPath('code', 'wrong_state');
});

it('refuses a final move from a dump made while the source was live', function () {
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration);
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    $copies = count(TargetMoveFake::ran('rsync'));

    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    expect($migration->fresh()->error_code)->toBe('source_not_frozen')
        // Stopped before copying a file.
        ->and(count(TargetMoveFake::ran('rsync')))->toBe($copies + 1);
});

it('verifies every file by checksum before changing anything', function () {
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration);
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    TargetMoveFake::$meta = smMeta($migration, ['frozen' => true]);
    TargetMoveFake::$verifyOutput = ">fc.t...... wp-content/uploads/photo.jpg\n.d..t...... wp-content/\n*deleting   old.txt\n";
    TargetMoveFake::$written = [];
    TargetMoveFake::$imported = [];

    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    expect($migration->fresh()->error_code)->toBe('verify_failed')
        ->and($migration->fresh()->error_params)->toBe(['count' => 2])
        ->and(TargetMoveFake::$imported)->toBe([])
        ->and(TargetMoveFake::$written)->toBe([]);

    smTarget('GET', "/{$migration->uuid}")->assertJsonPath('data.error.message', '2 files differ between the source and the copy after the final copy. Nothing was changed on the copy. Try the final move again.');
});

it('completes the move from a frozen source and forgets the key', function () {
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration);
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    TargetMoveFake::$meta = smMeta($migration, ['frozen' => true]);

    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    $migration->refresh();
    expect($migration->status)->toBe('completed')
        ->and($migration->private_key)->toBeNull()
        ->and(is_dir(storage_path("app/site-migrations/{$migration->uuid}")))->toBeFalse()
        ->and(collect(TargetMoveFake::ran('rsync'))->contains(fn ($cmd) => in_array('--checksum', $cmd, true) && in_array('--dry-run', $cmd, true)))->toBeTrue();

    smTarget('GET', "/{$migration->uuid}")->assertJsonPath('data.public_key', null);

    // A finished move is a real site now: cancel does not delete it.
    smTarget('POST', "/{$migration->uuid}/cancel")->assertStatus(409)->assertJsonPath('code', 'already_completed');
    expect(Application::count())->toBe(1);
});

// ── Cancel ──────────────────────────────────────────────────────────────────

it('removes what the target created and nothing else', function () {
    $other = Application::factory()->create(['name' => 'keep', 'slug' => 'keep']);
    $migration = smConnected();

    // The queue runs inline in tests, so the cleanup is already done when the 202 returns.
    smTarget('POST', "/{$migration->uuid}/cancel")->assertStatus(202)->assertJsonPath('data.status', 'cancelled');

    $migration->refresh();
    expect($migration->status)->toBe('cancelled')
        ->and(Application::pluck('id')->all())->toBe([$other->id])
        ->and(Database::count())->toBe(0)
        ->and(SystemUser::where('username', 'shop')->exists())->toBeFalse()
        ->and(is_dir(storage_path("app/site-migrations/{$migration->uuid}")))->toBeFalse();

    $this->provisioner->shouldHaveReceived('deprovision')->withArgs(fn ($app, $removeFiles) => $app->slug === 'shop' && $removeFiles === true)->once();
    expect(collect(TargetMoveFake::$sql)->implode("\n"))->toContain('DROP DATABASE');
    // Nothing went to the source after the cancel.
    expect(collect(TargetMoveFake::ran('rsync'))->count())->toBe(1);
});

it('stops a copy that is running and cleans up when it ends', function () {
    $migration = smConnected();
    $migration->update(['status' => 'syncing', 'step' => 'copying_files']);
    TargetMoveFake::$ps = "    1 /sbin/init\n 4242 rsync -e ssh -F /dev/null -i ".storage_path("app/site-migrations/{$migration->uuid}/id_ed25519")." -p 22\n 4243 rsync -e ssh -i /other/id_ed25519\n";

    smTarget('POST', "/{$migration->uuid}/cancel")->assertStatus(202);

    // The rsync of THIS migration is signalled (found by its key path).
    expect(TargetMoveFake::ran('kill'))->toBe([['kill', '-TERM', '4242']]);

    // The running step then fails on the stopped rsync and sees the cancel.
    (new RunSiteMigration($migration->uuid, 'sync'))->handle(app(MigrationTarget::class));

    expect($migration->fresh()->status)->toBe('cancelled')->and(Application::count())->toBe(0);
});

// ── Units ───────────────────────────────────────────────────────────────────

it('adapts MySQL dumps for MariaDB and MariaDB dumps for MySQL', function () {
    $rewriter = new DumpRewriter;

    expect($rewriter->line("  `t` text COLLATE utf8mb4_0900_ai_ci,\n", 'mysql', 'mariadb'))->toBe("  `t` text COLLATE utf8mb4_unicode_520_ci,\n")
        ->and($rewriter->line(") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;\n", 'mysql', 'mariadb'))->toBe(") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;\n")
        ->and($rewriter->line(") COLLATE=utf8mb4_0900_as_cs;\n", 'mysql', 'mariadb'))->toBe(") COLLATE=utf8mb4_bin;\n")
        ->and($rewriter->line("CREATE TABLE x (a int) /*!80016 DEFAULT ENCRYPTION='N' */;\n", 'mysql', 'mariadb'))->toBe("CREATE TABLE x (a int) ;\n")
        ->and($rewriter->line("/*M!999999\\- enable the sandbox mode */ \n", 'mariadb', 'mysql'))->toBe('')
        ->and($rewriter->line("/*!100616 SET @OLD_NOTE_VERBOSITY=@@NOTE_VERBOSITY, NOTE_VERBOSITY=0 */;\n", 'mariadb', 'mysql'))->toBe('')
        ->and($rewriter->line("/*!40101 SET NAMES utf8mb4 */;\n", 'mariadb', 'mysql'))->toBe("/*!40101 SET NAMES utf8mb4 */;\n")
        ->and($rewriter->line("  `t` text COLLATE utf8mb4_uca1400_ai_ci,\n", 'mariadb', 'mysql'))->toBe("  `t` text COLLATE utf8mb4_0900_ai_ci,\n")
        // Same flavour: collations untouched.
        ->and($rewriter->line("COLLATE=utf8mb4_0900_ai_ci;\n", 'mysql', 'mysql'))->toBe("COLLATE=utf8mb4_0900_ai_ci;\n")
        ->and($rewriter->line("SET @@SESSION.SQL_LOG_BIN= 0;\n", 'mysql', 'mysql'))->toBe('');
});

it('drops DEFINER clauses so the site user owns views, triggers and routines', function () {
    $rewriter = new DumpRewriter;

    expect($rewriter->line("/*!50003 CREATE*/ /*!50017 DEFINER=`root`@`localhost`*/ /*!50003 TRIGGER t BEFORE INSERT ON x FOR EACH ROW SET @a=1 */;;\n", 'mysql', 'mysql'))
        ->toBe("/*!50003 CREATE*/ /*!50003 TRIGGER t BEFORE INSERT ON x FOR EACH ROW SET @a=1 */;;\n")
        ->and($rewriter->line("/*!50013 DEFINER=`old_user`@`%` SQL SECURITY DEFINER */\n", 'mariadb', 'mariadb'))->toBe("/*!50013 SQL SECURITY DEFINER */\n")
        ->and($rewriter->line("CREATE DEFINER=`root`@`localhost` PROCEDURE `p`()\n", 'mysql', 'mysql'))->toBe("CREATE PROCEDURE `p`()\n");
});

it('drops a multi-line GTID_PURGED statement', function () {
    $in = tempnam(sys_get_temp_dir(), 'dump');
    $out = $in.'.out';
    file_put_contents($in, "SET @@GLOBAL.GTID_PURGED=/*!80000 '+'*/ 'a:1-5,\nb:1-9';\nCREATE TABLE t (a int);\n");

    (new DumpRewriter)->rewrite($in, $out, 'mysql', 'mysql');

    expect(file_get_contents($out))->toBe("CREATE TABLE t (a int);\n");
    @unlink($in);
    @unlink($out);
});

it('rewrites only the database defines of wp-config.php, escaping the values', function () {
    $fixups = app(ConfigFixups::class);
    $config = "<?php\ndefine('DB_NAME', \"old\");\ndefine( 'DB_USER', 'u' );\ndefine('DB_PASSWORD','p\\'q');\n// define('DB_NAME', 'x') is a comment\n";

    expect($fixups->wpConfig($config, 'n', 'v', "it's\\"))
        ->toBe("<?php\ndefine('DB_NAME', 'n');\ndefine( 'DB_USER', 'v' );\ndefine('DB_PASSWORD','it\\'s\\\\');\n// define('DB_NAME', 'x') is a comment\n")
        ->and($fixups->wpConfig("<?php\ndefine('DB_NAME', getenv('DB'));\n", 'n', 'v', 'p'))->toBeNull();
});

it('names transfer failures by what the user can do about them', function () {
    $channel = app(TransferChannel::class);
    $result = fn (string $stderr, int $exit = 255) => new ServerOpsResult(false, 'ref', Process::result(errorOutput: $stderr, exitCode: $exit));

    expect($channel->failure($result('No space left on device (28)', 11))->failure)->toBe('target_disk_full')
        ->and($channel->failure($result('rsync error: received SIGINT, SIGTERM, or SIGHUP (code 20)', 20))->failure)->toBe('transfer_stopped')
        ->and($channel->failure($result('something odd', 12))->failure)->toBe('transfer_failed');
});
