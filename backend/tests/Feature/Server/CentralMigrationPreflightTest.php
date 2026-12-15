<?php

use App\Enums\CloneStatus;
use App\Jobs\RunSiteMigration;
use App\Models\Application;
use App\Models\ApplicationDomain;
use App\Models\Cronjob;
use App\Models\Database;
use App\Models\DatabaseUser;
use App\Models\ServerCapability;
use App\Models\SiteClone;
use App\Models\StagingRun;
use App\Models\SystemUser;
use App\Models\User;
use App\Services\Server\Applications\WorkerSupervisor;
use App\Services\Server\Backups\Storage\LocalBackupFolder;
use App\Services\Server\CentralTokenManager;
use App\Services\Server\Migrations\MigrationWebServer;
use App\Services\Server\Php\PhpVersionManager;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\Process;

/**
 * Site migration preflight on the TARGET panel (routes/api/server/central-migrations.php).
 *
 * The server is faked at the process boundary, like the neighbouring Central and site-name tests:
 * what is pinned is which question each check asks the machine and what it makes of the answer —
 * above all that something on disk or in the engine the panel's tables do not know is still a
 * conflict, and that a question nobody answered is `check_failed`, never "free".
 */
class MigrationFake
{
    /** @var array<string, string> path => contents; every path also exists for a listing */
    public static array $files = [];

    /** @var array<int, string> directories whose listing sudo refuses */
    public static array $refusedDirs = [];

    /** @var array<int, string> users or groups on the box (getent) */
    public static array $accounts = [];

    public static bool $getentRefused = false;

    public static bool $engineInstalled = true;

    public static ?string $engineVersion = '10.11.6-MariaDB-0ubuntu0.24.04.1';

    /** Answers SELECT VERSION() but fails every other query (a revoked grant). */
    public static bool $engineQueriesFail = false;

    /** @var array<int, string> databases in the engine, panel-made or not */
    public static array $databases = [];

    /** @var array<int, string> account names in mysql.user */
    public static array $dbUsers = [];

    /** @var array<int, string> every SQL statement sent */
    public static array $sql = [];

    public static function reset(): void
    {
        self::$files = [];
        self::$refusedDirs = [];
        self::$accounts = [];
        self::$getentRefused = false;
        self::$engineInstalled = true;
        self::$engineVersion = '10.11.6-MariaDB-0ubuntu0.24.04.1';
        self::$engineQueriesFail = false;
        self::$databases = [];
        self::$dbUsers = [];
        self::$sql = [];
    }
}

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    User::factory()->admin()->create();
    $this->token = app(CentralTokenManager::class)->enable()['central_token'];

    ServerCapability::create([
        'stack' => 'lemp',
        'web_server' => 'nginx',
        'capabilities' => ['php' => true],
        'source' => 'installer',
        'verified_at' => now(),
    ]);

    MigrationFake::reset();

    $versions = Mockery::mock(PhpVersionManager::class);
    $versions->shouldReceive('versions')->andReturn(['8.4', '8.3'])->byDefault();
    app()->instance(PhpVersionManager::class, $versions);
    $this->phpVersions = $versions;

    // 100 GB disk, 50 GB free: plenty unless a test says otherwise.
    $folder = Mockery::mock(LocalBackupFolder::class);
    $folder->shouldReceive('space')->andReturn(['free' => 50 * 1024 ** 3, 'total' => 100 * 1024 ** 3])->byDefault();
    $folder->shouldReceive('sameDisk')->andReturn(true)->byDefault();
    app()->instance(LocalBackupFolder::class, $folder);
    $this->folder = $folder;

    Process::fake(fn ($process) => answerMigrationProbe($process));
});

function answerMigrationProbe($process)
{
    $cmd = (array) $process->command;

    if (($cmd[0] ?? null) === 'sudo') {
        $cmd = array_slice($cmd, 2);
    }

    $bin = $cmd[0] ?? '';

    if ($bin === 'find') {
        // Every starting point: the arguments up to the first test (`-maxdepth`, `-mindepth`, …).
        $dirs = collect(array_slice($cmd, 1))->reject(fn ($arg) => $arg === '-H')
            ->takeUntil(fn ($arg) => str_starts_with((string) $arg, '-'))->values()->all();
        $dir = (string) ($dirs[0] ?? '');

        if (array_intersect($dirs, MigrationFake::$refusedDirs) !== []) {
            return Process::result(errorOutput: 'sudo: a password is required', exitCode: 1);
        }

        $nameAt = array_search('-name', $cmd, true);
        $name = $nameAt !== false && ! in_array('(', $cmd, true) ? $cmd[$nameAt + 1] : null;
        $basenames = in_array('-printf', $cmd, true);

        $entries = [];

        foreach (array_keys(MigrationFake::$files) as $path) {
            if (in_array(dirname($path), $dirs, true) && ($name === null || basename($path) === $name)) {
                $entries[] = $basenames ? basename($path) : $path;
            }
        }

        return Process::result(output: implode("\n", $entries));
    }

    if ($bin === 'cat') {
        return array_key_exists($cmd[1], MigrationFake::$files)
            ? Process::result(output: MigrationFake::$files[$cmd[1]])
            : Process::result(errorOutput: "cat: {$cmd[1]}: No such file or directory", exitCode: 1);
    }

    if ($bin === 'getent') {
        if (MigrationFake::$getentRefused) {
            return Process::result(errorOutput: 'sudo: a password is required', exitCode: 1);
        }

        return in_array($cmd[2], MigrationFake::$accounts, true)
            ? Process::result(output: "{$cmd[2]}:x:1500:1500::/home/{$cmd[2]}:/bin/bash")
            : Process::result(exitCode: 2);
    }

    if ($bin === 'dpkg-query') {
        return MigrationFake::$engineInstalled
            ? Process::result(output: 'install ok installed')
            : Process::result(exitCode: 1);
    }

    if (in_array($bin, ['mysql', 'mariadb'], true)) {
        $sql = (string) $process->input;
        MigrationFake::$sql[] = $sql;

        if (str_contains($sql, 'SELECT VERSION()')) {
            return MigrationFake::$engineVersion === null
                ? Process::result(errorOutput: "ERROR 2002 (HY000): Can't connect to local server", exitCode: 1)
                : Process::result(output: MigrationFake::$engineVersion);
        }

        if (MigrationFake::$engineQueriesFail) {
            return Process::result(errorOutput: 'ERROR 1142 (42000): SELECT command denied', exitCode: 1);
        }

        if (preg_match("/schema_name = '([^']+)'/", $sql, $m)) {
            return Process::result(output: in_array($m[1], MigrationFake::$databases, true) ? 'db_exists' : 'db_free');
        }

        if (preg_match("/mysql\\.user WHERE user = '([^']+)'/", $sql, $m)) {
            return Process::result(output: in_array($m[1], MigrationFake::$dbUsers, true) ? 'user_exists' : 'user_free');
        }
    }

    return Process::result(exitCode: 0);
}

/**
 * A body every check passes on the fake server.
 *
 * @return array<string, mixed>
 */
function migrationBody(array $overrides = []): array
{
    return array_replace_recursive([
        'site_type' => 'wordpress',
        'web_server' => 'nginx',
        'php_version' => '8.3',
        'name' => 'shop',
        'domain' => 'shop.example.com',
        'aliases' => ['www.shop.example.com'],
        'system_user' => ['mode' => 'new', 'username' => 'shop'],
        'database' => ['engine' => 'mariadb', 'version' => '10.11', 'name' => 'shop_db', 'user' => 'shop_user'],
        'size_bytes' => ['files' => 524288000, 'database' => 104857600],
    ], $overrides);
}

function preflight(array $body, ?string $token = null)
{
    return test()->postJson('/api/central/migrations/preflight', $body, [
        'Authorization' => 'Bearer '.($token ?? test()->token),
    ]);
}

