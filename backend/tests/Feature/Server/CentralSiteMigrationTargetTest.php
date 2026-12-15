<?php

use App\Actions\Server\Application\SetForceHttps;
use App\Actions\Server\Application\UploadCertificate;
use App\Exceptions\Server\Application\ProvisioningFailedException;
use App\Jobs\InstallSupervisor;
use App\Jobs\RunSiteMigration;
use App\Models\Application;
use App\Models\Certificate;
use App\Models\Cronjob;
use App\Models\Database;
use App\Models\ServerCapability;
use App\Models\SiteMigration;
use App\Models\SystemUser;
use App\Models\User;
use App\Models\Worker;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\Applications\WorkerSupervisor;
use App\Services\Server\Backups\Storage\LocalBackupFolder;
use App\Services\Server\Capabilities\ServerCapabilities;
use App\Services\Server\CentralTokenManager;
use App\Services\Server\Certificates\CertificateFiles;
use App\Services\Server\Migrations\ConfigFixups;
use App\Services\Server\Migrations\DumpRewriter;
use App\Services\Server\Migrations\MigrationCertificate;
use App\Services\Server\Migrations\MigrationTarget;
use App\Services\Server\Migrations\MigrationWebServer;
use App\Services\Server\Migrations\TransferChannel;
use App\Services\Server\Php\MemoryBudget;
use App\Services\Server\Php\PhpVersionManager;
use App\Services\Server\Php\PoolIsolator;
use App\Services\Server\Php\PoolManager;
use App\Services\Server\ServerOps;
use App\Services\Server\ServerOpsResult;
use App\Services\Server\WebServers\WebServerManager;
use Database\Seeders\PermissionSeeder;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Process;
use Tests\Support\TestCertificates;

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

    /** @var array{certificate: string, private_key: string}|null what the source exported; null = not there */
    public static ?array $pair = null;

    /** @var list<string> accounts `getent passwd` finds */
    public static array $users = [];

    public static bool $supervisor = true;

    /** Whether a started worker is reported RUNNING. */
    public static bool $workersStart = true;

    /** Whether `wp rewrite flush --hard` writes WordPress's block into the site's .htaccess. */
    public static bool $flushWrites = true;

    public static function reset(): void
    {
        self::$flushWrites = true;
        self::$users = [];
        self::$supervisor = true;
        self::$workersStart = true;
        self::$pair = null;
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
    $versions->shouldReceive('exists')->andReturnUsing(fn ($version) => in_array($version, ['8.4', '8.3'], true))->byDefault();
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
        return in_array(end($cmd), TargetMoveFake::$users, true)
            ? Process::result(output: end($cmd).':x:1500:1500::/home/'.end($cmd).':/bin/bash')
            : Process::result(exitCode: 2);
    }

    if ($bin === 'which' && ($cmd[1] ?? '') === 'supervisorctl') {
        return TargetMoveFake::$supervisor ? Process::result(output: '/usr/bin/supervisorctl') : Process::result(exitCode: 1);
    }

    if ($bin === 'supervisorctl' && ($cmd[1] ?? '') === 'status' && isset($cmd[2])) {
        $program = explode(':', $cmd[2])[0];
        $started = collect(TargetMoveFake::ran('supervisorctl'))->last(fn ($c) => in_array($c[1] ?? '', ['restart', 'start', 'stop'], true) && ($c[2] ?? '') === $cmd[2]);

        return TargetMoveFake::$workersStart && in_array($started[1] ?? null, ['restart', 'start'], true)
            ? Process::result(output: "{$program}:{$program}_00   RUNNING   pid 4321, uptime 0:00:05")
            : Process::result(output: "{$program}:{$program}_00   STOPPED   Dec 15 08:00 AM", exitCode: 3);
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

        if (str_ends_with($remote, '.crt') || str_ends_with($remote, '.key')) {
            if (TargetMoveFake::$pair === null) {
                return Process::result(errorOutput: 'rsync: [sender] link_stat "/.panel/migration/x.crt" failed: No such file or directory (2)', exitCode: 23);
            }

            file_put_contents($last, TargetMoveFake::$pair[str_ends_with($remote, '.crt') ? 'certificate' : 'private_key']);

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

    if (in_array('rewrite', $cmd, true) && in_array('flush', $cmd, true)) {
        $root = substr((string) collect($cmd)->first(fn ($arg) => str_starts_with((string) $arg, '--path=')), strlen('--path='));

        if (TargetMoveFake::$flushWrites) {
            TargetMoveFake::$written[rtrim($root, '/').'/.htaccess'] = "# BEGIN WordPress\nRewriteEngine On\nRewriteRule . /index.php [L]\n# END WordPress\n";
        }

        return Process::result();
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

it('answers a create with the notes the preflight gives', function () {
    $response = smTarget('POST', '', smBody())->assertStatus(202);

    expect(collect($response->json('data.notes'))->pluck('code')->all())->toContain('copy_files', 'how_it_runs', 'old_site', 'require_disk')
        ->and(collect($response->json('data.notes'))->firstWhere('code', 'copy_ssl')['message'])->toBe('The site has no SSL certificate to copy.')
        // The certificate's domain stays unknown; the source's domain decides how the copy is tested.
        ->and(collect($response->json('data.notes'))->firstWhere('code', 'how_it_runs')['message'])->toContain('Then you test the copy on shop.test.example.com.')
        ->and($response->json('data.id'))->not->toBeNull();
});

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
    TargetMoveFake::$users = ['deploy'];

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

it('accepts only a host name as the source domain', function (string $domain) {
    smTarget('POST', '', smBody(['source' => ['domain' => $domain]]))
        ->assertStatus(422)
        ->assertJsonValidationErrors('source.domain');

    expect(SiteMigration::count())->toBe(0);
})->with([
    'a wp-cli option' => ['--exec=system("id");'],
    'a path' => ['shop.example.com/x'],
    'a space' => ['shop example.com'],
]);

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

    // Files: received as the new site's own user (never root), an exact image, no ownership flags.
    $pull = collect(TargetMoveFake::ran('rsync'))->first(fn ($cmd) => end($cmd) === $migration->application->publicHtmlPath().'/');
    expect($pull)->toContain('-rlpt', '--delete')->not->toContain('-rlptog')->not->toContain('--chown=shop:shop')->not->toContain('--numeric-ids');
    Process::assertRan(fn ($process) => array_slice((array) $process->command, -1) === [$migration->application->publicHtmlPath().'/']
        && in_array('runuser', (array) $process->command, true) && in_array('shop', (array) $process->command, true));

    // Imported as the site's own user, MySQL's collation mapped for MariaDB.
    expect(TargetMoveFake::$imported)->toHaveCount(1)
        ->and(TargetMoveFake::$imported[0])->toContain('utf8mb4_unicode_520_ci')->not->toContain('0900');
    expect(collect(TargetMoveFake::$sql)->implode("\n"))->toContain('DROP DATABASE')->toContain('CREATE DATABASE');

    // The client runs as root on a file the source wrote: no `LOAD DATA LOCAL INFILE` (it would
    // read any file here into the moved site's database), no client commands.
    $load = collect(TargetMoveFake::$commands)->first(fn ($cmd) => in_array('--binary-mode', $cmd, true));
    expect($load)->toContain('--local-infile=0', '--binary-mode');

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

it('tells the database from the user by their key when both had the same name on the source', function () {
    $migration = smConnected(['site_type' => 'php']);
    // `shop` / `shop` on the source; `shop_db` / `shop_user` here.
    TargetMoveFake::$meta = smMeta($migration, ['database' => ['name' => 'shop', 'users' => [['username' => 'shop', 'password' => 'old-secret']]]]);
    $code = $migration->application->codePath();
    TargetMoveFake::$written[$code.'/.env'] = "DB_HOST=127.0.0.1\nDB_DATABASE=shop\nDB_USERNAME=shop\nDB_PASSWORD=old-secret\nAPP_NAME=shop\n";
    TargetMoveFake::$written[$code.'/config.php'] = "<?php\nreturn ['database' => 'shop', 'username' => 'shop', 'password' => 'old-secret'];\n\$db_name = 'shop'; \$db_user = \"shop\";\ndefine('DB_USER', 'shop');\n\$link = new mysqli('localhost', 'shop', 'old-secret', 'shop');\n";

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $password = (string) $migration->fresh()->database->users->first()->password;

    expect(TargetMoveFake::$written[$code.'/.env'])
        ->toBe("DB_HOST=127.0.0.1\nDB_DATABASE=shop_db\nDB_USERNAME=shop_user\nDB_PASSWORD={$password}\nAPP_NAME=shop\n")
        ->and(TargetMoveFake::$written[$code.'/config.php'])
        ->toBe("<?php\nreturn ['database' => 'shop_db', 'username' => 'shop_user', 'password' => '{$password}'];\n\$db_name = 'shop_db'; \$db_user = \"shop_user\";\ndefine('DB_USER', 'shop_user');\n\$link = new mysqli('localhost', 'shop', '{$password}', 'shop');\n");

    // The positional call cannot be decided: left as it was, and the file is named.
    $warnings = collect(smTarget('GET', "/{$migration->uuid}")->json('data.warnings'))->keyBy('code');
    expect($warnings['credentials_ambiguous']['message'] ?? null)->toContain('config.php')->toContain('shop_db')->toContain('shop_user')
        ->not->toContain('.env');
});

it('replaces every old credential in one pass, so a new value is never replaced again', function () {
    // Renamed in a circle: database `a` → `b`, user `b` → `c`.
    expect(ConfigFixups::replaceQuoted("['db' => 'a', 'user' => 'b', \"x\" => \"a\"]", ['a' => 'b', 'b' => 'c']))
        ->toBe("['db' => 'b', 'user' => 'c', \"x\" => \"b\"]");
});

it('sets every define of a database constant in wp-config.php, a commented-out one first included', function () {
    $config = "<?php\n// define('DB_NAME', 'example_old');\ndefine('DB_NAME', 'real_db');\ndefine('DB_USER', 'u');\ndefine('DB_PASSWORD', 'p');\n";

    expect(app(ConfigFixups::class)->wpConfig($config, 'new_db', 'v', 'q'))
        ->toBe("<?php\n// define('DB_NAME', 'new_db');\ndefine('DB_NAME', 'new_db');\ndefine('DB_USER', 'v');\ndefine('DB_PASSWORD', 'q');\n");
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
    TargetMoveFake::$ps = "    1 /sbin/init\n 4242 rsync -e ssh -F /dev/null -i ".storage_path("app/site-migrations/{$migration->uuid}/id_ed25519")." -p 22\n 4243 rsync -e ssh -i /other/id_ed25519\n"
        // The site user's rsync of a files pass, found by the pass copy of the key.
        .' 4244 runuser -u shop -- rsync -e ssh -F /dev/null -i '.app(TransferChannel::class)->passDirectory($migration)."/id_ed25519 -p 22\n";

    smTarget('POST', "/{$migration->uuid}/cancel")->assertStatus(202);

    // The rsync of THIS migration is signalled (found by its key path).
    expect(TargetMoveFake::ran('kill'))->toBe([['kill', '-TERM', '4242', '4244']]);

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

it('never rewrites data: a row that mentions a definer, a collation or a version comment arrives as written', function () {
    $rewriter = new DumpRewriter;
    // A tech post and a serialized option: an edit would change the text and break `s:47:`.
    $post = "INSERT INTO `wp_posts` VALUES (1,'Use DEFINER=`root`@`localhost` and COLLATE utf8mb4_0900_ai_ci /*!80016 x */ here');\n";
    $option = "INSERT INTO `wp_options` VALUES (2,'note','a:1:{s:4:\"text\";s:47:\"DEFINER=`old_user`@`%` with utf8mb4_uca1400_ai_ci\";}');\n";

    foreach ([['mysql', 'mariadb'], ['mariadb', 'mysql'], ['mysql', 'mysql']] as [$from, $to]) {
        expect($rewriter->line($post, $from, $to))->toBe($post)
            ->and($rewriter->line($option, $from, $to))->toBe($option);
    }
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
        ->toBe("<?php\ndefine('DB_NAME', 'n');\ndefine( 'DB_USER', 'v' );\ndefine('DB_PASSWORD','it\\'s\\\\');\n// define('DB_NAME', 'n') is a comment\n")
        ->and($fixups->wpConfig("<?php\ndefine('DB_NAME', getenv('DB'));\n", 'n', 'v', 'p'))->toBeNull();
});

it('names transfer failures by what the user can do about them', function () {
    $channel = app(TransferChannel::class);
    $result = fn (string $stderr, int $exit = 255) => new ServerOpsResult(false, 'ref', Process::result(errorOutput: $stderr, exitCode: $exit));

    expect($channel->failure($result('No space left on device (28)', 11))->failure)->toBe('target_disk_full')
        ->and($channel->failure($result('rsync error: received SIGINT, SIGTERM, or SIGHUP (code 20)', 20))->failure)->toBe('transfer_stopped')
        ->and($channel->failure($result('something odd', 12))->failure)->toBe('transfer_failed');
});

// ── PHP settings ────────────────────────────────────────────────────────────

/**
 * The pool side of saving PHP settings has its own tests; here only what it is asked to write.
 * `$pool` answers apply() in turn (the last one repeats). Called after the site is created: the
 * partial mocks skip their constructors, which the create step's checks need.
 */
function smPools(array ...$pool): object
{
    $pool = $pool ?: [['ok' => true, 'reason' => null, 'reference' => null]];
    $state = (object) ['applied' => [], 'republished' => 0];

    test()->partialMock(PoolManager::class, function ($mock) use ($pool, $state) {
        $mock->shouldReceive('supported')->andReturn(true);
        $mock->shouldReceive('apply')->andReturnUsing(function ($application, $settings) use ($pool, $state) {
            $state->applied[] = $settings->only(['memory_limit', 'upload_max_filesize', 'max_input_vars', 'php_timezone', 'auto_prepend_file', 'additional_directives']);

            return $pool[min(count($state->applied), count($pool)) - 1];
        });
    });
    test()->partialMock(PoolIsolator::class, function ($mock) use ($state) {
        $mock->shouldReceive('supported')->andReturn(true);
        $mock->shouldReceive('republish')->andReturnUsing(function () use ($state) {
            $state->republished++;
        });
    });
    test()->partialMock(MemoryBudget::class, fn ($mock) => $mock->shouldReceive('totalMemoryBytes')->andReturn(2 * 1024 ** 3));

    return $state;
}

/** A connected migration whose site has its own pool, as provisioning leaves it. */
function smIsolated(array $body = []): SiteMigration
{
    $migration = smConnected($body);
    $migration->application->forceFill(['isolated_at' => now()])->save();

    return $migration;
}

function smWarnings(SiteMigration $migration, string $locale = 'en'): array
{
    return collect(test()->withHeader('Accept-Language', $locale)->json('GET', '/api/central/migrations/'.$migration->uuid, [], ['Authorization' => 'Bearer '.test()->token])->json('data.warnings'))
        ->mapWithKeys(fn ($w, $i) => [$w['code'].'#'.$i => $w['message']])->all();
}

it('applies the source\'s PHP settings through the PHP Settings rules, moving paths to this site', function () {
    $migration = smIsolated();
    $pools = smPools();
    TargetMoveFake::$meta = smMeta($migration, [
        'php_settings' => [
            'memory_limit' => '512M', 'upload_max_filesize' => '64M', 'post_max_size' => '64M',
            'max_execution_time' => 120, 'php_timezone' => 'Europe/Berlin',
            'auto_prepend_file' => '/home/shopowner/shop/public_html/prepend.php',
            // Not carried, even if a source sent it.
            'pm_max_children' => 99,
        ],
        'paths' => ['root' => '/home/shopowner/shop', 'home' => '/home/shopowner'],
    ]);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $settings = $migration->application->fresh()->phpSettings;
    expect($migration->fresh()->status)->toBe('synced')
        ->and($settings->only(['memory_limit', 'upload_max_filesize', 'post_max_size', 'max_execution_time', 'php_timezone']))
        ->toBe(['memory_limit' => '512M', 'upload_max_filesize' => '64M', 'post_max_size' => '64M', 'max_execution_time' => 120, 'php_timezone' => 'Europe/Berlin'])
        // The source's site folder became this one's.
        ->and($settings->auto_prepend_file)->toBe($migration->application->rootPath().'/public_html/prepend.php')
        ->and($settings->pm_max_children)->not->toBe(99)
        // Written by the pool, and the vhost re-rendered (post_max_size is also a vhost limit).
        ->and($pools->applied)->toHaveCount(1)
        ->and($pools->republished)->toBe(1);

    expect(smWarnings($migration))->toContain('PHP settings copied: memory_limit 512M, upload_max_filesize 64M, post_max_size 64M, max_execution_time 120, php_timezone Europe/Berlin, auto_prepend_file '.$migration->application->rootPath().'/public_html/prepend.php.');
});

it('skips a value this server refuses with the reason in the reader\'s language, and copies the rest', function () {
    $migration = smIsolated();
    smPools();
    TargetMoveFake::$meta = smMeta($migration, ['php_settings' => [
        // Above this server's 2 GB of RAM, and below the minimum of 100.
        'memory_limit' => '4G', 'max_input_vars' => 50, 'max_execution_time' => 120,
    ]]);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $settings = $migration->application->fresh()->phpSettings;
    expect($migration->fresh()->status)->toBe('synced')
        ->and($settings->max_execution_time)->toBe(120)
        ->and($settings->memory_limit)->toBeNull()
        ->and($settings->max_input_vars)->toBeNull();

    $english = implode("\n", smWarnings($migration));
    expect($english)->toContain('PHP setting memory_limit (4G) wasn\'t copied: ')
        ->toContain('PHP setting max_input_vars (50) wasn\'t copied: ')
        ->toContain('PHP settings copied: max_execution_time 120.');

    // The reason is the PHP Settings screen's own message, in the language of whoever reads it.
    $german = implode("\n", smWarnings($migration, 'de'));
    expect($german)->toContain('PHP-Einstellung memory_limit (4G) wurde nicht übernommen: ')
        ->and($german)->not->toBe($english);
    app()->setLocale('de');
    expect($german)->toContain(__('php_settings.errors.memory_over_ram', ['ram' => '2 GB']));
    app()->setLocale('en');
    expect($english)->toContain(__('php_settings.errors.memory_over_ram', ['ram' => '2 GB']));
});

it('goes on with this server\'s defaults when the pool test refuses the settings', function () {
    $migration = smIsolated();
    smPools(['ok' => false, 'reason' => 'config_test_failed', 'reference' => 'ref-1']);
    TargetMoveFake::$meta = smMeta($migration, ['php_settings' => ['memory_limit' => '512M']]);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    expect($migration->fresh()->status)->toBe('synced')
        ->and($migration->application->fresh()->phpSettings?->memory_limit)->toBeNull();
    expect(implode("\n", smWarnings($migration)))->toContain('The PHP settings (memory_limit 512M) couldn\'t be applied on this server: '.__('php_settings.errors.config_test_failed'));
});

it('drops the free-text directives when the pool test refuses them, and keeps the rest', function () {
    $migration = smIsolated();
    $pools = smPools(['ok' => false, 'reason' => 'config_test_failed', 'reference' => 'ref-1'], ['ok' => true, 'reason' => null, 'reference' => null]);
    TargetMoveFake::$meta = smMeta($migration, ['php_settings' => ['memory_limit' => '512M', 'additional_directives' => 'php_value[short_open_tag] = On']]);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $settings = $migration->application->fresh()->phpSettings;
    expect($settings->memory_limit)->toBe('512M')
        ->and($settings->additional_directives)->toBeNull()
        ->and($pools->applied)->toHaveCount(2);
    expect(implode("\n", smWarnings($migration)))->toContain('PHP setting additional_directives (php_value[short_open_tag] = On) wasn\'t copied: '.__('php_settings.errors.config_test_failed'))
        ->toContain('PHP settings copied: memory_limit 512M.');
});

it('writes the settings into the vhost-carried ini on a stack without pools', function () {
    $migration = smConnected();
    $state = (object) ['republished' => 0];
    $this->partialMock(PoolManager::class, fn ($mock) => $mock->shouldReceive('supported')->andReturn(false)->shouldReceive('apply')->never());
    $this->partialMock(PoolIsolator::class, fn ($mock) => $mock->shouldReceive('supported')->andReturn(false)->shouldReceive('republish')->andReturnUsing(function () use ($state) {
        $state->republished++;
    }));
    TargetMoveFake::$meta = smMeta($migration, ['php_settings' => ['max_execution_time' => 120]]);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    expect($migration->application->fresh()->phpSettings->max_execution_time)->toBe(120)
        ->and($state->republished)->toBe(1);
});

// ── Certificate ─────────────────────────────────────────────────────────────

/**
 * The upload itself (files, vhost, URL) has its own tests; here what it is given. Returns the
 * calls seen.
 */
function smUploads(): object
{
    $seen = (object) ['uploads' => [], 'forced' => 0];

    test()->mock(UploadCertificate::class, function ($mock) use ($seen) {
        $mock->shouldReceive('execute')->andReturnUsing(function (Application $application, array $data) use ($seen) {
            $seen->uploads[] = $data;

            return Certificate::create([
                'application_id' => $application->id, 'type' => 'custom', 'status' => 'active',
                'domains' => app(CertificateFiles::class)->subjectNames($data['certificate']),
                'certificate_path' => '/etc/ssl/certs/x.crt', 'private_key_path' => '/etc/ssl/private/x.key',
                'expires_at' => now()->addDays(60),
            ]);
        });
    });
    test()->mock(SetForceHttps::class, function ($mock) use ($seen) {
        $mock->shouldReceive('execute')->andReturnUsing(function ($certificate) use ($seen) {
            $seen->forced++;

            return $certificate;
        });
    });

    return $seen;
}

/** The source's `ssl` facts for an exported pair. */
function smSsl(array $pair, array $overrides = []): array
{
    return array_merge([
        'status' => 'exported', 'type' => 'letsencrypt', 'names' => ['shop.example.com'],
        'expires_at' => now()->addDays(60)->toIso8601String(), 'force_https' => true,
        'sha256' => hash('sha256', $pair['certificate']),
    ], $overrides);
}

/** Synced, then the final move with the given certificate facts. The site keeps its domain unless told otherwise. */
function smCutoverWithCertificate(array $ssl, array $body = ['domain' => 'shop.example.com', 'aliases' => []]): SiteMigration
{
    $migration = smConnected($body);
    TargetMoveFake::$meta = smMeta($migration);
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    TargetMoveFake::$meta = smMeta($migration, ['frozen' => true, 'ssl' => $ssl]);
    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    return $migration->fresh();
}

it('installs the source\'s certificate at cutover through the upload, when the site keeps its domain', function () {
    $seen = smUploads();
    $logged = [];
    Event::listen(MessageLogged::class, function (MessageLogged $event) use (&$logged) {
        $logged[] = $event->message.' '.json_encode($event->context);
    });
    TargetMoveFake::$pair = TestCertificates::pair('shop.example.com');

    $migration = smCutoverWithCertificate(smSsl(TargetMoveFake::$pair));

    expect($migration->status)->toBe('completed')
        ->and($seen->uploads)->toHaveCount(1)
        ->and($seen->uploads[0]['certificate'])->toBe(TargetMoveFake::$pair['certificate'])
        ->and($seen->uploads[0]['private_key'])->toBe(TargetMoveFake::$pair['private_key'])
        ->and($seen->uploads[0]['type'])->toBe('custom')
        // Force HTTPS as it was on the source.
        ->and($seen->forced)->toBe(1);

    // Fetched from the folder Central named at connect, next to the facts file.
    $remotes = collect(TargetMoveFake::ran('rsync'))->map(fn ($cmd) => $cmd[count($cmd) - 2])->filter(fn ($r) => str_contains($r, $migration->uuid));
    expect($remotes->all())->toContain('shopowner@198.51.100.20:.panel/migration/'.$migration->uuid.'.crt', 'shopowner@198.51.100.20:.panel/migration/'.$migration->uuid.'.key');

    $warnings = implode("\n", smWarnings($migration));
    $expires = now()->addDays(60)->utc()->toDateString();
    expect($warnings)->toContain("SSL certificate copied (Let's Encrypt, shop.example.com, valid until {$expires}).")
        ->toContain("This is the source's Let's Encrypt certificate, valid until {$expires}. It doesn't renew on this server");

    // The key is never in an answer or a log line.
    $keyLine = explode("\n", TargetMoveFake::$pair['private_key'])[1];
    expect(json_encode(smTarget('GET', "/{$migration->uuid}")->json()))->not->toContain('PRIVATE KEY')->not->toContain($keyLine)
        ->and(implode("\n", $logged))->not->toContain('PRIVATE KEY')->not->toContain($keyLine)
        ->and(implode("\n", $logged))->toContain('certificate imported');
});

it('imports a custom certificate without the Let\'s Encrypt next step', function () {
    $seen = smUploads();
    TargetMoveFake::$pair = TestCertificates::pair('shop.example.com');

    $migration = smCutoverWithCertificate(smSsl(TargetMoveFake::$pair, ['type' => 'custom', 'force_https' => false]));

    $warnings = implode("\n", smWarnings($migration));
    expect($seen->uploads)->toHaveCount(1)->and($seen->forced)->toBe(0)
        ->and($warnings)->toContain('SSL certificate copied (Uploaded')
        ->not->toContain('Let\'s Encrypt certificate, valid until');
});

it('does not copy the certificate when the site uses another domain here', function () {
    $seen = smUploads();
    TargetMoveFake::$pair = TestCertificates::pair('shop.example.com');

    $migration = smCutoverWithCertificate(smSsl(TargetMoveFake::$pair), body: []);

    expect($migration->status)->toBe('completed')
        ->and($seen->uploads)->toBe([])
        ->and(collect(TargetMoveFake::ran('rsync'))->contains(fn ($cmd) => str_ends_with((string) $cmd[count($cmd) - 2], '.key')))->toBeFalse();
    expect(implode("\n", smWarnings($migration)))->toContain('SSL certificate not copied: the site uses a different domain on this server (shop.test.example.com instead of shop.example.com). Issue a new one after DNS points here.');
});

it('does not copy an expired or unreadable certificate, and finishes the move', function (string $status, string $message) {
    $seen = smUploads();

    $migration = smCutoverWithCertificate(['status' => $status, 'type' => 'letsencrypt', 'names' => ['shop.example.com'], 'expires_at' => '2026-11-01T00:00:00+00:00']);

    expect($migration->status)->toBe('completed')->and($seen->uploads)->toBe([]);
    expect(implode("\n", smWarnings($migration)))->toContain($message);
})->with([
    ['expired', 'SSL certificate not copied: the source\'s certificate expired on 2026-11-01.'],
    ['unreadable', 'SSL certificate not copied: the source server\'s certificate files couldn\'t be read.'],
]);

it('refuses a certificate the SSL screen would refuse, with its reason', function (string $case, string $message) {
    $seen = smUploads();
    $pair = TestCertificates::pair($case === 'not_covered' ? 'other.example.org' : 'shop.example.com');

    if ($case === 'key_mismatch') {
        $pair['private_key'] = TestCertificates::pair('shop.example.com')['private_key'];
    }

    TargetMoveFake::$pair = $pair;
    $migration = smCutoverWithCertificate(smSsl($pair));

    expect($migration->status)->toBe('completed')->and($seen->uploads)->toBe([]);
    expect(implode("\n", smWarnings($migration)))->toContain('SSL certificate not copied: '.$message);
})->with([
    ['key_mismatch', 'The private key does not match the certificate.'],
    ['not_covered', 'This certificate does not cover any domain on this application'],
]);

it('refuses a certificate file that is not the one the source described', function () {
    $seen = smUploads();
    TargetMoveFake::$pair = TestCertificates::pair('shop.example.com');

    $migration = smCutoverWithCertificate(smSsl(TargetMoveFake::$pair, ['sha256' => str_repeat('0', 64)]));

    expect($seen->uploads)->toBe([]);
    expect(implode("\n", smWarnings($migration)))->toContain('SSL certificate not copied: the source server\'s certificate files couldn\'t be read.');
});

it('finishes the move with a warning when the certificate cannot be installed', function () {
    $this->mock(UploadCertificate::class, fn ($mock) => $mock->shouldReceive('execute')->andThrow(new ProvisioningFailedException('write_certificate', 'ref-42')));
    TargetMoveFake::$pair = TestCertificates::pair('shop.example.com');

    $migration = smCutoverWithCertificate(smSsl(TargetMoveFake::$pair));

    expect($migration->status)->toBe('completed');
    expect(implode("\n", smWarnings($migration)))->toContain('SSL certificate not copied: it couldn\'t be installed on this server (reference ref-42).');
});

it('deletes the fetched certificate and key right after the import, whatever happens', function (bool $uploadFails) {
    $uploadFails
        ? $this->mock(UploadCertificate::class, fn ($mock) => $mock->shouldReceive('execute')->andThrow(new RuntimeException('boom')))
        : smUploads();
    TargetMoveFake::$pair = TestCertificates::pair('shop.example.com');
    $migration = smConnected(['domain' => 'shop.example.com', 'aliases' => []]);
    $directory = storage_path("app/site-migrations/{$migration->uuid}");

    app(MigrationCertificate::class)->import($migration, $migration->application, ['ssl' => smSsl(TargetMoveFake::$pair)], app(TransferChannel::class));

    // The migration's own folder is still there (the key to the source lives in it) ...
    expect(is_dir($directory))->toBeTrue()
        // ... but not the certificate's private key or the certificate.
        ->and(file_exists("{$directory}/private_key.pem"))->toBeFalse()
        ->and(file_exists("{$directory}/certificate.pem"))->toBeFalse();
})->with(['installed' => false, 'upload fails' => true]);

it('fetches wp-cli before the import on a server that never installed WordPress, when no URL rewrite ran', function () {
    // Found live: the upload moves WordPress's address to https with wp-cli, and a site that kept
    // its domain had no rewrite to fetch it first.
    $order = [];
    $this->mock(UploadCertificate::class, function ($mock) use (&$order) {
        $mock->shouldReceive('execute')->andReturnUsing(function (Application $application) use (&$order) {
            $order[] = collect(TargetMoveFake::ran('curl'))->contains(fn ($cmd) => in_array('--output', $cmd, true)) ? 'wp-cli fetched, then upload' : 'upload without wp-cli';

            return Certificate::create(['application_id' => $application->id, 'type' => 'custom', 'status' => 'active', 'domains' => ['shop.example.com'], 'certificate_path' => '/x.crt', 'private_key_path' => '/x.key']);
        });
    });
    $this->mock(SetForceHttps::class, fn ($mock) => $mock->shouldReceive('execute')->andReturnArg(0));
    TargetMoveFake::$wpCli = false;
    TargetMoveFake::$pair = TestCertificates::pair('shop.example.com');

    $migration = smCutoverWithCertificate(smSsl(TargetMoveFake::$pair));

    expect($migration->status)->toBe('completed')
        ->and($order)->toBe(['wp-cli fetched, then upload']);
});

// ── Cron jobs and workers ─────────────────────────────────────────────────────

/** The source's facts with two cron jobs (one off) and a queue worker, on PHP 8.2 there. */
function smBackground(SiteMigration $migration, array $overrides = []): array
{
    return smMeta($migration, array_replace([
        'php_version' => '8.2',
        'paths' => ['root' => '/home/shopowner/shop', 'home' => '/home/shopowner'],
        'cron_jobs' => [
            ['name' => 'wp-cron', 'expression' => '* * * * *', 'command' => '/usr/bin/php8.2 /home/shopowner/shop/public_html/wp-cron.php >> /home/shopowner/shop/logs/cron.log', 'user' => 'shopowner', 'runs_as_site_user' => true, 'active' => true, 'application_owned' => true],
            ['name' => 'nightly report', 'expression' => '0 3 * * *', 'command' => 'php /home/shopowner/shop/public_html/report.php', 'user' => 'shopowner', 'runs_as_site_user' => true, 'active' => false, 'application_owned' => false],
        ],
        'workers' => [
            ['name' => 'queue', 'command' => 'php8.2 artisan queue:work --sleep=3 --tries=3', 'kind' => 'queue', 'directory' => '/home/shopowner/shop/public_html', 'processes' => 2, 'stop_wait_seconds' => 3600, 'auto_restart' => true, 'auto_start' => true, 'restart_on_deploy' => true, 'enabled' => true, 'user' => 'shopowner', 'runs_as_site_user' => true, 'log_file' => '/home/shopowner/shop/logs/queue.log', 'log_level' => null, 'extra_config' => null],
        ],
    ], $overrides));
}

/** A migration connected, its site user known to the system (the provisioner made it). */
function smWithBackground(array $overrides = []): SiteMigration
{
    $migration = smConnected();
    TargetMoveFake::$users = ['shop'];
    TargetMoveFake::$meta = smBackground($migration, $overrides);

    return $migration;
}

function smCronFile(Cronjob $cronjob): ?string
{
    return TargetMoveFake::$written[rtrim((string) config('server.cron_d'), '/').'/'.$cronjob->slug] ?? null;
}

function smWorkerConfig(Worker $worker): ?string
{
    return TargetMoveFake::$written[app(WorkerSupervisor::class)->configPath($worker)] ?? null;
}

it('copies the source\'s cron jobs and workers switched off, with folders and PHP moved to this site', function () {
    $migration = smWithBackground();

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $migration->refresh();
    $root = $migration->application->rootPath();
    $wpCron = Cronjob::where('name', 'wp-cron')->firstOrFail();
    $report = Cronjob::where('name', 'nightly report')->firstOrFail();
    $worker = Worker::where('application_id', $migration->application_id)->firstOrFail();

    expect($migration->status)->toBe('synced')
        // The site's, as its own account; the folders and the PHP the source's site ran are this site's.
        ->and($wpCron->only(['application_id', 'system_user_id', 'username', 'expression', 'active', 'application_owned']))->toBe([
            'application_id' => $migration->application_id, 'system_user_id' => $migration->system_user_id, 'username' => 'shop',
            'expression' => '* * * * *', 'active' => false, 'application_owned' => true,
        ])
        ->and($wpCron->command)->toBe("/usr/bin/php8.3 {$root}/public_html/wp-cron.php >> {$root}/logs/cron.log")
        // Plain `php` follows the server default and stays.
        ->and($report->command)->toBe("php {$root}/public_html/report.php")
        ->and($report->active)->toBeFalse()
        // Switched off: cron has no file to run.
        ->and(smCronFile($wpCron))->toBeNull()
        ->and(smCronFile($report))->toBeNull();

    expect($worker->only(['name', 'command', 'kind', 'directory', 'processes', 'log_file', 'enabled', 'user']))->toBe([
        'name' => 'queue', 'command' => 'php8.3 artisan queue:work --sleep=3 --tries=3', 'kind' => 'queue',
        'directory' => "{$root}/public_html", 'processes' => 2, 'log_file' => "{$root}/logs/queue.log", 'enabled' => false, 'user' => null,
    ]);

    // Written by the Workers screen's own writer, never started, and not started at the next boot.
    expect(smWorkerConfig($worker))->toContain('autostart=false')->toContain('user=shop')->toContain("directory={$root}/public_html")
        ->and(collect(TargetMoveFake::ran('supervisorctl'))->contains(fn ($cmd) => in_array($cmd[1], ['start', 'restart'], true)))->toBeFalse();

    smTarget('GET', "/{$migration->uuid}")
        ->assertJsonPath('data.background_jobs', [
            'cron_jobs' => ['source' => 2, 'copied' => 2, 'enabled' => 0],
            'workers' => ['source' => 1, 'copied' => 1, 'enabled' => 0],
            'running_on_source' => ['cron_jobs' => 1, 'workers' => 1],
        ]);

    expect(smWarnings($migration))->toContain('Cron jobs (2) and workers (1) copied, switched off until the final move.');
});

it('switches them on at cutover, last, only those that ran on the source, and says the source\'s still run', function () {
    $migration = smWithBackground();
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    TargetMoveFake::$meta = smBackground($migration, ['frozen' => true]);

    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    $migration->refresh();
    $wpCron = Cronjob::where('name', 'wp-cron')->firstOrFail();
    $worker = Worker::where('application_id', $migration->application_id)->firstOrFail();

    expect($migration->status)->toBe('completed')
        ->and($wpCron->active)->toBeTrue()
        ->and(smCronFile($wpCron))->toContain('* * * * * shop')
        // Off on the source, off here.
        ->and(Cronjob::where('name', 'nightly report')->value('active'))->toBeFalse()
        ->and($worker->enabled)->toBeTrue()
        ->and(smWorkerConfig($worker))->toContain('autostart=true')
        ->and(collect(TargetMoveFake::ran('supervisorctl'))->contains(fn ($cmd) => $cmd[1] === 'restart'))->toBeTrue();

    smTarget('GET', "/{$migration->uuid}")
        ->assertJsonPath('data.background_jobs.cron_jobs.enabled', 1)
        ->assertJsonPath('data.background_jobs.workers.enabled', 1)
        ->assertJsonPath('data.background_jobs.running_on_source', ['cron_jobs' => 1, 'workers' => 1]);

    $warnings = smWarnings($migration);
    expect($warnings)->toContain('The old site\'s 1 cron jobs and 1 workers are still running on the source server. Stop them there if the old site stays online, or the work is done twice.')
        ->and(smWarnings($migration, 'de'))->toContain('Die 1 Cronjobs und 1 Worker der alten Website laufen auf dem Quellserver weiter. Halten Sie sie dort an, wenn die alte Website online bleibt, sonst wird die Arbeit doppelt erledigt.');
});

it('turns nothing on when the final move fails before its end', function () {
    $migration = smWithBackground();
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    TargetMoveFake::$meta = smBackground($migration, ['frozen' => true]);
    TargetMoveFake::$verifyOutput = ">f..T...... public_html/index.php\n";

    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    expect($migration->fresh()->status)->toBe('failed')
        ->and(Cronjob::where('active', true)->count())->toBe(0)
        ->and(Worker::where('enabled', true)->count())->toBe(0);
});

it('skips a cron job or worker this server refuses, naming it, and finishes the move', function () {
    $migration = smWithBackground([
        'cron_jobs' => [
            ['name' => 'as root', 'expression' => '* * * * *', 'command' => '/usr/bin/php8.2 x.php', 'user' => 'root', 'runs_as_site_user' => false, 'active' => true],
            ['name' => 'bad schedule', 'expression' => '61 * * * *', 'command' => 'php y.php', 'user' => 'shopowner', 'runs_as_site_user' => true, 'active' => true],
            ['name' => 'fine', 'expression' => '*/5 * * * *', 'command' => 'php z.php', 'user' => 'shopowner', 'runs_as_site_user' => true, 'active' => true],
        ],
        'workers' => [
            ['name' => 'root worker', 'command' => 'php artisan queue:work', 'kind' => 'custom', 'processes' => 1, 'enabled' => true, 'user' => 'root', 'runs_as_site_user' => false],
            ['name' => 'outside', 'command' => 'php run.php', 'kind' => 'custom', 'directory' => '/var/www/other', 'processes' => 1, 'enabled' => true, 'user' => 'shopowner', 'runs_as_site_user' => true],
        ],
    ]);
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    TargetMoveFake::$meta = array_replace(TargetMoveFake::$meta, ['frozen' => true]);
    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    expect($migration->fresh()->status)->toBe('completed')
        ->and(Cronjob::pluck('name')->all())->toBe(['fine'])
        ->and(Cronjob::where('name', 'fine')->value('active'))->toBeTrue()
        ->and(Worker::count())->toBe(0);

    $warnings = implode("\n", smWarnings($migration));
    expect($warnings)->toContain('Cron job “as root” wasn\'t copied: it runs as root, not as the site\'s system user')
        ->toContain('Cron job “bad schedule” wasn\'t copied:')
        ->toContain('Worker “root worker” wasn\'t copied:')
        ->toContain('Worker “outside” wasn\'t copied:')
        // Only what ran there and was copied.
        ->toContain('The old site\'s 3 cron jobs and 2 workers are still running on the source server.');
});

it('gives a cron job a suffix when its name is already used on this server', function () {
    $other = Application::factory()->create(['name' => 'keep', 'slug' => 'keep']);
    Cronjob::create(['name' => 'wp-cron', 'slug' => 'wp-cron', 'username' => 'keep', 'application_id' => $other->id, 'command' => 'true', 'expression' => '* * * * *', 'active' => true]);
    $migration = smWithBackground();

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $copy = Cronjob::where('application_id', $migration->application_id)->where('expression', '* * * * *')->firstOrFail();
    expect($copy->name)->toBe('wp-cron-2')
        ->and(Cronjob::where('application_id', $other->id)->value('command'))->toBe('true')
        ->and(smWarnings($migration))->toContain('Cron job “wp-cron” is called “wp-cron-2” on this server (the name was already used here).');
});

it('makes the copies match the source again on every sync, keeping unchanged ones', function () {
    $migration = smWithBackground();
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    $wpCron = Cronjob::where('name', 'wp-cron')->firstOrFail();
    $worker = Worker::firstOrFail();

    // On the source since: the report changed, the worker was deleted.
    $facts = smBackground($migration, ['workers' => []]);
    $facts['cron_jobs'][1]['expression'] = '30 4 * * *';
    TargetMoveFake::$meta = $facts;
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    expect(Cronjob::where('name', 'wp-cron')->value('id'))->toBe($wpCron->id)
        ->and(Cronjob::where('name', 'nightly report')->value('expression'))->toBe('30 4 * * *')
        ->and(Cronjob::count())->toBe(2)
        ->and(Worker::find($worker->id))->toBeNull()
        ->and($migration->fresh()->background_jobs['workers'])->toBe([]);
});

it('removes on cancel only the cron jobs and workers this migration made', function () {
    $other = Application::factory()->create(['name' => 'keep', 'slug' => 'keep']);
    $theirs = Cronjob::create(['name' => 'wp-cron', 'slug' => 'wp-cron', 'username' => 'keep', 'application_id' => $other->id, 'command' => 'true', 'expression' => '* * * * *', 'active' => true]);
    $theirWorker = Worker::create(['application_id' => $other->id, 'name' => 'queue', 'command' => 'php artisan queue:work', 'kind' => 'queue']);
    $migration = smWithBackground();
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    $ours = Worker::where('application_id', $migration->application_id)->firstOrFail();
    $ourCrons = Cronjob::where('application_id', $migration->application_id)->get();
    $supervisor = app(WorkerSupervisor::class);
    TargetMoveFake::$commands = [];

    smTarget('POST', "/{$migration->uuid}/cancel")->assertStatus(202)->assertJsonPath('data.status', 'cancelled');

    expect(Cronjob::pluck('id')->all())->toBe([$theirs->id])
        ->and(Worker::pluck('id')->all())->toBe([$theirWorker->id]);

    // Removed by the screens' own deletes (the site's removal is mocked here, and the rows would
    // go with the site anyway): the worker stopped and its program deleted, each cron.d path
    // cleared. Never the other site's.
    $removed = collect(TargetMoveFake::ran('rm'))->map(fn ($cmd) => end($cmd))->all();
    expect(TargetMoveFake::ran('supervisorctl'))->toContain(['supervisorctl', 'stop', $supervisor->group($ours)])
        ->and($removed)->toContain($supervisor->configPath($ours))
        ->and($removed)->toContain(...$ourCrons->map(fn ($cron) => rtrim((string) config('server.cron_d'), '/').'/'.$cron->slug)->all())
        ->and($removed)->not->toContain(rtrim((string) config('server.cron_d'), '/').'/wp-cron')
        ->and(collect(TargetMoveFake::ran('supervisorctl'))->flatten()->implode(' '))->not->toContain($supervisor->program($theirWorker));
});

it('installs supervisor when it is missing and copies the workers on the next pass', function () {
    Bus::fake([InstallSupervisor::class]);
    TargetMoveFake::$supervisor = false;
    $migration = smWithBackground();

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    Bus::assertDispatched(InstallSupervisor::class);
    expect(Worker::count())->toBe(0)
        ->and(Cronjob::count())->toBe(2)
        ->and(smWarnings($migration))->toContain('Supervisor, which runs workers, is being installed on this server. The workers (queue) are copied by the next sync.');

    TargetMoveFake::$supervisor = true;
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    expect(Worker::where('enabled', false)->count())->toBe(1);
});

it('names only what still runs on the source', function (array $overrides, string $message) {
    $migration = smWithBackground($overrides);
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    TargetMoveFake::$meta = smBackground($migration, $overrides + ['frozen' => true]);

    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    $warnings = smWarnings($migration);
    expect($migration->fresh()->status)->toBe('completed')
        ->and(collect($warnings)->filter(fn ($text, $key) => str_starts_with($key, 'source_'))->values()->all())->toBe($message === '' ? [] : [$message]);
})->with([
    'cron jobs only' => [['workers' => []], 'The old site\'s 1 cron jobs are still running on the source server. Stop them there if the old site stays online, or the work is done twice.'],
    'workers only' => [['cron_jobs' => []], 'The old site\'s 1 workers are still running on the source server. Stop them there if the old site stays online, or the work is done twice.'],
    'nothing switched on there' => [['cron_jobs' => [], 'workers' => []], ''],
]);

it('finishes the move with a warning when a worker will not start at cutover, leaving it off', function () {
    $migration = smWithBackground();
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    TargetMoveFake::$meta = smBackground($migration, ['frozen' => true]);
    TargetMoveFake::$workersStart = false;

    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    expect($migration->fresh()->status)->toBe('completed')
        ->and(Worker::firstOrFail()->enabled)->toBeFalse()
        ->and(Cronjob::where('name', 'wp-cron')->value('active'))->toBeTrue()
        ->and(implode("\n", smWarnings($migration)))->toContain('Worker “queue” was copied but didn\'t start');
});

// ── Another web server (2026-12-15) ───────────────────────────────────────────

function smOnTarget(string $webServer): void
{
    // With its real collaborators: only this server's web server and stack are pretended.
    $mock = Mockery::mock(MigrationWebServer::class, [app(ServerOps::class), app(WebServerManager::class), app(ServerCapabilities::class)])->makePartial();
    $mock->shouldReceive('target')->andReturn($webServer);
    $mock->shouldReceive('targetStack')->andReturn(['nginx' => 'lemp', 'apache' => 'lamp', 'openlitespeed' => 'ols'][$webServer]);
    app()->instance(MigrationWebServer::class, $mock);
}

it('says what changed coming from Nginx, and writes WordPress\'s .htaccess block so its links work', function () {
    $migration = smConnected();
    smOnTarget('openlitespeed');
    TargetMoveFake::$meta = smMeta($migration, [
        'web_server' => 'nginx',
        'htaccess' => [['path' => 'public_html/old/.htaccess', 'rules' => ['rewrite'], 'lines' => 2]],
        'web_config' => ['custom' => true, 'files' => ['/etc/nginx/sites-available/shop.conf']],
    ]);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $root = $migration->application->fresh()->documentRoot();
    $flush = collect(TargetMoveFake::$commands)->first(fn ($cmd) => in_array('flush', $cmd, true));
    expect($migration->fresh()->status)->toBe('synced')
        ->and($flush)->toContain('rewrite', 'flush', '--hard', '--path='.$root)
        ->and(TargetMoveFake::$written[$root.'/.htaccess'])->toContain('# BEGIN WordPress');

    $warnings = implode("\n", smWarnings($migration));
    expect($warnings)->toContain('The site moved from Nginx to OpenLiteSpeed; this server wrote its own OpenLiteSpeed configuration for it.')
        ->toContain('These .htaccess files have rules Nginx ignored, which now apply here: public_html/old/.htaccess (rewrites).')
        ->toContain('The site\'s hand-edited web configuration on the source (/etc/nginx/sites-available/shop.conf) wasn\'t copied')
        ->toContain('WordPress\'s .htaccess rules were written, so its pretty links work on OpenLiteSpeed.');
});

it('leaves a WordPress .htaccess that has its block alone, and says when the block could not be written', function (bool $present, bool $flushWrites, ?string $warning) {
    $migration = smConnected();
    smOnTarget('apache');
    TargetMoveFake::$meta = smMeta($migration, ['web_server' => 'apache']);
    TargetMoveFake::$flushWrites = $flushWrites;
    $root = $migration->application->fresh()->documentRoot();

    if ($present) {
        TargetMoveFake::$written[$root.'/.htaccess'] = "Redirect 301 /a /b\n# BEGIN WordPress\nRewriteEngine On\n# END WordPress\n";
    }

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $warnings = smWarnings($migration);
    expect(collect(TargetMoveFake::$commands)->contains(fn ($cmd) => in_array('flush', $cmd, true)))->toBe(! $present)
        ->and(collect($warnings)->keys()->contains(fn ($key) => str_starts_with($key, 'web_server_changed')))->toBeFalse()
        ->and(collect($warnings)->filter(fn ($text, $key) => str_starts_with($key, 'htaccess_wordpress'))->values()->all())->toBe($warning === null ? [] : [$warning]);
})->with([
    'block there' => [true, true, null],
    'written' => [false, true, 'WordPress\'s .htaccess rules were written, so its pretty links work on Apache.'],
    'could not be written' => [false, false, 'WordPress\'s .htaccess rules couldn\'t be written, so its pretty links may not work on Apache. Save Settings → Permalinks once in WordPress.'],
]);

it('names the .htaccess rules that stop working on Nginx, in the reader\'s language', function () {
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration, [
        'web_server' => 'apache',
        'htaccess' => [['path' => 'public_html/.htaccess', 'rules' => ['redirects', 'headers'], 'lines' => 2]],
    ]);

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    expect(smWarnings($migration))->toContain('Nginx doesn\'t read .htaccess files, so these rules don\'t work here: public_html/.htaccess (redirects, headers). Recreate what you still need on the site\'s Web Configuration page.')
        ->and(smWarnings($migration, 'de'))->toContain('Nginx liest keine .htaccess-Dateien, diese Regeln wirken hier also nicht: public_html/.htaccess (Weiterleitungen, Header). Legen Sie, was Sie noch brauchen, in der Webkonfiguration der Website neu an.')
        // No .htaccess block is written for Nginx: it serves WordPress's links itself.
        ->and(collect(TargetMoveFake::$commands)->contains(fn ($cmd) => in_array('flush', $cmd, true)))->toBeFalse();
});

it('names the .htaccess rules to check after a move from Apache to OpenLiteSpeed', function () {
    $migration = smConnected();
    smOnTarget('openlitespeed');
    TargetMoveFake::$meta = smMeta($migration, [
        'web_server' => 'apache',
        'htaccess' => [['path' => 'public_html/.htaccess', 'rules' => ['redirects'], 'lines' => 1]],
    ]);
    TargetMoveFake::$written[$migration->application->fresh()->documentRoot().'/.htaccess'] = "Redirect 301 /a /b\n# BEGIN WordPress\n# END WordPress\n";

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $warnings = smWarnings($migration);
    expect($warnings)->toContain('OpenLiteSpeed applies only part of what .htaccess files can hold. Check these rules on the copy: public_html/.htaccess (redirects). Recreate what doesn\'t work on the site\'s Web Configuration page.')
        ->and(collect($warnings)->keys()->contains(fn ($key) => str_starts_with($key, 'htaccess_now_applied')))->toBeFalse();
});

// ── Files received as the site user (M2, 2026-12-15) ──────────────────────────

it('receives the site\'s files as its own user, with a per-pass key it can read and not change', function () {
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration);
    $pass = app(TransferChannel::class)->passDirectory($migration);
    TargetMoveFake::$commands = [];

    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);

    $commands = TargetMoveFake::$commands;
    $index = fn (callable $match) => collect($commands)->search($match);
    $dir = $index(fn ($cmd) => $cmd === ['install', '-d', '-o', 'root', '-g', 'shop', '-m', '0750', $pass]);
    $key = $index(fn ($cmd) => $cmd[0] === 'install' && end($cmd) === $pass.'/id_ed25519' && in_array('0640', $cmd, true) && in_array('root', $cmd, true));
    $hosts = $index(fn ($cmd) => $cmd[0] === 'install' && end($cmd) === $pass.'/known_hosts' && in_array('0640', $cmd, true));
    $pull = $index(fn ($cmd) => $cmd[0] === 'rsync' && end($cmd) === $migration->application->publicHtmlPath().'/');
    $removed = $index(fn ($cmd) => $cmd === ['rm', '-rf', '--', $pass]);

    // Made before the pull, removed after it; the pull's ssh uses the pass copy.
    expect([$dir, $key, $hosts])->each->toBeInt()
        ->and($pull)->toBeGreaterThan(max($dir, $key, $hosts))
        ->and($removed)->toBeGreaterThan($pull)
        ->and(implode(' ', $commands[$pull]))->toContain('-i '.$pass.'/id_ed25519')->toContain('UserKnownHostsFile='.$pass.'/known_hosts');

    // The single files (facts, dump) are still pulled by the panel into its own folder.
    $meta = collect($commands)->first(fn ($cmd) => $cmd[0] === 'rsync' && str_ends_with((string) end($cmd), '/meta.json'));
    expect($meta)->not->toContain('-r')->and(implode(' ', $meta))->toContain(storage_path('app/site-migrations/'.$migration->uuid.'/id_ed25519'));
    Process::assertNotRan(fn ($process) => is_array($process->command) && str_ends_with((string) end($process->command), $migration->application->publicHtmlPath().'/') && ! in_array('runuser', $process->command, true));
});

it('checks every file by checksum as the site user too, and removes the pass key even when a copy fails', function () {
    $migration = smConnected();
    TargetMoveFake::$meta = smMeta($migration);
    smTarget('POST', "/{$migration->uuid}/sync")->assertStatus(202);
    TargetMoveFake::$meta = smMeta($migration, ['frozen' => true]);
    TargetMoveFake::$commands = [];

    smTarget('POST', "/{$migration->uuid}/cutover")->assertStatus(202);

    expect($migration->fresh()->status)->toBe('completed');
    Process::assertRan(fn ($process) => in_array('--checksum', (array) $process->command, true) && in_array('runuser', (array) $process->command, true)
        && ! in_array('--chown=shop:shop', (array) $process->command, true));

    $pass = app(TransferChannel::class)->passDirectory($migration);
    $failing = smConnected(['name' => 'shop2', 'domain' => 'shop2.test.example.com', 'aliases' => ['www.shop2.test.example.com'], 'system_user' => ['username' => 'shop2'], 'database' => ['name' => 'shop2_db', 'user' => 'shop2_user']]);
    TargetMoveFake::$meta = smMeta($failing);
    TargetMoveFake::$filesError = 'rsync: [receiver] mkstemp failed: Permission denied (13)';
    TargetMoveFake::$commands = [];

    smTarget('POST', "/{$failing->uuid}/sync")->assertStatus(202);

    expect($failing->fresh()->status)->toBe('failed')
        ->and(TargetMoveFake::ran('rm'))->toContain(['rm', '-rf', '--', app(TransferChannel::class)->passDirectory($failing)]);
});