function migrationOwner(string $username = 'siteowner'): SystemUser
{
    // A panel user has its account on the box.
    MigrationFake::$accounts[] = $username;

    return SystemUser::create(['username' => $username, 'home_path' => "/home/{$username}"]);
}

function migrationSite(string $name, string $slug, string $domain): Application
{
    $site = Application::forceCreate([
        'system_user_id' => (SystemUser::first() ?? migrationOwner())->id,
        'name' => $name, 'slug' => $slug, 'domain' => $domain,
        'site_type' => 'php', 'serving_profile' => 'php', 'status' => 'active',
        'web_root' => '/', 'php_version' => '8.4',
    ]);

    ApplicationDomain::query()->firstOrCreate(['application_id' => $site->id, 'domain' => $domain], ['type' => 'primary']);

    return $site;
}

// ── Access ──────────────────────────────────────────────────────────────────

it('is not there for anyone but Central', function () {
    $admin = User::where('is_admin', true)->first();

    $this->postJson('/api/central/migrations/preflight', migrationBody())->assertUnauthorized();
    preflight(migrationBody(), 'not-the-token')->assertUnauthorized();
    // An administrator's own session is not Central: the route is not there for them.
    $this->actingAs($admin)->postJson('/api/central/migrations/preflight', migrationBody())->assertNotFound();
});

it('answers 200 with every check when the site can move here', function () {
    preflight(migrationBody())
        ->assertOk()
        ->assertJsonPath('data.ok', true)
        ->assertJsonPath('data.checks.*.check', ['lock', 'name', 'domain', 'system_user', 'database', 'runtime', 'web_server', 'disk', 'php_settings', 'certificate', 'background_jobs'])
        // The carry-over checks only describe what the body sends; this one sends none of them.
        ->assertJsonPath('data.checks.*.status', [...array_fill(0, 8, 'ok'), 'skipped', 'skipped', 'skipped'])
        // 600 MB × 1.2 needed; 50 GB free less the 10 GB reserve.
        ->assertJsonPath('data.checks.7.detail', '40.0 GB free, 720.0 MB needed');
});

it('skips the database check for a site without one', function () {
    preflight(migrationBody(['database' => null]))
        ->assertOk()
        ->assertJsonPath('data.checks.4', ['check' => 'database', 'status' => 'skipped', 'detail' => null]);

    expect(MigrationFake::$sql)->toBe([]);
});

it('refuses a malformed body as a plain validation error', function () {
    preflight(migrationBody(['domain' => 'not a domain', 'system_user' => ['mode' => 'adopt'], 'database' => ['name' => 'drop;table']]))
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['domain', 'system_user.mode', 'database.name'])
        ->assertJsonMissingPath('codes');
});

// ── Site name ───────────────────────────────────────────────────────────────

it('refuses a name the panel already has, with the next free one', function () {
    migrationSite('shop', 'shop', 'old.example.com');

    preflight(migrationBody())
        ->assertUnprocessable()
        ->assertJsonPath('errors.name.0', 'A site named “shop” already exists on this server.')
        ->assertJsonPath('codes.name', 'name_taken')
        ->assertJsonPath('suggestions.name', 'shop-2');
});

it('refuses a name a vhost the panel did not create already has', function () {
    MigrationFake::$files['/etc/nginx/sites-available/shop.conf'] = "server {\n  server_name other.example.org;\n}\n";

    preflight(migrationBody())
        ->assertUnprocessable()
        ->assertJsonPath('codes.name', 'name_taken_on_disk')
        ->assertJsonPath('errors.name.0', 'The name “shop” is used by a file on this server the panel didn\'t create (web server config shop).')
        ->assertJsonPath('suggestions.name', 'shop-2');
});

it('refuses a name a PHP pool the panel did not create already has', function () {
    MigrationFake::$files['/etc/php/8.3/fpm/pool.d/shop.conf'] = "[shop]\n";

    preflight(migrationBody())
        ->assertJsonPath('codes.name', 'name_taken_on_disk')
        ->assertJsonPath('errors.name.0', 'The name “shop” is used by a file on this server the panel didn\'t create (PHP pool shop.conf).');
});

it('never suggests a name that is itself taken', function () {
    migrationSite('shop', 'shop', 'old.example.com');
    migrationSite('shop-2', 'shop-2', 'old2.example.com');
    // shop-3 is free in the table but not on disk.
    MigrationFake::$files['/etc/nginx/sites-available/shop-3.conf'] = '';

    preflight(migrationBody())->assertJsonPath('suggestions.name', 'shop-4');
});

it('refuses a name that leaves no usable slug', function () {
    preflight(migrationBody(['name' => '★★★']))
        ->assertJsonPath('codes.name', 'name_invalid')
        ->assertJsonPath('errors.name.0', '“★★★” can\'t be used as a site name.')
        ->assertJsonMissingPath('suggestions.name');
});

it('refuses a folder already under the chosen existing owner', function () {
    migrationOwner('siteowner');
    MigrationFake::$files['/home/siteowner/shop'] = '';

    preflight(migrationBody(['system_user' => ['mode' => 'existing', 'username' => 'siteowner']]))
        ->assertJsonPath('codes.name', 'name_folder_exists')
        ->assertJsonPath('errors.name.0', 'The folder /home/siteowner/shop already exists on this server. Choose another site name.')
        ->assertJsonPath('suggestions.name', 'shop-2');
});

it('reports a name it could not check instead of calling it free', function () {
    MigrationFake::$refusedDirs = ['/etc/nginx/sites-available'];

    preflight(migrationBody())
        ->assertJsonPath('codes.name', 'check_failed')
        ->assertJsonPath('errors.name.0', 'Couldn\'t check the site name on this server: the server didn\'t answer.');
});

it('treats a directory that does not exist as empty, not as unchecked', function () {
    // PHP 8.3 installed without FPM has no pool.d: nothing can collide there.
    Process::fake(function ($process) {
        $cmd = (array) $process->command;

        return ($cmd[0] ?? null) === 'find' && in_array('/etc/php/8.3/fpm/pool.d', $cmd, true)
            ? Process::result(errorOutput: "find: '/etc/php/8.3/fpm/pool.d': No such file or directory", exitCode: 1)
            : answerMigrationProbe($process);
    });

    preflight(migrationBody())->assertOk();
});

it('does not read a missing find tool as a missing directory', function () {
    // sudo prints the same words when the program itself is not there: nothing was listed.
    Process::fake(function ($process) {
        $cmd = (array) $process->command;

        return ($cmd[0] ?? null) === 'find' && in_array('/etc/php/8.3/fpm/pool.d', $cmd, true)
            ? Process::result(errorOutput: 'sudo: unable to execute /usr/bin/find: No such file or directory', exitCode: 1)
            : answerMigrationProbe($process);
    });

    preflight(migrationBody())->assertUnprocessable()->assertJsonPath('codes.name', 'check_failed');
});

// ── Domains ─────────────────────────────────────────────────────────────────

it('refuses a domain another site holds, naming that site', function () {
    migrationSite('Old shop', 'shop-old', 'shop.example.com');

    preflight(migrationBody())
        ->assertJsonPath('codes.domain', 'domain_taken')
        ->assertJsonPath('errors.domain.0', 'shop.example.com is already used by the site “Old shop” on this server.')
        ->assertJsonMissingPath('suggestions.domain');
});

it('refuses an alias another site holds as its alias', function () {
    $site = migrationSite('Blog', 'blog', 'blog.example.com');
    ApplicationDomain::create(['application_id' => $site->id, 'domain' => 'www.shop.example.com', 'type' => 'alias']);

    preflight(migrationBody())
        ->assertJsonPath('codes', ['aliases.0' => 'domain_taken'])
        ->assertJson(['errors' => ['aliases.0' => ['www.shop.example.com is already used by the site “Blog” on this server.']]]);
});

it('refuses a domain only a vhost on disk claims', function () {
    MigrationFake::$files['/etc/nginx/sites-available/legacy'] = "server {\n  listen 80;\n  server_name legacy.example.org www.shop.example.com;\n  root /var/www/legacy;\n}\n";

    preflight(migrationBody())
        ->assertJsonPath('codes', ['aliases.0' => 'domain_taken_on_disk'])
        ->assertJson(['errors' => ['aliases.0' => ['www.shop.example.com is in a web server config on this server that the panel didn\'t create (/etc/nginx/sites-available/legacy).']]]);
});

it('still sees hand-made vhosts when an optional config folder does not exist, and lists linked files too', function () {
    MigrationFake::$files['/etc/nginx/sites-enabled/handmade.conf'] = "server {\n  server_name \"www.shop.example.com\";\n}\n";
    $finds = [];

    // nginx without a conf.d folder; every listing recorded.
    Process::fake(function ($process) use (&$finds) {
        $cmd = (array) $process->command;
        $plain = ($cmd[0] ?? null) === 'sudo' ? array_slice($cmd, 2) : $cmd;

        if (($plain[0] ?? null) === 'find' && in_array('-maxdepth', $plain, true) && ! in_array('-name', $plain, true)) {
            $finds[] = $plain;

            if (in_array('/etc/nginx/conf.d', $plain, true)) {
                return Process::result(errorOutput: 'find: ‘/etc/nginx/conf.d’: No such file or directory', exitCode: 1);
            }
        }

        return answerMigrationProbe($process);
    });

    // A quoted server_name is the same name.
    preflight(migrationBody())->assertJson(['codes' => ['aliases.0' => 'domain_taken_on_disk']]);

    // A link to a file kept elsewhere is live config too: `-xtype f`, not `-type f`.
    $listings = collect($finds)->filter(fn ($c) => in_array('/etc/nginx/sites-enabled', $c, true) && ! in_array('-printf', $c, true));
    expect($listings)->not->toBeEmpty()
        ->and($listings->every(fn ($c) => in_array('-xtype', $c, true) && ! in_array('-type', $c, true)))->toBeTrue();
});

it('finds a domain the panel saved in another case', function () {
    $site = migrationSite('Blog', 'blog', 'blog.example.com');
    ApplicationDomain::create(['application_id' => $site->id, 'domain' => 'WWW.Shop.Example.com', 'type' => 'alias']);

    preflight(migrationBody())->assertJsonPath('codes', ['aliases.0' => 'domain_taken']);
});

it('refuses a domain and a name only a file dropped straight into sites-enabled or conf.d claims', function () {
    // Found live (2026-12-14): a hand-made file in sites-enabled is live config, not a link.
    MigrationFake::$files['/etc/nginx/sites-enabled/handmade.conf'] = "server {\n  listen 80;\n  server_name www.shop.example.com;\n}\n";
    MigrationFake::$files['/etc/nginx/sites-enabled/shop.conf'] = "server {\n  server_name other.example.org;\n}\n";

    preflight(migrationBody())
        ->assertJsonPath('codes.name', 'name_taken_on_disk')
        ->assertJsonPath('codes.aliases\.0', null)
        ->assertJson(['codes' => ['aliases.0' => 'domain_taken_on_disk']])
        ->assertJson(['errors' => ['aliases.0' => ['www.shop.example.com is in a web server config on this server that the panel didn\'t create (/etc/nginx/sites-enabled/handmade.conf).']]]);

    unset(MigrationFake::$files['/etc/nginx/sites-enabled/handmade.conf'], MigrationFake::$files['/etc/nginx/sites-enabled/shop.conf']);
    MigrationFake::$files['/etc/nginx/conf.d/legacy.conf'] = "server {\n  server_name shop.example.com;\n}\n";

    preflight(migrationBody())->assertJson(['codes' => ['domain' => 'domain_taken_on_disk']]);
});

it('does not take a longer name for the domain', function () {
    // `shop.example.com` inside `myshop.example.com` or `shop.example.com.au` is not a claim.
    MigrationFake::$files['/etc/nginx/sites-available/legacy'] = "server { server_name myshop.example.com shop.example.com.au; }\n";

    preflight(migrationBody())->assertOk();
});

it('reports domains it could not check instead of calling them free', function () {
    MigrationFake::$files['/etc/nginx/sites-available/legacy'] = 'server { server_name legacy.test; }';
    // Readable listing, unreadable file: cat answers nothing.
    Process::fake(function ($process) {
        $cmd = (array) $process->command;

        return ($cmd[0] ?? null) === 'cat'
            ? Process::result(errorOutput: 'sudo: a password is required', exitCode: 1)
            : answerMigrationProbe($process);
    });

    preflight(migrationBody())
        ->assertJsonPath('codes.domain', 'check_failed')
        ->assertJsonPath('errors.domain.0', 'Couldn\'t check the domains on this server: the server didn\'t answer.');
});

// ── System user ─────────────────────────────────────────────────────────────

it('refuses a new system user the panel already has, with a free name', function () {
    migrationOwner('shop');

    preflight(migrationBody())
        ->assertJsonPath('codes', ['system_user.username' => 'system_user_taken'])
        ->assertJson(['errors' => ['system_user.username' => ['A system user “shop” already exists on this server. Choose another name, or pick that user as the site owner on purpose.']]])
        ->assertJson(['suggestions' => ['system_user.username' => 'shop-2']]);
});

it('refuses a new system user only the operating system knows', function () {
    // Made by hand or another tool: no panel row. v7 silently reused exactly this account.
    MigrationFake::$accounts = ['shop', 'shop-2'];

    preflight(migrationBody())
        ->assertJsonPath('codes', ['system_user.username' => 'system_user_taken'])
        ->assertJson(['suggestions' => ['system_user.username' => 'shop-3']]);
});

it('refuses a new system user whose home folder is already there, which a cancel would delete', function () {
    // Left by an account deleted without -r, or made by hand: `useradd -m` would take it over and
    // the cancel's `userdel -r` remove it with everything in it.
    MigrationFake::$files['/home/shop'] = '';

    preflight(migrationBody())
        ->assertJsonPath('codes', ['system_user.username' => 'system_user_home_exists'])
        ->assertJson(['errors' => ['system_user.username' => ['The folder /home/shop already exists on this server, but there is no system user “shop”. Choose another name: a new user must not take over a folder the move didn\'t create.']]])
        ->assertJson(['suggestions' => ['system_user.username' => 'shop-2']]);

    // Could not look: not free either.
    MigrationFake::$refusedDirs = ['/home'];

    expect(preflight(migrationBody())->json('codes')['system_user.username'] ?? null)->toBe('check_failed');
});

it('refuses a reserved system user name', function () {
    preflight(migrationBody(['system_user' => ['username' => 'www-data']]))
        ->assertJsonPath('codes', ['system_user.username' => 'system_user_reserved'])
        ->assertJson(['errors' => ['system_user.username' => ['“www-data” is reserved on this server and can\'t own a site.']]]);
});

it('reads only find\'s own "no such folder" about the owner\'s home as empty', function (string $stderr, ?string $code) {
    migrationOwner('ghost');
    Process::fake(fn ($process) => in_array('/home/ghost', (array) $process->command, true)
        ? Process::result(errorOutput: $stderr, exitCode: 1)
        : answerMigrationProbe($process));

    $response = preflight(migrationBody(['system_user' => ['mode' => 'existing', 'username' => 'ghost']]));

    expect($response->json('codes.name'))->toBe($code);
})->with([
    'the home is not there' => ['find: ‘/home/ghost’: No such file or directory', null],
    'find itself is missing' => ['sudo: unable to execute /usr/bin/find: No such file or directory', 'check_failed'],
    'unreadable' => ['find: ‘/home/ghost’: Permission denied', 'check_failed'],
]);

it('uses an existing system user only when it exists in the panel', function () {
    preflight(migrationBody(['system_user' => ['mode' => 'existing', 'username' => 'ghost']]))
        ->assertJsonPath('codes', ['system_user.username' => 'system_user_missing'])
        ->assertJson(['errors' => ['system_user.username' => ['There is no system user “ghost” on this server.']]]);

    migrationOwner('ghost');

    preflight(migrationBody(['system_user' => ['mode' => 'existing', 'username' => 'ghost']]))->assertOk();
});

it('refuses an existing system user whose account is not on the server, or cannot be checked', function () {
    // In the panel, but the account was removed by hand: provisioning would fail later.
    SystemUser::create(['username' => 'stale', 'home_path' => '/home/stale']);

    preflight(migrationBody(['system_user' => ['mode' => 'existing', 'username' => 'stale']]))
        ->assertJsonPath('codes', ['system_user.username' => 'system_user_not_on_server'])
        ->assertJson(['errors' => ['system_user.username' => ['The system user “stale” is in the panel, but its account doesn\'t exist on this server. Fix it in System Users, or pick another user.']]]);

    MigrationFake::$getentRefused = true;

    preflight(migrationBody(['system_user' => ['mode' => 'existing', 'username' => 'stale']]))
        ->assertJsonPath('codes', ['system_user.username' => 'check_failed']);
});

it('reports a system user it could not check instead of calling it free', function () {
    MigrationFake::$getentRefused = true;

    $response = preflight(migrationBody())->assertJsonPath('codes', ['system_user.username' => 'check_failed']);

    expect((array) $response->json('suggestions'))->toBe([]);
});

// ── Database ────────────────────────────────────────────────────────────────

it('refuses a database name the panel already has', function () {
    Database::create(['name' => 'shop_db', 'engine' => 'mariadb']);

    preflight(migrationBody())
        ->assertJsonPath('codes', ['database.name' => 'db_taken'])
        ->assertJson(['errors' => ['database.name' => ['A database “shop_db” already exists on this server.']]])
        ->assertJson(['suggestions' => ['database.name' => 'shop_db_2']]);
});

it('refuses a database name only the engine knows', function () {
    MigrationFake::$databases = ['shop_db', 'shop_db_2'];

    preflight(migrationBody())
        ->assertJsonPath('codes', ['database.name' => 'db_taken_on_engine'])
        ->assertJson(['errors' => ['database.name' => ['A database “shop_db” already exists in MariaDB on this server (not created by the panel).']]])
        ->assertJson(['suggestions' => ['database.name' => 'shop_db_3']]);
});

it('refuses a database user the panel already has', function () {
    $db = Database::create(['name' => 'other_db', 'engine' => 'mariadb']);
    DatabaseUser::create(['database_id' => $db->id, 'username' => 'shop_user', 'password' => 'x', 'host' => 'localhost']);

    preflight(migrationBody())
        ->assertJsonPath('codes', ['database.user' => 'db_user_taken'])
        ->assertJson(['errors' => ['database.user' => ['A database user “shop_user” already exists on this server.']]])
        ->assertJson(['suggestions' => ['database.user' => 'shop_user_2']]);
});

it('refuses a database user only the engine knows, at any host', function () {
    // v7 had this check commented out.
    MigrationFake::$dbUsers = ['shop_user'];

    preflight(migrationBody())
        ->assertJsonPath('codes', ['database.user' => 'db_user_taken_on_engine'])
        ->assertJson(['errors' => ['database.user' => ['A database user “shop_user” already exists in MariaDB on this server (not created by the panel).']]])
        ->assertJson(['suggestions' => ['database.user' => 'shop_user_2']]);

    // Asked by name alone, not `user@localhost`.
    expect(collect(MigrationFake::$sql)->first(fn ($sql) => str_contains($sql, "user = 'shop_user'")))
        ->not->toContain('host =');
});

it('refuses an engine that is not installed', function () {
    MigrationFake::$engineInstalled = false;

    preflight(migrationBody())
        ->assertJsonPath('codes', ['database.engine' => 'db_engine_missing'])
        ->assertJson(['errors' => ['database.engine' => ['MariaDB isn\'t installed on this server. Install it from Setup first.']]]);
});

it('refuses moving to an older engine version', function () {
    MigrationFake::$engineVersion = '10.6.18-MariaDB';

    preflight(migrationBody())
        ->assertJsonPath('codes', ['database.version' => 'db_version_older'])
        ->assertJson(['errors' => ['database.version' => ['This server has MariaDB 10.6.18, older than the source\'s 10.11. Moving to an older version isn\'t supported.']]]);

    // A newer patch release of the same minor is not older.
    MigrationFake::$engineVersion = '10.11.2-MariaDB';
    preflight(migrationBody(['database' => ['version' => '10.11.9']]))->assertOk();
});

it('reports an engine that does not answer instead of calling names free', function () {
    MigrationFake::$engineVersion = null;

    preflight(migrationBody())
        ->assertJsonPath('codes', ['database.engine' => 'check_failed'])
        ->assertJson(['errors' => ['database.engine' => ['Couldn\'t check the database on this server: MariaDB is installed but not answering.']]]);
});

it('reports a database name and user it could not look up', function () {
    MigrationFake::$engineQueriesFail = true;

    preflight(migrationBody())
        ->assertJsonPath('codes', ['database.name' => 'check_failed', 'database.user' => 'check_failed']);
});

it('reads an engine answer that is neither "exists" nor "free" as unknown, never as free', function () {
    // Exit 0 with nothing printed (or anything else): the engine did not say the name is free.
    Process::fake(fn ($process) => array_intersect((array) $process->command, ['mysql', 'mariadb']) !== []
        && preg_match('/schema_name = |mysql\\.user WHERE user = /', (string) $process->input) === 1
            ? Process::result(output: '')
            : answerMigrationProbe($process));

    preflight(migrationBody())
        ->assertJsonPath('codes', ['database.name' => 'check_failed', 'database.user' => 'check_failed']);
});

// ── Runtime ─────────────────────────────────────────────────────────────────

it('refuses a PHP version this server does not have', function () {
    preflight(migrationBody(['php_version' => '7.4']))
        ->assertJsonPath('codes', ['php_version' => 'php_missing'])
        ->assertJsonPath('errors.php_version.0', 'PHP 7.4 isn\'t installed on this server. Install it from PHP Settings first.');
});

it('reports PHP versions it could not read instead of allowing any', function () {
    $this->phpVersions->shouldReceive('versions')->andReturn([]);

    preflight(migrationBody())->assertJsonPath('codes', ['php_version' => 'check_failed']);
});

// ── Web server pairs (2026-12-15) ────────────────────────────────────────────

/** This server's web server and stack, as the pair check sees them. */
function asTarget(string $webServer, string $stack): void
{
    test()->partialMock(MigrationWebServer::class, fn ($mock) => $mock
        ->shouldReceive('target')->andReturn($webServer)
        ->shouldReceive('targetStack')->andReturn($stack));
}

function webServerCheck($response): array
{
    return collect($response->json('data.checks'))->firstWhere('check', 'web_server') ?? [];
}

it('moves between web servers by pair: same and Apache ↔ OpenLiteSpeed freely, Nginx ↔ the others on confirmation', function (string $source, string $target, string $stack, string $status) {
    asTarget($target, $stack);

    expect(webServerCheck(preflight(migrationBody(['web_server' => $source]))->assertOk())['status'])->toBe($status);
})->with([
    'nginx → nginx' => ['nginx', 'nginx', 'lemp', 'ok'],
    'apache → apache' => ['apache', 'apache', 'lamp', 'ok'],
    'apache → openlitespeed' => ['apache', 'openlitespeed', 'ols', 'ok'],
    'openlitespeed → apache' => ['openlitespeed', 'apache', 'lamp', 'ok'],
    'apache → nginx' => ['apache', 'nginx', 'lemp', 'needs_confirmation'],
    'openlitespeed → nginx' => ['openlitespeed', 'nginx', 'lemp', 'needs_confirmation'],
    'nginx → apache' => ['nginx', 'apache', 'lamp', 'needs_confirmation'],
    'nginx → openlitespeed' => ['nginx', 'openlitespeed', 'ols', 'needs_confirmation'],
]);

it('still refuses a MERN or Docker server at either end', function (string $sourceStack, string $targetStack, string $message) {
    asTarget('nginx', $targetStack);

    preflight(migrationBody(['web_server' => 'nginx', 'stack' => $sourceStack]))
        ->assertUnprocessable()
        ->assertJsonPath('codes.web_server', 'web_server_different')
        ->assertJsonPath('errors.web_server.0', $message);
})->with([
    'to MERN' => ['lemp', 'mern', 'This server runs Nginx (MERN); the source runs Nginx. Moving between different web servers isn\'t supported yet.'],
    'to Docker' => ['lemp', 'docker', 'This server runs Nginx (Docker); the source runs Nginx. Moving between different web servers isn\'t supported yet.'],
    'from MERN' => ['mern', 'lemp', 'This server runs Nginx; the source runs Nginx (MERN). Moving between different web servers isn\'t supported yet.'],
    'from Docker' => ['docker', 'lemp', 'This server runs Nginx; the source runs Nginx (Docker). Moving between different web servers isn\'t supported yet.'],
]);

it('names the .htaccess files whose rules stop working on Nginx, and the hand-edited configuration', function () {
    $check = webServerCheck(preflight(migrationBody([
        'web_server' => 'apache',
        'htaccess' => [
            ['path' => 'public_html/.htaccess', 'rules' => ['redirects', 'headers'], 'lines' => 3],
            ['path' => 'public_html/private/.htaccess', 'rules' => ['access'], 'lines' => 1],
        ],
        'web_config' => ['custom' => true, 'files' => ['/etc/apache2/sites-available/shop.conf']],
    ]))->assertOk());

    expect($check)->toBe(['check' => 'web_server', 'status' => 'needs_confirmation', 'detail' => 'Apache → Nginx needs your confirmation: Nginx doesn\'t read .htaccess files, so the rules in them stop working on this server.'
        .' Files with rules of their own: public_html/.htaccess (redirects, headers), public_html/private/.htaccess (access rules). Recreate what you still need on the site\'s Web Configuration page after the move.'
        .' The site\'s hand-edited web configuration (/etc/apache2/sites-available/shop.conf) isn\'t copied; this server writes its own.',
        // For Central: the rules may not work, and in which files.
        'htaccess_rules_may_not_work' => true,
        'htaccess_files' => ['public_html/.htaccess', 'public_html/private/.htaccess'],
    ]);

    expect(webServerCheck(preflight(migrationBody(['web_server' => 'apache', 'htaccess' => []])))['detail'])->toContain('None of the site\'s .htaccess files has rules beyond WordPress\'s own.');

    $german = collect($this->postJson('/api/central/migrations/preflight', migrationBody(['web_server' => 'apache', 'htaccess' => [['path' => 'public_html/.htaccess', 'rules' => ['redirects']]]]), ['Authorization' => 'Bearer '.$this->token, 'Accept-Language' => 'de'])->json('data.checks'))->firstWhere('check', 'web_server');
    expect($german['detail'])->toContain('public_html/.htaccess (Weiterleitungen)');

});

it('says Nginx rules are not carried to Apache or OpenLiteSpeed, and which ignored .htaccess files start to apply', function () {
    asTarget('openlitespeed', 'ols');

    $check = webServerCheck(preflight(migrationBody(['web_server' => 'nginx', 'htaccess' => [['path' => 'public_html/old/.htaccess', 'rules' => ['rewrite']]]])));

    expect($check['status'])->toBe('needs_confirmation')
        ->and($check['detail'])->toBe('Nginx → OpenLiteSpeed needs your confirmation: the site\'s Nginx rules aren\'t copied; this server writes its own OpenLiteSpeed configuration. These .htaccess files have rules Nginx ignored, which start to apply here: public_html/old/.htaccess (rewrites).');

    // Apache → OpenLiteSpeed with rules of its own: confirmation (Dipali, 2026-12-15), because
    // OpenLiteSpeed ignores some (a copied Redirect did nothing there, live); the files are named.
    asTarget('openlitespeed', 'ols');
    $check = webServerCheck(preflight(migrationBody(['web_server' => 'apache', 'htaccess' => [['path' => 'public_html/.htaccess', 'rules' => ['redirects']]]])));
    expect($check['status'])->toBe('needs_confirmation')
        ->and($check['htaccess_rules_may_not_work'])->toBeTrue()
        ->and($check['htaccess_files'])->toBe(['public_html/.htaccess'])
        ->and($check['detail'])->toBe('Apache → OpenLiteSpeed needs your confirmation: OpenLiteSpeed ignores some .htaccess rules (in tests, redirects, including RewriteRule … [R=301], did nothing there), so the site\'s own rules may not work after the move. Files with rules of their own: public_html/.htaccess (redirects). Recreate what you still need on the site\'s Web Configuration page after the move.');

    // Without rules of its own: as before, no confirmation, no flag.
    asTarget('openlitespeed', 'ols');
    $check = webServerCheck(preflight(migrationBody(['web_server' => 'apache', 'htaccess' => []])));
    expect($check['status'])->toBe('ok')
        ->and($check['htaccess_rules_may_not_work'])->toBeFalse()
        ->and($check['htaccess_files'])->toBe([])
        ->and($check['detail'])->toStartWith('Apache → OpenLiteSpeed: OpenLiteSpeed applies only part of what .htaccess files can hold');

    // OpenLiteSpeed → Apache: everything in the files applies again.
    asTarget('apache', 'lamp');
    $check = webServerCheck(preflight(migrationBody(['web_server' => 'openlitespeed', 'htaccess' => [['path' => 'public_html/.htaccess', 'rules' => ['headers']]]])));
    expect($check['status'])->toBe('ok')
        ->and($check['detail'])->toBe('OpenLiteSpeed → Apache: Apache reads every rule in .htaccess files, including any OpenLiteSpeed ignored. This server writes its own configuration for the site. These .htaccess files have rules OpenLiteSpeed ignored, which start to apply here: public_html/.htaccess (headers).');
});

it('puts the web server pair in the notes', function () {
    asTarget('nginx', 'lemp');

    $note = collect(preflight(migrationBody(['web_server' => 'openlitespeed', 'htaccess' => [['path' => 'public_html/.htaccess', 'rules' => ['redirects']]]]))->json('data.notes'))->firstWhere('code', 'require_web_server');
    expect($note['message'])->toStartWith('OpenLiteSpeed → Nginx needs your confirmation:')->toContain('public_html/.htaccess (redirects)');

    asTarget('nginx', 'mern');
    $blocked = collect(preflight(migrationBody())->json('notes'))->firstWhere('code', 'require_web_server');
    expect($blocked['message'])->toBe('The site can\'t move from Nginx to Nginx: WordPress and PHP sites can\'t move to or from a MERN or Docker server.');
});

it('reads only the rules a .htaccess adds to WordPress\'s own block', function () {
    $wordpress = "# BEGIN WordPress\n<IfModule mod_rewrite.c>\nRewriteEngine On\nRewriteBase /\nRewriteRule ^index\\.php$ - [L]\nRewriteCond %{REQUEST_FILENAME} !-f\nRewriteRule . /index.php [L]\n</IfModule>\n# END WordPress\n";

    expect(MigrationWebServer::classify($wordpress))->toBe(['rules' => [], 'lines' => 0])
        ->and(MigrationWebServer::classify("# only a comment\n\n<IfModule x>\nRewriteEngine On\n</IfModule>\n"))->toBe(['rules' => [], 'lines' => 0])
        ->and(MigrationWebServer::classify("Redirect 301 /old /new\nRewriteEngine On\nRewriteRule ^shop/(.*)$ https://example.com/$1 [R=301,L]\nRewriteRule ^p/(.*)$ index.php?p=$1 [L]\n<Files secret.txt>\nRequire all denied\n</Files>\nHeader set X-Frame-Options SAMEORIGIN\nphp_value upload_max_filesize 64M\nAuthType Basic\nExpiresActive On\nErrorDocument 404 /404.html\nOptions -Indexes\nAddType application/wasm .wasm\nSetEnv FOO bar\n".$wordpress))
        ->toBe(['rules' => ['redirects', 'rewrite', 'access', 'headers', 'php_settings', 'auth', 'caching', 'error_pages', 'options', 'mime', 'other'], 'lines' => 12]);
});

it('creates a migration across Nginx and Apache only when the user confirmed it', function () {
    Bus::fake([RunSiteMigration::class]);
    $body = migrationBody(['web_server' => 'apache', 'source' => ['host' => '198.51.100.20', 'domain' => 'shop.example.com']]);

    $this->postJson('/api/central/migrations', $body, ['Authorization' => 'Bearer '.$this->token])
        ->assertUnprocessable()
        ->assertJsonPath('codes', ['confirm_web_server_change' => 'web_server_change_needs_confirmation'])
        ->assertJsonPath('errors.confirm_web_server_change.0', 'This move changes the web server from Apache to Nginx. Read what changes in the web server check, then confirm the change to start.');
    expect(Application::count())->toBe(0);

    // The preflight itself never refuses over it: it only says so.
    preflight($body)->assertOk();

    $this->postJson('/api/central/migrations', $body + ['confirm_web_server_change' => true], ['Authorization' => 'Bearer '.$this->token])->assertStatus(202);
    expect(Application::count())->toBe(1);
});

it('needs the confirmation from Apache to OpenLiteSpeed only when the site has .htaccess rules of its own', function () {
    Bus::fake([RunSiteMigration::class]);
    asTarget('openlitespeed', 'ols');
    $body = migrationBody(['web_server' => 'apache', 'htaccess' => [['path' => 'public_html/.htaccess', 'rules' => ['redirects']]], 'source' => ['host' => '198.51.100.20', 'domain' => 'shop.example.com']]);

    $this->postJson('/api/central/migrations', $body, ['Authorization' => 'Bearer '.$this->token])
        ->assertUnprocessable()
        ->assertJsonPath('codes', ['confirm_web_server_change' => 'web_server_change_needs_confirmation'])
        ->assertJsonPath('errors.confirm_web_server_change.0', 'This move changes the web server from Apache to OpenLiteSpeed. Read what changes in the web server check, then confirm the change to start.');
    expect(Application::count())->toBe(0);

    $this->postJson('/api/central/migrations', $body + ['confirm_web_server_change' => true], ['Authorization' => 'Bearer '.$this->token])->assertStatus(202);
    expect(Application::count())->toBe(1);
});

it('flags .htaccess rules only on moves that may break them', function (string $source, string $target, string $stack, bool $flag) {
    asTarget($target, $stack);

    $check = webServerCheck(preflight(migrationBody(['web_server' => $source, 'htaccess' => [['path' => 'public_html/.htaccess', 'rules' => ['redirects']]]])));

    expect($check['htaccess_rules_may_not_work'])->toBe($flag)
        ->and($check['htaccess_files'])->toBe($flag ? ['public_html/.htaccess'] : []);
})->with([
    'apache → nginx' => ['apache', 'nginx', 'lemp', true],
    'openlitespeed → nginx' => ['openlitespeed', 'nginx', 'lemp', true],
    'apache → openlitespeed' => ['apache', 'openlitespeed', 'ols', true],
    'openlitespeed → apache' => ['openlitespeed', 'apache', 'lamp', false],
    'apache → apache' => ['apache', 'apache', 'lamp', false],
    'nginx → apache' => ['nginx', 'apache', 'lamp', false],
]);

it('needs no confirmation between Apache and OpenLiteSpeed', function () {
    Bus::fake([RunSiteMigration::class]);
    asTarget('openlitespeed', 'ols');

    $this->postJson('/api/central/migrations', migrationBody(['web_server' => 'apache', 'source' => ['host' => '198.51.100.20', 'domain' => 'shop.example.com']]), ['Authorization' => 'Bearer '.$this->token])
        ->assertStatus(202);
});

it('refuses a site type migration does not support yet', function () {
    preflight(migrationBody(['site_type' => 'laravel']))
        ->assertJsonPath('codes', ['site_type' => 'site_type_unsupported'])
        ->assertJsonPath('errors.site_type.0', 'laravel sites can\'t be moved yet.');

    preflight(migrationBody(['site_type' => 'php']))->assertOk();
});

// ── Disk ────────────────────────────────────────────────────────────────────

it('refuses a site that does not fit with the margin and the reserve', function () {
    // 12 GB free on 100 GB: 2 GB usable after the 10 GB reserve; 2 GB × 1.2 does not fit.
    $this->folder->shouldReceive('space')->andReturn(['free' => 12 * 1024 ** 3, 'total' => 100 * 1024 ** 3]);

    preflight(migrationBody(['size_bytes' => ['files' => 1024 ** 3, 'database' => 1024 ** 3]]))
        ->assertJsonPath('codes', ['size_bytes' => 'disk_space'])
        ->assertJsonPath('errors.size_bytes.0', 'Not enough free disk space: 2.4 GB needed, 2.0 GB free.');

    preflight(migrationBody(['size_bytes' => ['files' => 1024 ** 3, 'database' => 512 * 1024 ** 2]]))->assertOk();
});

it('measures the database disk on its own when it is separate', function () {
    $this->folder->shouldReceive('sameDisk')->andReturn(false);
    $this->folder->shouldReceive('space')->with('/home')->andReturn(['free' => 50 * 1024 ** 3, 'total' => 100 * 1024 ** 3]);
    $this->folder->shouldReceive('space')->andReturn(['free' => 10 * 1024 ** 3, 'total' => 20 * 1024 ** 3]);

    // 8 GB usable on the data disk (10 GB free − 2 GB reserve); 7 GB × 1.2 does not fit there.
    preflight(migrationBody(['size_bytes' => ['files' => 1024 ** 3, 'database' => 7 * 1024 ** 3]]))
        ->assertJsonPath('codes', ['size_bytes' => 'disk_space'])
        ->assertJsonPath('errors.size_bytes.0', 'Not enough free disk space: 8.4 GB needed, 8.0 GB free.');
});

it('measures the disk of an existing owner\'s own home', function () {
    SystemUser::create(['username' => 'alice', 'home_path' => '/srv/sites/alice']);
    MigrationFake::$accounts[] = 'alice';
    $this->folder->shouldReceive('space')->with('/srv/sites/alice')->andReturn(['free' => 3 * 1024 ** 3, 'total' => 10 * 1024 ** 3]);
    $this->folder->shouldReceive('space')->andReturn(['free' => 500 * 1024 ** 3, 'total' => 1000 * 1024 ** 3]);

    // 2 GB usable on alice's disk (3 GB free − 1 GB reserve); /home has plenty and does not count.
    preflight(migrationBody(['system_user' => ['mode' => 'existing', 'username' => 'alice'], 'size_bytes' => ['files' => 2 * 1024 ** 3, 'database' => 0]]))
        ->assertJsonPath('codes', ['size_bytes' => 'disk_space']);
});

it('reports a disk it could not measure instead of letting the move through', function () {
    $this->folder->shouldReceive('space')->andReturn(['free' => null, 'total' => null]);

    preflight(migrationBody())
        ->assertJsonPath('codes', ['size_bytes' => 'check_failed'])
        ->assertJsonPath('errors.size_bytes.0', 'Couldn\'t check the free disk space on this server: /home couldn\'t be measured.');
});

// ── Lock ────────────────────────────────────────────────────────────────────

it('answers 409 while a clone for the same name or domain is running', function () {
    $source = migrationSite('Source', 'source', 'source.example.com');

    $clone = SiteClone::create(['source_application_id' => $source->id, 'name' => 'Shop', 'domain' => 'clone.example.com', 'status' => CloneStatus::Running]);

    preflight(migrationBody())
        ->assertStatus(409)
        ->assertExactJson(['message' => 'Another migration or copy is already running for “shop”. Wait for it to finish, then check again.', 'code' => 'busy']);

    $clone->update(['name' => 'Other', 'domain' => 'www.shop.example.com']);
    preflight(migrationBody())->assertStatus(409);

    $clone->update(['status' => CloneStatus::Completed]);
    preflight(migrationBody())->assertOk();
});

it('answers 409 while a staging run is rewriting the site that holds the name', function () {
    $live = migrationSite('Live', 'live', 'live.example.com');
    $staging = migrationSite('shop', 'shop', 'staging.example.com');

    $run = StagingRun::create(['application_id' => $live->id, 'staging_application_id' => $staging->id, 'kind' => 'push', 'mode' => 'full', 'status' => StagingRun::RUNNING]);

    preflight(migrationBody())->assertStatus(409)->assertJsonPath('code', 'busy');

    // Finished: the name is simply taken again (422), not busy.
    $run->update(['status' => StagingRun::SUCCEEDED]);
    preflight(migrationBody())->assertUnprocessable()->assertJsonPath('codes.name', 'name_taken');
});

// ── All at once ─────────────────────────────────────────────────────────────

it('lists every problem in one answer', function () {
    migrationSite('shop', 'shop', 'shop-old.example.com');
    migrationSite('shop-old', 'shop-old', 'shop.example.com');
    MigrationFake::$dbUsers = ['shop_user'];
    MigrationFake::$accounts = ['shop'];

    $response = preflight(migrationBody())->assertUnprocessable();

    // The notes have their own tests below.
    expect(collect($response->json())->except('notes')->all())->toBe([
        'message' => 'This site can\'t be moved to this server yet. Fix the 4 problems below.',
        'errors' => [
            'name' => ['A site named “shop” already exists on this server.'],
            'domain' => ['shop.example.com is already used by the site “shop-old” on this server.'],
            'system_user.username' => ['A system user “shop” already exists on this server. Choose another name, or pick that user as the site owner on purpose.'],
            'database.user' => ['A database user “shop_user” already exists in MariaDB on this server (not created by the panel).'],
        ],
        'codes' => [
            'name' => 'name_taken',
            'domain' => 'domain_taken',
            'system_user.username' => 'system_user_taken',
            'database.user' => 'db_user_taken_on_engine',
        ],
        'suggestions' => [
            'name' => 'shop-2',
            'system_user.username' => 'shop-2',
            'database.user' => 'shop_user_2',
        ],
    ]);
});

it('says "the problem" for a single one', function () {
    migrationSite('shop', 'shop', 'old.example.com');

    preflight(migrationBody())->assertJsonPath('message', 'This site can\'t be moved to this server yet. Fix the problem below.');
});

it('answers in the caller\'s language', function () {
    migrationSite('shop', 'shop', 'old.example.com');

    $this->postJson('/api/central/migrations/preflight', migrationBody(), [
        'Authorization' => 'Bearer '.$this->token,
        'Accept-Language' => 'de',
    ])->assertJsonPath('errors.name.0', 'Auf diesem Server gibt es bereits eine Website namens „shop“.');
});

// ── What is carried over (never a blocker) ─────────────────────────────────

it('lists the PHP settings the move carries over', function () {
    preflight(migrationBody(['php_settings' => ['memory_limit' => '512M', 'max_execution_time' => 120, 'allow_url_fopen' => false, 'pm_max_children' => 9]]))
        ->assertOk()
        ->assertJsonPath('data.checks.8', [
            'check' => 'php_settings', 'status' => 'ok',
            'detail' => 'Copied after the site is created: memory_limit 512M, max_execution_time 120, allow_url_fopen off. A value this server doesn\'t allow is skipped with a warning.',
        ]);

    preflight(migrationBody(['php_settings' => []]))
        ->assertOk()
        ->assertJsonPath('data.checks.8.detail', 'The source site uses the default PHP settings; this server\'s defaults apply.');
});

it('says whether the certificate comes along, and never blocks the move over it', function (array $ssl, string $status, string $detail) {
    preflight(migrationBody(['ssl' => $ssl]))
        ->assertOk()
        ->assertJsonPath('data.checks.9', ['check' => 'certificate', 'status' => $status, 'detail' => $detail]);
})->with([
    'same domain, Let\'s Encrypt' => [
        ['type' => 'letsencrypt', 'domain' => 'shop.example.com', 'names' => ['shop.example.com'], 'expires_at' => '2027-02-01T00:00:00+00:00', 'expired' => false],
        'ok', 'The Let\'s Encrypt certificate for shop.example.com (valid until 2027-02-01) is copied at the final move. Issue a new Let\'s Encrypt certificate here once DNS points to this server.',
    ],
    'same domain, uploaded' => [
        ['type' => 'custom', 'domain' => 'shop.example.com', 'names' => ['shop.example.com'], 'expires_at' => '2027-02-01T00:00:00+00:00'],
        'ok', 'The Uploaded certificate for shop.example.com (valid until 2027-02-01) is copied at the final move.',
    ],
    'another domain here' => [
        ['type' => 'letsencrypt', 'domain' => 'shop.old-host.com', 'names' => ['shop.old-host.com'], 'expires_at' => '2027-02-01T00:00:00+00:00'],
        'skipped', 'Not copied: the site uses a different domain on this server (shop.example.com instead of shop.old-host.com). Issue a new certificate after DNS points here.',
    ],
    'expired' => [
        ['type' => 'custom', 'domain' => 'shop.example.com', 'names' => ['shop.example.com'], 'expires_at' => '2026-11-01T00:00:00+00:00', 'expired' => true],
        'skipped', 'Not copied: the source\'s certificate expired on 2026-11-01. Issue a new certificate after DNS points here.',
    ],
]);

it('says when the source site has no certificate', function () {
    preflight(migrationBody(['ssl' => null]))
        ->assertOk()
        ->assertJsonPath('data.checks.9', ['check' => 'certificate', 'status' => 'skipped', 'detail' => 'The source site has no SSL certificate.']);
});

it('refuses carry-over facts of the wrong shape', function () {
    preflight(migrationBody(['php_settings' => ['memory_limit' => ['nested']], 'ssl' => ['type' => 'acme'], 'cron_jobs' => [['active' => true]], 'workers' => ['queue']]))
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['php_settings.memory_limit', 'ssl.type', 'cron_jobs.0.name', 'workers.0']);
});

it('lists the cron jobs and workers the move carries over, and the names that get a suffix here', function () {
    $other = Application::factory()->create(['name' => 'keep', 'slug' => 'keep']);
    Cronjob::create(['name' => 'wp-cron', 'slug' => 'wp-cron', 'username' => 'keep', 'application_id' => $other->id, 'command' => 'true', 'expression' => '* * * * *']);
    $this->partialMock(WorkerSupervisor::class, fn ($mock) => $mock->shouldReceive('installed')->andReturn(false));

    preflight(migrationBody([
        'cron_jobs' => [
            ['name' => 'wp-cron', 'active' => true, 'runs_as_site_user' => true, 'command' => 'php wp-cron.php'],
            ['name' => 'backup', 'active' => true, 'runs_as_site_user' => false],
        ],
        'workers' => [['name' => 'queue', 'enabled' => true]],
    ]))
        ->assertOk()
        ->assertJsonPath('data.checks.10', [
            'check' => 'background_jobs', 'status' => 'ok',
            'detail' => 'Cron jobs: 2, workers: 1. They are copied switched off and switched on at the final move; the ones on the source server keep running.'
                .' Not copied, because they run as another account than the site\'s own: backup.'
                .' Cron job names already used on this server, copied with a suffix: wp-cron.'
                .' Supervisor, which runs workers, isn\'t installed on this server; it is installed during the first copy.',
        ]);

    preflight(migrationBody(['cron_jobs' => [], 'workers' => []]))
        ->assertOk()
        ->assertJsonPath('data.checks.10.detail', 'The source site has no cron jobs or workers.');
});

// ── Notes: what the user is told before starting ───────────────────────────

function preflightNotes($response): array
{
    return collect($response->json('notes') ?? $response->json('data.notes'))->mapWithKeys(fn ($note) => [$note['code'] => $note['message']])->all();
}

it('tells the user what is copied, what they do, how it runs, about the old site and what is needed, from the facts', function () {
    $response = preflight(migrationBody([
        'source' => ['domain' => 'shop.example.com'],
        'php_settings' => ['memory_limit' => '512M', 'max_execution_time' => 120],
        'ssl' => ['type' => 'letsencrypt', 'domain' => 'shop.example.com', 'names' => ['shop.example.com'], 'expires_at' => '2027-02-01T00:00:00+00:00', 'expired' => false],
        'cron_jobs' => [['name' => 'a', 'active' => true], ['name' => 'b', 'active' => false]],
        'workers' => [['name' => 'queue', 'enabled' => true]],
        'ssh_login' => ['ok' => true, 'user' => 'shopowner'],
    ]))->assertOk();

    // Every note has the same shape; codes and groups in a fixed order.
    expect(collect($response->json('data.notes'))->map(fn ($note) => array_keys($note))->unique()->values()->all())->toBe([['code', 'group', 'message']])
        ->and(collect($response->json('data.notes'))->map(fn ($note) => $note['group'].':'.$note['code'])->all())->toBe([
            'copied:copy_files', 'copied:copy_database', 'copied:copy_php_settings', 'copied:copy_ssl', 'copied:copy_background_jobs',
            'not_copied:user_dns', 'not_copied:user_letsencrypt', 'not_copied:not_managed',
            'how:how_it_runs', 'old_site:old_site',
            'requirements:require_web_server', 'requirements:require_ssh', 'requirements:require_disk',
        ]);

    expect(preflightNotes($response))->toMatchArray([
        'copy_database' => 'Its database shop_db (100.0 MB) is copied. It gets a new database user and password here, and the site\'s settings are updated to use them.',
        'copy_php_settings' => 'The PHP settings changed on the source are copied (memory_limit, max_execution_time). A value this server doesn\'t allow is skipped and named.',
        'copy_ssl' => 'The Let\'s Encrypt SSL certificate for shop.example.com is copied at the switch, because the site keeps its domain.',
        'copy_background_jobs' => 'Its cron jobs (2) and workers (1) are copied switched off, and turned on only at the switch.',
        'user_dns' => 'After the switch, point shop.example.com to this server\'s IP address at your DNS provider. The panel doesn\'t change DNS.',
        'user_letsencrypt' => 'The copied Let\'s Encrypt certificate doesn\'t renew on this server. Issue a new one on the site\'s SSL screen once DNS points here.',
        'how_it_runs' => 'First the site is copied while it stays online. Then you test the copy by pointing shop.example.com to this server in your own computer\'s hosts file. At the switch the old site is put in maintenance for a short time while the last changes are copied; how long depends mostly on the database size (100.0 MB). It is never zero downtime.',
        // Only what runs there is named.
        'old_site' => 'The panel doesn\'t delete, pause or change the old site after the move. Its cron jobs (1) and workers (1) keep running there: stop them if the old site stays online.',
        'require_web_server' => 'This server uses the same web server as the source (Nginx).',
        'require_ssh' => 'The source site\'s system user (shopowner) can log in over SSH, which the copy needs.',
        // (500 MB + 100 MB) × 1.2.
        'require_disk' => 'This server needs about 720.0 MB of free disk space for the copy.',
    ]);
});

it('words the notes for another domain, no certificate, no database and an SSH problem, in the reader\'s language', function () {
    $body = migrationBody([
        'domain' => 'shop-test.example.com', 'aliases' => [], 'database' => null,
        'source' => ['domain' => 'shop.example.com'],
        'ssl' => ['type' => 'custom', 'domain' => 'shop.example.com', 'names' => ['shop.example.com'], 'expires_at' => '2027-02-01T00:00:00+00:00'],
        'ssh_login' => ['ok' => false, 'user' => 'shopowner', 'code' => 'source_shell_disabled', 'params' => ['user' => 'shopowner', 'shell' => '/usr/sbin/nologin'], 'message' => 'in the source\'s language'],
    ]);

    $notes = preflightNotes(preflight($body)->assertOk());
    expect($notes)->not->toHaveKey('copy_database')
        ->and($notes['copy_ssl'])->toBe('The SSL certificate isn\'t copied, because the site gets another domain here (shop-test.example.com instead of shop.example.com).')
        ->and($notes['user_letsencrypt'])->toBe('For HTTPS on shop-test.example.com, issue a Let\'s Encrypt certificate on the site\'s SSL screen once DNS points here.')
        ->and($notes['how_it_runs'])->toContain('Then you test the copy on shop-test.example.com.')->toContain('how long depends on how many files changed')
        ->and($notes['copy_php_settings'])->toBe('The site uses the default PHP settings, so this server\'s defaults apply.')
        ->and($notes['copy_background_jobs'])->toBe('The site has no cron jobs or workers in the panel.')
        ->and($notes['old_site'])->toBe('The panel doesn\'t delete, pause or change the old site after the move.')
        ->and($notes['require_ssh'])->toBe('The source site\'s system user (shopowner) can\'t log in over SSH yet, which the copy needs: The system user “shopowner” on the source server can\'t log in (its shell is /usr/sbin/nologin), so the copy can\'t read the site. Give it a login shell such as /bin/bash in System Users, then try again.');

    $german = preflightNotes($this->postJson('/api/central/migrations/preflight', $body, ['Authorization' => 'Bearer '.$this->token, 'Accept-Language' => 'de']));
    expect($german['copy_files'])->toBe('Die Dateien der Website werden auf diesen Server kopiert.')
        ->and($german['require_ssh'])->toStartWith('Der Systembenutzer der Quellwebsite (shopowner) kann sich noch nicht per SSH anmelden')
        ->and($german['require_ssh'])->not->toContain('in the source\'s language');
});

it('keeps an uploaded certificate the user\'s to renew, and says an expired one is not copied', function () {
    $custom = preflightNotes(preflight(migrationBody(['source' => ['domain' => 'shop.example.com'], 'ssl' => ['type' => 'custom', 'domain' => 'shop.example.com', 'names' => ['shop.example.com'], 'expires_at' => '2027-02-01T00:00:00+00:00']])));
    expect($custom['copy_ssl'])->toBe('The Uploaded SSL certificate for shop.example.com is copied at the switch, because the site keeps its domain.')
        ->and($custom)->not->toHaveKey('user_letsencrypt');

    $expired = preflightNotes(preflight(migrationBody(['ssl' => ['type' => 'letsencrypt', 'domain' => 'shop.example.com', 'names' => ['shop.example.com'], 'expires_at' => '2026-11-01T00:00:00+00:00', 'expired' => true]])));
    expect($expired['copy_ssl'])->toBe('The SSL certificate isn\'t copied: it expired on 2026-11-01.')
        ->and($expired)->toHaveKey('user_letsencrypt');

    // Nothing said about the domain or SSH: the general wording.
    $unknown = preflightNotes(preflight(migrationBody()));
    expect($unknown['how_it_runs'])->toContain('Then you test the copy. ')
        ->and($unknown['require_ssh'])->toBe('The source site\'s system user must be able to log in over SSH: the copy reads the site through it.');
});

it('gives the notes with a 422 too, so the user reads them while fixing the problems', function () {
    Application::factory()->create(['name' => 'shop', 'slug' => 'shop']);

    $response = preflight(migrationBody())->assertUnprocessable();

    expect($response->json('codes'))->toHaveKey('name')
        ->and(collect($response->json('notes'))->pluck('code')->first())->toBe('copy_files')
        ->and(collect($response->json('notes')))->toHaveCount(13);
});
