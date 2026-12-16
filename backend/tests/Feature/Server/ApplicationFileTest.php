<?php

use App\Enums\FileArchiveStatus;
use App\Exceptions\Server\Application\FileOperationException;
use App\Http\Resources\ActivityLogResource;
use App\Jobs\RunFileArchive;
use App\Models\ActivityLog;
use App\Models\Application;
use App\Models\FileArchiveJob;
use App\Models\ServerCapability;
use App\Models\SystemUser;
use App\Models\User;
use App\Services\Server\Applications\FileBrowser;
use App\Services\Server\Backups\Storage\LocalBackupFolder;
use App\Services\Server\CommandPipe;
use App\Services\Server\ServerOps;
use App\Services\Server\SystemUsers\HomeDirectoryAccess;
use Database\Seeders\PermissionSeeder;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;
use Tests\Support\FakeCommandPipe;

/**
 * Fake server state, held statically for the same reason ApplicationPhpTest
 * holds PoolFake statically: Pest's `test()` proxy does not reliably carry
 * writes made from inside an HTTP request back to the test.
 */
class FixPermissionsFake
{
    /** @var array<int, string> every command the panel ran */
    public static array $ran = [];

    /** Whether every command the panel runs succeeds. */
    public static bool $ok = true;

    /** Whether the site has an `.env` on disk. */
    public static bool $envExists = false;

    /** @var array<int, string> other files on disk, by absolute path */
    public static array $files = [];

    /** A command containing this fails, whatever $ok says. */
    public static ?string $failOn = null;

    /** @var array<string, int|null> each command's timeout, by the command as run */
    public static array $timeouts = [];

    public static function reset(): void
    {
        self::$ran = [];
        self::$timeouts = [];
        self::$ok = true;
        self::$envExists = false;
        self::$files = [];
        self::$failOn = null;
    }
}

/*
 * The reset fixes "permission denied" on sites running under their own Linux user: it must
 * reset ownership site-wide, keep the site readable by the web server, and re-tighten the two
 * paths that stay narrower than the rest of the tree.
 */

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();

    $systemUser = SystemUser::create(['username' => 'siteowner', 'home_path' => '/home/siteowner']);

    $this->application = Application::forceCreate([
        'system_user_id' => $systemUser->id,
        'name' => 'Shop',
        // The site directory and the web-server config are named after the
        // slug, never the domain — a domain is mutable and not unique.
        'slug' => 'shop',
        'domain' => 'shop.test',
        'site_type' => 'php',
        'serving_profile' => 'php',
        'status' => 'active',
        'web_root' => '/',
        'php_version' => '8.4',
    ]);

    // Every installed panel has this row (install.sh records the stack). Without it the tests fall
    // through to detection, which reads /etc of the machine running the suite.
    ServerCapability::query()->delete();
    ServerCapability::query()->create([
        'stack' => 'lemp',
        'web_server' => 'nginx',
        'capabilities' => ['php' => true, 'node' => false],
        'source' => 'installer',
        'verified_at' => now(),
    ]);

    FixPermissionsFake::reset();
});

function fakeFileServer(): void
{
    Process::fake(function ($process) {
        $args = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;
        [$binary] = $args;

        FixPermissionsFake::$ran[] = implode(' ', $args);
        FixPermissionsFake::$timeouts[implode(' ', $args)] = $process->timeout;

        // The secret-file pass asks as the site user.
        if ($binary === 'runuser' && ($args[4] ?? '') === 'test') {
            $args = array_slice($args, 4);
            $binary = 'test';
        }

        if ($binary === 'test' && ($args[1] ?? '') === '-f') {
            // Named, not "yes to everything": the panel probes several candidate paths, and a blanket
            // yes would describe a site with two .env files.
            return Process::result(
                exitCode: (FixPermissionsFake::$envExists && ($args[2] ?? '') === '/home/siteowner/shop/.env')
                    || in_array($args[2] ?? '', FixPermissionsFake::$files, true) ? 0 : 1,
            );
        }

        $ok = FixPermissionsFake::$ok
            && (FixPermissionsFake::$failOn === null || ! str_contains(implode(' ', $args), FixPermissionsFake::$failOn));

        return Process::result(
            exitCode: $ok ? 0 : 1,
            errorOutput: $ok ? '' : 'permission denied',
        );
    });
}

function fixUrl(): string
{
    return '/api/applications/'.test()->application->id.'/fix-permissions';
}

/** The four whole-tree commands, exactly as the panel runs them on `$root`. */
function treeResetCommands(string $root): array
{
    return [
        'chown' => "chown -R -h siteowner:siteowner {$root}",
        'open' => "runuser -u siteowner -- find {$root} -type d ! -perm -u=rx -exec chmod 0755 {} ;",
        'dirs' => "runuser -u siteowner -- find {$root} -type d -exec chmod 0755 {} +",
        'files' => "runuser -u siteowner -- find {$root} -type f -perm -u+x -exec chmod 0755 {} + -o -type f -exec chmod 0644 {} +",
    ];
}

it('resets ownership and modes across the whole site', function () {
    fakeFileServer();

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    // 0755/0644, not tighter: nginx serves static assets straight off disk as its own user, and is
    // not a member of the site's group. Anything tighter breaks every image and script on the site.
    expect(FixPermissionsFake::$ran)->toContain(...array_values(treeResetCommands('/home/siteowner/shop/public_html')));
});

it('opens folders the site user cannot enter before the bulk pass, one at a time', function () {
    // A `chmod 000 storage/`: with `-exec +` alone, find cannot read the folder, exits 1, and the
    // file pass never runs (live, 2026-12-15). `;` runs chmod before find reads the folder.
    fakeFileServer();

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    $commands = treeResetCommands('/home/siteowner/shop/public_html');
    $ran = array_values(FixPermissionsFake::$ran);

    expect(array_search($commands['open'], $ran, true))->toBeInt()
        ->toBeLessThan(array_search($commands['dirs'], $ran, true))
        ->toBeGreaterThan(array_search($commands['chown'], $ran, true));
});

/*
 * The whole application folder, not the served one: a Laravel site is served from `public`, and
 * resetting only that left `storage/`, `bootstrap/cache` and `artisan` broken behind a "fixed".
 */
describe('the folder it resets', function () {
    it('resets all of public_html for a site served from a subfolder', function (string $siteType) {
        fakeFileServer();
        // Its own pool: the whole-folder reset is for sites whose PHP runs as the site user.
        $this->application->forceFill(['site_type' => $siteType, 'web_root' => '/public', 'isolated_at' => now()])->save();

        $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

        // The `.env` probes may look inside the web root; the tree commands must not start there.
        $tree = collect(FixPermissionsFake::$ran)->filter(fn (string $c) => str_starts_with($c, 'chown -R') || str_contains($c, ' find '));

        expect(FixPermissionsFake::$ran)->toContain(...array_values(treeResetCommands('/home/siteowner/shop/public_html')))
            ->and($tree->contains(fn (string $c) => str_contains($c, 'public_html/public')))->toBeFalse();
    })->with([
        // A git checkout: codePath() is public_html too.
        'laravel git site' => ['git'],
        // A custom PHP site: codePath() is the web root here, so it would have missed storage/ too.
        'custom php site' => ['php'],
    ]);

    it('resets the same folder for a site served from public_html', function () {
        fakeFileServer();
        $this->application->forceFill(['site_type' => 'wordpress', 'web_root' => '/'])->save();

        $this->actingAs($this->admin)->postJson(fixUrl())->assertOk()->assertExactJson(['fixed' => true]);

        expect(FixPermissionsFake::$ran)->toContain(...array_values(treeResetCommands('/home/siteowner/shop/public_html')));
    });

    it('never reaches the panel\'s own folders beside public_html', function () {
        fakeFileServer();
        $this->application->forceFill(['site_type' => 'git', 'web_root' => '/public'])->save();

        $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

        $tree = collect(FixPermissionsFake::$ran)->filter(fn (string $c) => str_starts_with($c, 'chown -R') || str_contains($c, ' find '));

        expect($tree)->toHaveCount(4)
            ->and($tree->contains(fn (string $c) => preg_match('#/home/siteowner/shop(/\.panel|/logs|/conf)?( |$)#', $c) === 1))->toBeFalse();
    });

    it('does not follow a link, not even public_html itself', function () {
        // -R without -H/-L already leaves links below the top alone; -h says the same for the
        // path on the command line, so a link there would be changed itself, never its target.
        fakeFileServer();

        $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

        $chown = collect(FixPermissionsFake::$ran)->first(fn (string $c) => str_starts_with($c, 'chown -R'));

        expect($chown)->toBe('chown -R -h siteowner:siteowner /home/siteowner/shop/public_html')
            ->and($chown)->not->toContain(' -L')
            ->and($chown)->not->toContain(' -H')
            ->and($chown)->not->toContain('--dereference');
    });

    it('gives the bigger tree ten minutes per pass', function () {
        fakeFileServer();
        $this->application->isolated_at = now();
        $this->application->save();

        $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

        foreach (treeResetCommands('/home/siteowner/shop/public_html') as $command) {
            expect(FixPermissionsFake::$timeouts[$command] ?? null)->toBe(600);
        }

        // The single-path commands keep their own, shorter limit.
        expect(FixPermissionsFake::$timeouts['runuser -u siteowner -- chmod -R 0700 /home/siteowner/shop/.panel/sessions'] ?? null)->toBe(120);
    });
});

/*
 * Owner-executable files keep their executable bit (cron scripts, vendor/bin, node_modules/.bin,
 * .git/hooks); everything else is 0644. A 0777 file is still repaired: it ends 0755, its group and
 * world write gone. Checked against a real tree, so the find expression is proved, not only quoted.
 */
describe('executable files', function () {
    it('keeps an executable 0755 and turns every other file 0644', function () {
        fakeFileServer();

        $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

        $files = collect(FixPermissionsFake::$ran)->first(fn (string $c) => str_contains($c, ' find ') && str_contains($c, '-type f'));

        expect($files)->toBe(treeResetCommands('/home/siteowner/shop/public_html')['files']);
    });

    it('does what it says on a real directory', function () {
        $root = sys_get_temp_dir().'/fix-perms-'.bin2hex(random_bytes(4));
        mkdir("{$root}/storage/logs", 0777, true);
        mkdir("{$root}/node_modules/.bin", 0777, true);

        $modes = [
            'run.sh' => 0755,
            'artisan' => 0666,
            'loose.txt' => 0777,
            'storage/logs/laravel.log' => 0666,
            'node_modules/.bin/vite' => 0700,
            'index.php' => 0600,
        ];

        foreach ($modes as $path => $mode) {
            file_put_contents("{$root}/{$path}", 'x');
            chmod("{$root}/{$path}", $mode);
        }

        chmod("{$root}/storage", 0777);

        try {
            // The panel's own argument list, minus `runuser` (the suite already runs as the owner).
            $command = array_slice(explode(' ', treeResetCommands($root)['files']), 4);
            $dirs = array_slice(explode(' ', treeResetCommands($root)['dirs']), 4);
            $run = fn (array $args) => (new Symfony\Component\Process\Process($args))->mustRun();

            $run($dirs);
            $run($command);
            clearstatcache();

            $mode = fn (string $path) => sprintf('%04o', fileperms("{$root}/{$path}") & 0o7777);

            expect($mode('run.sh'))->toBe('0755')
                ->and($mode('node_modules/.bin/vite'))->toBe('0755')
                ->and($mode('loose.txt'))->toBe('0755')
                ->and($mode('artisan'))->toBe('0644')
                ->and($mode('storage/logs/laravel.log'))->toBe('0644')
                ->and($mode('index.php'))->toBe('0644')
                ->and($mode('storage'))->toBe('0755');
        } finally {
            (new Symfony\Component\Process\Process(['rm', '-rf', $root]))->run();
        }
    });
});

it('logs the action', function () {
    fakeFileServer();

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    expect(ActivityLog::where('type', 'application')->where('action', 'permissions_fixed')->exists())->toBeTrue();
});

it('makes .env private to the site user when the site runs as that user', function () {
    fakeFileServer();
    FixPermissionsFake::$envExists = true;
    $this->application->forceFill(['isolated_at' => now()])->save();

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    // As the site user: root's chmod followed a `.env` that was a link.
    expect(FixPermissionsFake::$ran)->toContain('runuser -u siteowner -- chmod 0600 /home/siteowner/shop/.env')
        // The group back to the user's own, in case it was the web server's
        // before the site got a pool of its own.
        ->and(FixPermissionsFake::$ran)->toContain('chown -h siteowner:siteowner /home/siteowner/shop/.env');
});

it('leaves .env readable by PHP where PHP runs as the web server account', function () {
    // A flat 0600 here took the file away from the site's own PHP.
    fakeFileServer();
    FixPermissionsFake::$envExists = true;

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    $ran = collect(FixPermissionsFake::$ran)->values();
    $chown = $ran->search('chown -h siteowner:www-data /home/siteowner/shop/.env');
    $chmod = $ran->search('runuser -u siteowner -- chmod 0640 /home/siteowner/shop/.env');

    expect($chown)->not->toBeFalse()
        ->and($chmod)->not->toBeFalse()
        ->and($chown)->toBeLessThan($chmod)
        ->and($ran->contains(fn (string $c) => str_contains($c, 'chmod 0600')))->toBeFalse();
});

it('re-tightens secret files after the tree, never before it', function () {
    // Before would be undone: the bulk pass sets every file 0644.
    // A Laravel checkout keeps `.env` inside public_html, so the bulk pass reaches it first.
    fakeFileServer();
    FixPermissionsFake::$files = ['/home/siteowner/shop/public_html/.env'];
    $this->application->forceFill(['site_type' => 'git', 'web_root' => '/public', 'isolated_at' => now()])->save();

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    $ran = collect(FixPermissionsFake::$ran)->values();
    $files = $ran->search(treeResetCommands('/home/siteowner/shop/public_html')['files']);
    $secret = $ran->search('runuser -u siteowner -- chmod 0600 /home/siteowner/shop/public_html/.env');

    expect($files)->not->toBeFalse()
        ->and($secret)->not->toBeFalse()
        ->and($files)->toBeLessThan($secret);
});

it('resets only the served root where PHP runs as the web server account, so storage/ stays writable for it', function () {
    // Dipali, 2026-12-15: the whole-folder reset hands every folder to the site user 0755, and
    // the panel keeps no list of the folders the shared account must write. On a site without
    // its own pool the reset therefore stays on the served root, as it was before.
    fakeFileServer();
    FixPermissionsFake::$files = ['/home/siteowner/shop/public_html/.env'];
    $this->application->forceFill(['site_type' => 'git', 'web_root' => '/public'])->save();

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    $ran = collect(FixPermissionsFake::$ran)->values();

    expect($ran)->toContain(treeResetCommands('/home/siteowner/shop/public_html/public')['files'])
        ->and($ran->contains(treeResetCommands('/home/siteowner/shop/public_html')['files']))->toBeFalse()
        ->and($ran->filter(fn (string $c) => str_contains($c, 'g+w') || str_contains($c, 'chgrp'))->values()->all())->toBe([]);
});

it('re-tightens the config files the bulk pass loosened, not only .env', function () {
    fakeFileServer();
    $this->application->forceFill(['site_type' => 'wordpress', 'isolated_at' => now()])->save();
    FixPermissionsFake::$files = ['/home/siteowner/shop/public_html/wp-config.php'];

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    expect(FixPermissionsFake::$ran)->toContain('runuser -u siteowner -- chmod 0600 /home/siteowner/shop/public_html/wp-config.php');
});

it('reports a secret file it could not tighten, rather than claiming success', function () {
    // A `.env` swapped for a link to a root file: the user's chmod is
    // refused, and the button must say so.
    fakeFileServer();
    FixPermissionsFake::$envExists = true;
    FixPermissionsFake::$failOn = 'chmod 0640 /home/siteowner/shop/.env';

    $this->actingAs($this->admin)->postJson(fixUrl())->assertStatus(500);

    expect(ActivityLog::where('action', 'permissions_fixed')->exists())->toBeFalse();
});

it('does not touch .env when the site has none', function () {
    fakeFileServer();

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    expect(collect(FixPermissionsFake::$ran)->contains(fn (string $c) => str_contains($c, 'chmod') && str_contains($c, '/home/siteowner/shop/.env')))->toBeFalse();
});

it('re-tightens the session directory once the site is isolated', function () {
    fakeFileServer();
    // Not mass-assignable (isolation only happens through the isolate
    // endpoint), so set the column directly rather than via update().
    $this->application->isolated_at = now();
    $this->application->save();

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    // As the site user: root's `chmod -R` descended into whatever a `sessions` link pointed at.
    expect(FixPermissionsFake::$ran)->toContain('runuser -u siteowner -- chmod -R 0700 /home/siteowner/shop/.panel/sessions');
});

it('skips the session directory a site does not have instead of failing', function () {
    fakeFileServer();
    // A static or Node site runs as its own user and has no PHP sessions:
    // the directory is absent, so anything touching it fails.
    FixPermissionsFake::$failOn = '.panel/sessions';
    $this->application->isolated_at = now();
    $this->application->save();

    // Was a 500: chmod on the missing path failed the whole reset.
    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    expect(collect(FixPermissionsFake::$ran)->contains(fn (string $c) => str_contains($c, 'chmod -R 0700')))->toBeFalse();
});

it('leaves the session directory alone for a site that is not isolated', function () {
    fakeFileServer();

    $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

    expect(collect(FixPermissionsFake::$ran)->contains(fn (string $c) => str_contains($c, '.panel/sessions')))->toBeFalse();
});

it('reports a server failure and does not log success', function () {
    fakeFileServer();
    FixPermissionsFake::$ok = false;

    $this->actingAs($this->admin)->postJson(fixUrl())->assertStatus(500);

    expect(ActivityLog::where('action', 'permissions_fixed')->exists())->toBeFalse();
});

/*
 * The reset is `chown -R` plus every file to 0644: right for a tree PHP or the web server only
 * reads, wrong for one a Node process or container executes from (it strips the executable bit).
 * Decided by the row's serving profile, so a git site is judged by what it renders as.
 */
describe('runtimes the reset is not for', function () {
    it('refuses before running anything', function (string $siteType, string $profile, ?string $rendering) {
        fakeFileServer();
        $this->application->forceFill([
            'site_type' => $siteType,
            'serving_profile' => $profile,
            'rendering_type' => $rendering,
            'php_version' => null,
        ])->save();

        $this->actingAs($this->admin)->postJson(fixUrl())
            ->assertStatus(422)
            ->assertJsonPath('reason', 'unsupported_runtime')
            ->assertJsonPath('message', __('errors/application.permissions_fix_unsupported_runtime'))
            ->assertJsonPath('errors.application.0', __('errors/application.permissions_fix_unsupported_runtime'));

        // Not one command — no chown, no chmod, not even the existence probes.
        Process::assertNothingRan();
        expect(FixPermissionsFake::$ran)->toBe([])
            ->and(ActivityLog::where('action', 'permissions_fixed')->exists())->toBeFalse();
    })->with([
        'node marketplace app' => ['n8n', 'node', null],
        'git site rendered server-side' => ['git', 'node', 'ssr'],
        'docker app' => ['docker', 'docker', null],
        'one-click container app' => ['ghost', 'docker', null],
    ]);

    it('says why in the caller\'s language', function () {
        fakeFileServer();
        $this->application->forceFill(['site_type' => 'n8n', 'serving_profile' => 'node', 'php_version' => null])->save();

        $this->actingAs($this->admin)->withHeader('Accept-Language', 'de')->postJson(fixUrl())
            ->assertStatus(422)
            ->assertJsonPath('message', __('errors/application.permissions_fix_unsupported_runtime', [], 'de'));

        expect(__('errors/application.permissions_fix_unsupported_runtime', [], 'de'))
            ->not->toBe(__('errors/application.permissions_fix_unsupported_runtime', [], 'en'));
    });

    it('still resets the sites it is for', function (string $siteType, string $profile, ?string $rendering) {
        fakeFileServer();
        $this->application->forceFill([
            'site_type' => $siteType,
            'serving_profile' => $profile,
            'rendering_type' => $rendering,
        ])->save();

        $this->actingAs($this->admin)->postJson(fixUrl())->assertOk()->assertExactJson(['fixed' => true]);

        expect(FixPermissionsFake::$ran)->toContain(...array_values(treeResetCommands('/home/siteowner/shop/public_html')))
            ->and(ActivityLog::where('action', 'permissions_fixed')->exists())->toBeTrue();
    })->with([
        'php marketplace app' => ['wordpress', 'php', null],
        'git site rendered by php' => ['git', 'php', 'php'],
        // Unchanged on purpose: the web server only reads a static tree, and 0644 is what it needs.
        'git site rendered static' => ['git', 'static', 'static'],
    ]);

    it('still resets a php site on OpenLiteSpeed, secret files included', function () {
        fakeFileServer();
        FixPermissionsFake::$envExists = true;
        ServerCapability::query()->update(['stack' => 'ols', 'web_server' => 'openlitespeed']);

        $this->actingAs($this->admin)->postJson(fixUrl())->assertOk();

        expect(FixPermissionsFake::$ran)->toContain('chown -R -h siteowner:siteowner /home/siteowner/shop/public_html')
            ->and(collect(FixPermissionsFake::$ran)->contains(fn (string $c) => str_contains($c, 'chmod') && str_contains($c, '/home/siteowner/shop/.env')))->toBeTrue();
    });
});

describe('permissions', function () {
    it('refuses a viewer who cannot manage', function () {
        fakeFileServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)->postJson(fixUrl())->assertForbidden();
    });

    it('denies an unauthenticated caller', function () {
        fakeFileServer();

        $this->postJson(fixUrl())->assertUnauthorized();
    });

    // The runtime check is not a way round the permission one: who may ask is
    // decided first, and on an app the reset would refuse it is still a 403
    // or 401 rather than the 422 that describes the app.
    it('refuses a viewer on a node app as forbidden, without running anything', function () {
        fakeFileServer();
        $this->application->forceFill(['site_type' => 'n8n', 'serving_profile' => 'node', 'php_version' => null])->save();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)->postJson(fixUrl())->assertForbidden();

        Process::assertNothingRan();
    });

    it('denies an unauthenticated caller on a docker app, without running anything', function () {
        fakeFileServer();
        $this->application->forceFill(['site_type' => 'docker', 'serving_profile' => 'docker', 'php_version' => null])->save();

        $this->postJson(fixUrl())->assertUnauthorized();

        Process::assertNothingRan();
    });
});

/**
 * A tiny virtual filesystem for the browse/view/edit/download endpoints,
 * keyed by path relative to the site root (`''` is the root itself).
 */
class FileBrowserFake
{
    /** @var array<string, array{type: string, size?: int, content?: string}> */
    public static array $fs = [];

    /** @var array<int, string> every command the panel ran, runuser prefix included */
    public static array $ran = [];

    /**
     * Registered "zip contents" keyed by the archive's path relative to the
     * site root — a real zip is never written to disk for these tests, only
     * the `unzip -Z`/`unzip -o` output it would produce.
     *
     * @var array<string, array<int, array{type: string, size: int, name: string}>>
     */
    public static array $archives = [];

    /** Makes the recursive `-type f` walk behind the type breakdown fail. */
    public static bool $breakdownFails = false;

    /** Stderr for `unzip -o`, which then exits 1 — a warning unzip printed. */
    public static ?string $unzipStderr = null;

    // The cwd every command ran with, index-aligned with $ran.
    /** @var array<int, string> */
    public static array $cwds = [];

    /** Stderr for `tar -tvzf` (GNU tar's "Removing leading ..." notes). */
    public static ?string $tarListStderr = null;

    /** Makes `tar -xzf`/`unzip -o` write the first entry and then fail, as a corrupt member does. */
    public static bool $extractFails = false;

    /** Makes the `cp -R -l` that moves a staged extract into place fail. */
    public static bool $extractMoveFails = false;

    public static function reset(): void
    {
        self::$fs = ['' => ['type' => 'd']];
        self::$ran = [];
        self::$archives = [];
        self::$breakdownFails = false;
        self::$unzipStderr = null;
        self::$cwds = [];
        self::$tarListStderr = null;
        self::$extractFails = false;
        self::$extractMoveFails = false;
    }
}

/*
 * The file browser takes a client-supplied path. Two things make it safe, and these tests target
 * them: the validator refuses anything that is not a plain relative path, and every command runs
 * as the site's own Linux user rather than the panel's root.
 */

function fakeFileBrowserServer(): void
{
    $root = '/home/siteowner/shop/public_html';

    // Downloads and previews stream through `proc_open`, which `Process::fake()`
    // cannot intercept — without this they would run `sudo runuser … cat`
    // against the machine running the suite. Pointed at the same `$fs` the
    // Process fake below uses, so a fixture is described once.
    FakeCommandPipe::reset();
    FakeCommandPipe::$resolver = function (array $command) use ($root): array {
        $target = $command[array_key_last($command)];
        $relative = ltrim(str_replace($root, '', $target), '/');
        $entry = FileBrowserFake::$fs[$relative] ?? null;

        return $entry === null
            ? ['', 1]
            : [(string) ($entry['content'] ?? ''), 0];
    };

    app()->instance(CommandPipe::class, new FakeCommandPipe);

    Process::fake(function ($process) use ($root) {
        $args = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;

        // ApplicationResource may probe a runtime while serializing the
        // response. It is not a file-browser command and does not belong in
        // this fake's command assertions.
        if (($args[0] ?? null) === 'which') {
            return Process::result(exitCode: 0);
        }

        FileBrowserFake::$ran[] = implode(' ', $args);
        FileBrowserFake::$cwds[] = $process->path;

        // Every browser command is wrapped as `runuser -u siteowner --`;
        // unwrap it here to work out what was actually asked for.
        $inner = ($args[0] ?? null) === 'runuser' ? array_slice($args, 4) : $args;
        $binary = $inner[0] ?? null;

        // Paths under the web root are keyed relative to it; anything above it (the panel's
        // `.panel` directory, where file backups live) is keyed absolute. Stripping the root from
        // a path that does not start with it produced garbage keys.
        $relative = fn (string $target): string => match (true) {
            $target === $root => '',
            str_starts_with($target, $root.'/') => ltrim(substr($target, strlen($root)), '/'),
            default => $target,
        };

        if ($binary === 'test' && ($inner[1] ?? null) === '-d') {
            $entry = FileBrowserFake::$fs[$relative($inner[2] ?? '')] ?? null;

            return Process::result(exitCode: ($entry['type'] ?? null) === 'd' ? 0 : 1);
        }

        // `-maxdepth 0` stats the named paths themselves. One target with
        // `%y\t%s` is stat(); many with `%p\t%y\t%m` is statMany(), which
        // real find answers in a single call — the whole point of bulk.
        $maxdepth = array_search('-maxdepth', $inner, true);

        if ($binary === 'find' && $maxdepth !== false && ($inner[$maxdepth + 1] ?? null) === '0') {
            $targets = array_slice($inner, 1, $maxdepth - 1);
            $format = $inner[array_search('-printf', $inner, true) + 1] ?? '';

            if (str_starts_with($format, '%p')) {
                $lines = [];

                foreach ($targets as $target) {
                    $rel = $relative($target);

                    if (! array_key_exists($rel, FileBrowserFake::$fs)) {
                        continue;
                    }

                    $entry = FileBrowserFake::$fs[$rel];
                    $mode = $entry['mode'] ?? ($entry['type'] === 'd' ? '755' : '644');
                    $lines[] = $target."\t".$entry['type']."\t".$mode;
                }

                // Real find still exits non-zero when any path was missing,
                // while printing the ones that were there.
                return Process::result(
                    exitCode: count($lines) === count($targets) ? 0 : 1,
                    output: $lines === [] ? '' : implode("\n", $lines)."\n",
                    errorOutput: count($lines) === count($targets) ? '' : 'No such file or directory',
                );
            }

            $rel = $relative($targets[0] ?? '');

            if (! array_key_exists($rel, FileBrowserFake::$fs)) {
                return Process::result(exitCode: 1, errorOutput: 'No such file or directory');
            }

            $entry = FileBrowserFake::$fs[$rel];

            return Process::result(output: $entry['type']."\t".($entry['size'] ?? 0));
        }

        // `find <target> -type f -printf '%s\t%f\n'` — every file underneath,
        // size and basename, which is what the type breakdown counts.
        if ($binary === 'find' && in_array('-type', $inner, true) && in_array('f', $inner, true)
            && str_starts_with((string) ($inner[array_search('-printf', $inner, true) + 1] ?? ''), '%s')) {
            if (FileBrowserFake::$breakdownFails) {
                return Process::result(exitCode: 1, errorOutput: 'timed out');
            }

            $root = $relative($inner[1] ?? '');
            $lines = [];

            foreach (FileBrowserFake::$fs as $rel => $entry) {
                if (($entry['type'] ?? '') !== 'f') {
                    continue;
                }

                if ($root !== '' && ! str_starts_with($rel, $root.'/')) {
                    continue;
                }

                $lines[] = ($entry['size'] ?? 0)."\t".basename($rel);
            }

            return Process::result(output: $lines === [] ? '' : implode("\n", $lines)."\n");
        }

        $statLine = function (string $name, array $entry): string {
            $mode = $entry['mode'] ?? ($entry['type'] === 'd' ? '755' : '644');
            $owner = $entry['owner'] ?? 'siteowner';
            $group = $entry['group'] ?? 'siteowner';

            // %Y is the type after following the link — the same as %y for
            // anything that is not one — and %l the target, empty otherwise.
            $targetType = $entry['target_type'] ?? $entry['type'];
            $linkTarget = $entry['link_target'] ?? '';

            return "{$name}\t{$entry['type']}\t".($entry['size'] ?? 0)
                ."\t1700000000\t{$mode}\t{$owner}\t{$group}\t{$targetType}\t{$linkTarget}";
        };

        // `find <batch> -depth -type d -empty -delete` — empty folders only, deepest first; a file is
        // never removed, which is why the trash tidy-up may use it.
        if ($binary === 'find' && in_array('-empty', $inner, true) && in_array('-delete', $inner, true)) {
            $top = $relative($inner[1]);
            $known = array_key_exists($top, FileBrowserFake::$fs);
            $folders = array_filter(
                array_keys(FileBrowserFake::$fs),
                fn (string $path): bool => ($path === $top || str_starts_with($path, $top.'/'))
                    && (FileBrowserFake::$fs[$path]['type'] ?? null) === 'd',
            );
            usort($folders, fn (string $a, string $b): int => strlen($b) <=> strlen($a));

            foreach ($folders as $folder) {
                $holdsSomething = collect(array_keys(FileBrowserFake::$fs))
                    ->contains(fn (string $path): bool => str_starts_with($path, $folder.'/'));

                if (! $holdsSomething) {
                    unset(FileBrowserFake::$fs[$folder]);
                }
            }

            return Process::result(exitCode: $known ? 0 : 1);
        }

        // `find <trash> … -name '*.paths' -exec grep -H '' {} +` — each batch's
        // record, printed the way grep -H prints it: `<file>:<line>`.
        if ($binary === 'find' && in_array('*.paths', $inner, true)) {
            $root = rtrim($inner[1], '/');
            $lines = [];

            foreach (FileBrowserFake::$fs as $path => $entry) {
                if (preg_match('#^'.preg_quote($root, '#').'/\d{8}-\d{6}\.paths$#', $path) !== 1) {
                    continue;
                }

                foreach (array_filter(explode("\n", (string) ($entry['content'] ?? ''))) as $line) {
                    $lines[] = "{$path}:{$line}";
                }
            }

            return Process::result(output: $lines === [] ? '' : implode("\n", $lines)."\n");
        }

        // `find <trash> -mindepth 2 -printf '%P\n'` — everything under the
        // trash root, path relative to it. Keys in the fake are absolute for
        // anything above the web root, so this strips the root prefix the same
        // way real find's %P does.
        if ($binary === 'find' && ($inner[2] ?? null) === '-mindepth' && ($inner[3] ?? null) === '2') {
            $root = rtrim($inner[1], '/');
            $lines = [];

            foreach (array_keys(FileBrowserFake::$fs) as $path) {
                if (! str_starts_with($path, $root.'/')) {
                    continue;
                }

                $suffix = substr($path, strlen($root) + 1);

                // -mindepth 2: at least two levels below the root.
                if (! str_contains($suffix, '/')) {
                    continue;
                }

                $lines[] = $suffix;
            }

            return Process::result(output: $lines === [] ? '' : implode("\n", $lines)."\n");
        }

        if ($binary === 'find' && ($inner[2] ?? null) === '-mindepth' && ($inner[4] ?? null) === '-maxdepth') {
            $rel = $relative($inner[1]);
            $lines = [];

            foreach (FileBrowserFake::$fs as $path => $entry) {
                if ($path === '') {
                    continue;
                }

                $parent = str_contains($path, '/') ? substr($path, 0, (int) strrpos($path, '/')) : '';

                if ($parent !== $rel) {
                    continue;
                }

                $name = str_contains($path, '/') ? substr($path, (int) strrpos($path, '/') + 1) : $path;
                $lines[] = $statLine($name, $entry);
            }

            return Process::result(output: $lines === [] ? '' : implode("\n", $lines)."\n");
        }

        if ($binary === 'find' && ($inner[2] ?? null) === '-mindepth' && ($inner[4] ?? null) === '-iname') {
            // ['find', $target, '-mindepth', '1', '-iname', $pattern, '-printf', $fmt]
            $rel = $relative($inner[1]);
            $needle = strtolower(stripcslashes(trim($inner[5] ?? '', '*')));
            $lines = [];

            foreach (FileBrowserFake::$fs as $path => $entry) {
                if ($path === '') {
                    continue;
                }

                if ($rel !== '' && $path !== $rel && ! str_starts_with($path, "{$rel}/")) {
                    continue;
                }

                $name = str_contains($path, '/') ? substr($path, (int) strrpos($path, '/') + 1) : $path;

                if ($needle !== '' && ! str_contains(strtolower($name), $needle)) {
                    continue;
                }

                // %P: relative to the search root, matching what real find prints.
                $relativeToScope = $rel === '' ? $path : substr($path, strlen($rel) + 1);
                $lines[] = $statLine($relativeToScope, $entry);
            }

            return Process::result(output: $lines === [] ? '' : implode("\n", $lines)."\n");
        }

        if ($binary === 'du' && ($inner[1] ?? null) === '-sb') {
            $lines = [];

            foreach (array_slice($inner, 2) as $target) {
                $rel = $relative($target);

                if (! array_key_exists($rel, FileBrowserFake::$fs)) {
                    continue;
                }

                $total = 0;

                foreach (FileBrowserFake::$fs as $path => $entry) {
                    if ($path === $rel || ($rel === '' && $path !== '') || str_starts_with($path, "{$rel}/")) {
                        $total += $entry['size'] ?? 0;
                    }
                }

                $lines[] = "{$total}\t{$target}";
            }

            return Process::result(output: $lines === [] ? '' : implode("\n", $lines)."\n");
        }

        if ($binary === 'find' && ($inner[2] ?? null) === '-maxdepth' && ($inner[3] ?? null) === '1') {
            // FileBrowser::backups(): find <dir> -maxdepth 1 -name '<file>.bak-*' -printf '%f\n'
            $dirRel = $relative($inner[1]);
            $pattern = $inner[5] ?? '';
            $prefix = rtrim($pattern, '*');
            $names = [];

            foreach (FileBrowserFake::$fs as $path => $entry) {
                $parent = str_contains($path, '/') ? substr($path, 0, (int) strrpos($path, '/')) : '';

                if ($parent !== $dirRel) {
                    continue;
                }

                $name = str_contains($path, '/') ? substr($path, (int) strrpos($path, '/') + 1) : $path;

                if (str_starts_with($name, $prefix)) {
                    $names[] = $name;
                }
            }

            return Process::result(output: $names === [] ? '' : implode("\n", $names)."\n");
        }

        if ($binary === 'cat') {
            $entry = FileBrowserFake::$fs[$relative($inner[1])] ?? null;

            return Process::result(output: $entry['content'] ?? '');
        }

        // `tee -a <trash>/<batch>.paths` — the record of what a batch holds.
        if ($binary === 'tee' && ($inner[1] ?? null) === '-a') {
            $rel = $relative($inner[2]);
            FileBrowserFake::$fs[$rel] = [
                'type' => 'f',
                'content' => (FileBrowserFake::$fs[$rel]['content'] ?? '').($process->input ?? ''),
            ];

            return Process::result(exitCode: 0);
        }

        if ($binary === 'tee') {
            $rel = $relative($inner[1]);
            FileBrowserFake::$fs[$rel] = [
                'type' => 'f',
                ...(FileBrowserFake::$fs[$rel] ?? []),
                'content' => $process->input ?? '',
            ];

            return Process::result(exitCode: 0);
        }

        if ($binary === 'unzip' && ($inner[1] ?? null) === '-Z') {
            $archiveRel = $relative($inner[2]);
            $entries = FileBrowserFake::$archives[$archiveRel] ?? null;

            if ($entries === null) {
                return Process::result(exitCode: 1, errorOutput: 'cannot find or open zipfile');
            }

            $lines = ['Archive:  x.zip', 'Zip file size: 1 bytes, number of entries: '.count($entries)];

            foreach ($entries as $e) {
                // `perm`/`os` as unzip prints them for a zip made elsewhere
                // (Windows: `-rw-a--` / `fat`); `raw` is a line verbatim.
                if (isset($e['raw'])) {
                    $lines[] = $e['raw'];

                    continue;
                }

                $perm = $e['perm'] ?? $e['type'].str_repeat('-', 9);
                $os = $e['os'] ?? 'unx';
                $lines[] = "{$perm}  3.0 {$os} {$e['size']} tx stor 26-Aug-05 08:53 {$e['name']}";
            }

            $lines[] = count($entries).' files, 0 bytes uncompressed, 0 bytes compressed:  0.0%';

            return Process::result(output: implode("\n", $lines));
        }

        if ($binary === 'unzip' && ($inner[1] ?? null) === '-o') {
            // ['unzip', '-o', '-d', $target, $archive]
            $targetRel = $relative($inner[3]);
            $archiveRel = $relative($inner[4]);
            $converted = false;

            foreach (FileBrowserFake::$archives[$archiveRel] ?? [] as $e) {
                $name = $e['name'];

                // As unzip 6.0 does it: `\` becomes `/` only in an entry made on FAT whose name has no
                // `/`, and then the whole run exits 1 with one warning on stderr.
                if (($e['os'] ?? 'unx') === 'fat' && str_contains($name, '\\') && ! str_contains($name, '/')) {
                    $name = str_replace('\\', '/', $name);
                    $converted = true;
                }

                $name = rtrim($name, '/');

                if ($name === '') {
                    continue;
                }

                $entryRel = $targetRel === '' ? $name : "{$targetRel}/{$name}";
                FileBrowserFake::$fs[$entryRel] = ['type' => $e['type'] === 'd' ? 'd' : 'f', 'size' => $e['size'], 'content' => 'extracted'];

                if (FileBrowserFake::$extractFails) {
                    return Process::result(exitCode: 2, errorOutput: 'error: invalid compressed data to inflate');
                }
            }

            $warning = FileBrowserFake::$unzipStderr ?? ($converted ? "warning:  {$inner[4]} appears to use backslashes as path separators\n" : null);

            return $warning === null ? Process::result(exitCode: 0) : Process::result(exitCode: 1, errorOutput: $warning);
        }

        if ($binary === 'tar' && ($inner[1] ?? null) === '-tvzf') {
            $archiveRel = $relative($inner[2]);
            $entries = FileBrowserFake::$archives[$archiveRel] ?? null;

            if ($entries === null) {
                return Process::result(exitCode: 1, errorOutput: 'not a gzip file');
            }

            $lines = [];

            foreach ($entries as $e) {
                // `raw`: a line verbatim, as GNU tar prints it.
                if (isset($e['raw'])) {
                    $lines[] = $e['raw'];

                    continue;
                }

                $perm = $e['type'].str_repeat('-', 9);
                $name = match ($e['type']) {
                    'l' => "{$e['name']} -> elsewhere",
                    'h' => "{$e['name']} link to {$e['link']}",
                    default => $e['name'],
                };
                $lines[] = "{$perm} root/root {$e['size']} 26-08-05 08:53 {$name}";
            }

            return Process::result(output: implode("\n", $lines), errorOutput: FileBrowserFake::$tarListStderr ?? '');
        }

        if ($binary === 'tar' && ($inner[1] ?? null) === '-xzf') {
            // ['tar', '-xzf', $archive, '-C', $target]
            $archiveRel = $relative($inner[2]);
            $targetRel = $relative($inner[4]);

            foreach (FileBrowserFake::$archives[$archiveRel] ?? [] as $e) {
                $name = rtrim($e['name'], '/');

                if ($name === '') {
                    continue;
                }

                $entryRel = $targetRel === '' ? $name : "{$targetRel}/{$name}";
                FileBrowserFake::$fs[$entryRel] = ['type' => $e['type'] === 'd' ? 'd' : 'f', 'size' => $e['size'], 'content' => 'extracted'];

                if (FileBrowserFake::$extractFails) {
                    return Process::result(exitCode: 2, errorOutput: 'gzip: stdin: invalid compressed data--crc error');
                }
            }

            return Process::result(exitCode: 0);
        }

        // ['cp', '-R', '-l', '--remove-destination', '--', "{$stage}/.", "{$target}/"]: a staged
        // extract merged into its folder, replacing same-named files.
        if ($binary === 'cp' && ($inner[1] ?? null) === '-R' && ($inner[2] ?? null) === '-l') {
            if (FileBrowserFake::$extractMoveFails) {
                return Process::result(exitCode: 1, errorOutput: 'cp: cannot create hard link: Permission denied');
            }

            $stageRel = $relative(substr($inner[5], 0, -2));
            $targetRel = $relative(rtrim($inner[6], '/'));

            foreach (FileBrowserFake::$fs as $path => $entry) {
                if (str_starts_with($path, "{$stageRel}/")) {
                    $name = substr($path, strlen($stageRel) + 1);
                    FileBrowserFake::$fs[$targetRel === '' ? $name : "{$targetRel}/{$name}"] = $entry;
                }
            }

            return Process::result(exitCode: 0);
        }

        if ($binary === 'chmod') {
            foreach (array_slice($inner, 2) as $target) {
                $rel = $relative($target);

                if (array_key_exists($rel, FileBrowserFake::$fs)) {
                    FileBrowserFake::$fs[$rel]['mode'] = $inner[1];
                }
            }

            return Process::result(exitCode: 0);
        }

        if ($binary === 'mkdir') {
            $dir = $inner[1] === '-p' ? $inner[2] : $inner[1];
            FileBrowserFake::$fs[$relative($dir)] = ['type' => 'd'];

            return Process::result(exitCode: 0);
        }

        if ($binary === 'mv' || $binary === 'cp') {
            // Last argument is the destination. When it is an existing
            // directory each source lands inside it under its own name, which
            // is how the real tools behave and how a bulk move is expressed;
            // otherwise it is a full target path for the single source.
            $arguments = array_slice($inner, $binary === 'cp' ? 2 : 1);
            $destination = $relative(array_pop($arguments));
            $intoDirectory = (FileBrowserFake::$fs[$destination]['type'] ?? null) === 'd';

            foreach ($arguments as $argument) {
                $sourceRel = $relative($argument);
                $targetRel = $intoDirectory
                    ? ltrim($destination.'/'.basename($sourceRel), '/')
                    : $destination;

                foreach (FileBrowserFake::$fs as $path => $entry) {
                    if ($path === $sourceRel) {
                        FileBrowserFake::$fs[$targetRel] = $entry;
                    } elseif (str_starts_with($path, "{$sourceRel}/")) {
                        FileBrowserFake::$fs[$targetRel.substr($path, strlen($sourceRel))] = $entry;
                    } else {
                        continue;
                    }

                    if ($binary === 'mv') {
                        unset(FileBrowserFake::$fs[$path]);
                    }
                }
            }

            return Process::result(exitCode: 0);
        }

        if ($binary === 'zip') {
            // ['zip', '-r', $target, $basename] — cwd is the source's parent.
            FileBrowserFake::$fs[$relative($inner[2])] = ['type' => 'f', 'size' => 1, 'content' => 'zipped'];

            return Process::result(exitCode: 0);
        }

        // tar writing an archive, as opposed to the -xzf/-tvzf reads handled elsewhere. Matched on the
        // create flag, not argv position: compression moved from `-czf` to
        // `--use-compress-program=<prog> -cf` (pigz).
        if ($binary === 'tar' && in_array('-cf', $inner, true)) {
            $target = $inner[array_search('-cf', $inner, true) + 1];
            FileBrowserFake::$fs[$relative($target)] = ['type' => 'f', 'size' => 1, 'content' => 'tarred'];

            return Process::result(exitCode: 0);
        }

        // The pre-flight size check. Answering zero keeps every existing
        // fixture under whatever limit is configured — these tests are about
        // what the panel writes, not about the guard, which has its own suite.
        if ($binary === 'du') {
            return Process::result(output: "0\t/\n", exitCode: 0);
        }

        if ($binary === 'rm') {
            $flagged = in_array($inner[1] ?? '', ['-rf', '-f'], true);

            foreach (array_slice($inner, $flagged ? 2 : 1) as $target) {
                $targetRel = $relative($target);

                foreach (array_keys(FileBrowserFake::$fs) as $path) {
                    if ($path === $targetRel || str_starts_with($path, "{$targetRel}/")) {
                        unset(FileBrowserFake::$fs[$path]);
                    }
                }
            }

            return Process::result(exitCode: 0);
        }

        return Process::result(exitCode: 0);
    });
}

function filesUrl(string $suffix = ''): string
{
    return '/api/applications/'.test()->application->id.'/files'.$suffix;
}

describe('browsing', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['index.php'] = ['type' => 'f', 'size' => 20, 'content' => '<?php echo "hi";'];
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/uploads'] = ['type' => 'd'];
        FileBrowserFake::$fs['shortcut'] = ['type' => 'l'];
    });

    it('returns a client error for a missing web root without recording a failed server operation', function () {
        unset(FileBrowserFake::$fs['']);
        fakeFileBrowserServer();

        Log::shouldReceive('channel')->with('server-ops')->andReturnSelf();
        Log::shouldReceive('info')->zeroOrMoreTimes();
        Log::shouldReceive('error')->never();

        $this->actingAs($this->admin)->getJson(filesUrl())
            ->assertUnprocessable()
            ->assertJsonPath('message', __('errors/application.web_root_not_found'));
    });

    it('lists a directory with directories first, then alphabetically', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)->getJson(filesUrl())->assertOk();

        expect($response->json('files.*.name'))->toBe(['wp-content', 'index.php', 'shortcut']);
        expect($response->json('files.0.type'))->toBe('dir')
            ->and($response->json('files.2.type'))->toBe('symlink');
    });

    it('gives a folder no size rather than its 4096-byte entry', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)->getJson(filesUrl())->assertOk();

        expect($response->json('files.0.size'))->toBeNull()
            ->and($response->json('files.0.size_human'))->toBeNull()
            ->and($response->json('files.1.size'))->toBeInt();
    });

    it('lists dotfiles by default, as this screen always has', function () {
        // The browser has never filtered them: `find -mindepth 1` returns
        // everything one level deep. A new option must not change what an
        // existing user sees until they ask it to.
        FileBrowserFake::$fs['.env'] = ['type' => 'f', 'size' => 10, 'content' => 'APP_ENV=x'];
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)->getJson(filesUrl())->assertOk();

        expect($response->json('files.*.name'))->toContain('.env')
            ->and($response->json('hidden_count'))->toBe(1);
    });

    it('leaves dotfiles out when the listing is asked to', function () {
        FileBrowserFake::$fs['.env'] = ['type' => 'f', 'size' => 10, 'content' => 'APP_ENV=x'];
        FileBrowserFake::$fs['.git'] = ['type' => 'd'];
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)->getJson(filesUrl('?hidden=0'))->assertOk();

        expect($response->json('files.*.name'))->not->toContain('.env')
            ->and($response->json('files.*.name'))->not->toContain('.git')
            ->and($response->json('files.*.name'))->toContain('index.php');
    });

    it('still says how many it held back', function () {
        // A screen that hides files without saying how many is
        // indistinguishable from one that lost them, and this is the screen
        // where that difference costs the most.
        FileBrowserFake::$fs['.env'] = ['type' => 'f', 'size' => 10, 'content' => 'APP_ENV=x'];
        FileBrowserFake::$fs['.git'] = ['type' => 'd'];
        fakeFileBrowserServer();

        expect($this->actingAs($this->admin)->getJson(filesUrl('?hidden=0'))->json('hidden_count'))
            ->toBe(2);
    });

    it('counts hidden entries from the same read that produced the list', function () {
        // Not a second `find`. Two reads of a directory that changed between
        // them would report a count that does not match the rows on screen.
        FileBrowserFake::$fs['.env'] = ['type' => 'f', 'size' => 10, 'content' => 'APP_ENV=x'];
        fakeFileBrowserServer();

        $this->actingAs($this->admin)->getJson(filesUrl('?hidden=0'))->assertOk();

        $listings = collect(FileBrowserFake::$ran)
            ->filter(fn (string $c): bool => str_contains($c, '-mindepth') && str_contains($c, '-maxdepth'));

        expect($listings)->toHaveCount(1);
    });

    it('hides nothing in a folder with no dotfiles', function () {
        fakeFileBrowserServer();

        expect($this->actingAs($this->admin)->getJson(filesUrl('?hidden=0'))->json('hidden_count'))
            ->toBe(0);
    });

    it('refuses a hidden flag that is not the two values it accepts', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->getJson(filesUrl('?hidden=maybe'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('hidden');
    });

    it('breaks a directory down by file type, largest first', function () {
        FileBrowserFake::$fs['hero.jpg'] = ['type' => 'f', 'size' => 900, 'content' => 'x'];
        FileBrowserFake::$fs['app.js'] = ['type' => 'f', 'size' => 100, 'content' => 'x'];
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->getJson(filesUrl('/breakdown'))
            ->assertOk();

        expect($response->json('breakdown.available'))->toBeTrue()
            ->and($response->json('breakdown.categories.0.key'))->toBe('images')
            ->and($response->json('breakdown.categories.0.bytes'))->toBe(900)
            ->and($response->json('breakdown.total_bytes'))->toBeGreaterThan(900);
    });

    it('says it could not measure rather than reporting an empty directory', function () {
        // A tree too large to walk inside the timeout, or a command that
        // refused. Zero bytes is not a smaller answer than the truth, it is a
        // different and false one.
        FileBrowserFake::$breakdownFails = true;
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->getJson(filesUrl('/breakdown'))
            ->assertOk();

        expect($response->json('breakdown.available'))->toBeFalse()
            ->and($response->json('breakdown.categories'))->toBe([]);
    });

    it('needs the file permission to answer', function () {
        fakeFileBrowserServer();

        $outsider = User::factory()->create();

        $this->actingAs($outsider)->getJson(filesUrl('/breakdown'))->assertForbidden();
    });

    it('returns mode, owner and group for files and directories, but not for symlinks', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)->getJson(filesUrl())->assertOk();

        expect($response->json('files.0.mode'))->toBe('755') // wp-content, a dir
            ->and($response->json('files.0.owner'))->toBe('siteowner')
            ->and($response->json('files.0.group'))->toBe('siteowner')
            ->and($response->json('files.1.mode'))->toBe('644') // index.php, a file
            ->and($response->json('files.2.mode'))->toBeNull() // shortcut, a symlink
            ->and($response->json('files.2.owner'))->toBeNull()
            ->and($response->json('files.2.group'))->toBeNull();
    });

    it('says where a symlink points', function () {
        FileBrowserFake::$fs['shortcut'] = [
            'type' => 'l',
            'link_target' => '../shared/uploads',
            'target_type' => 'd',
        ];
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)->getJson(filesUrl())->assertOk();

        // Verbatim, not resolved: relative is what the link actually says, and
        // resolving it here would invent a path the user never wrote.
        expect($response->json('files.2.link_target'))->toBe('../shared/uploads')
            ->and($response->json('files.2.link_broken'))->toBeFalse();
    });

    it('flags a symlink whose target no longer exists', function () {
        // A dangling link is indistinguishable from a working one in a
        // listing, which is precisely when knowing matters — `find` reports
        // `N` for a target that is not there.
        FileBrowserFake::$fs['shortcut'] = [
            'type' => 'l',
            'link_target' => '/home/siteowner/gone',
            'target_type' => 'N',
        ];
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)->getJson(filesUrl())->assertOk();

        expect($response->json('files.2.link_broken'))->toBeTrue()
            ->and($response->json('files.2.link_target'))->toBe('/home/siteowner/gone');
    });

    it('leaves link fields null for everything that is not a symlink', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)->getJson(filesUrl())->assertOk();

        expect($response->json('files.0.link_target'))->toBeNull()
            ->and($response->json('files.0.link_broken'))->toBeNull()
            ->and($response->json('files.1.link_target'))->toBeNull();
    });

    it('runs every command as the site\'s own user, never as root', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)->getJson(filesUrl())->assertOk();

        expect(FileBrowserFake::$ran)->each->toStartWith('runuser -u siteowner --');
    });

    it('rejects a path that escapes the site root before touching the server', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->getJson(filesUrl('?path=../../etc/passwd'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('path');

        expect(FileBrowserFake::$ran)->toBe([]);
    });

    it('rejects an absolute path', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->getJson(filesUrl('?path=/etc/passwd'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('path');
    });

    it('reads a text file', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->getJson(filesUrl('/content?path=index.php'))
            ->assertOk();

        // The test Process fake normalises fake output to end with exactly
        // one newline, same as a real `cat` would for a file that has one.
        expect($response->json('content'))->toBe("<?php echo \"hi\";\n");
    });

    it('refuses a file larger than the size cap', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['big.log'] = ['type' => 'f', 'size' => 10 * 1024 * 1024, 'content' => 'irrelevant'];

        $this->actingAs($this->admin)
            ->getJson(filesUrl('/content?path=big.log'))
            ->assertStatus(422);
    });

    it('refuses a binary file for viewing', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['photo.png'] = ['type' => 'f', 'size' => 4, 'content' => "\x00\x01\x02\x03"];

        $this->actingAs($this->admin)
            ->getJson(filesUrl('/content?path=photo.png'))
            ->assertStatus(422);
    });

    it('404s for a path that does not exist', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->getJson(filesUrl('/content?path=nope.txt'))
            ->assertNotFound();
    });

    it('saves an edit to an existing file as the site user', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => '<?php echo "bye";'])
            ->assertOk();

        expect(FileBrowserFake::$fs['index.php']['content'])->toBe('<?php echo "bye";')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- tee')))->toBeTrue()
            ->and(ActivityLog::where('type', 'application')->where('action', 'file_edited')->exists())->toBeTrue();
    });

    it('saves the content exactly as sent, final newline and indentation included', function () {
        // The global TrimStrings middleware used to strip both ends of every
        // saved file: the last newline, and the indentation of the first line.
        fakeFileBrowserServer();

        $content = "  indented\nlast line\n";

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => $content])
            ->assertOk();

        expect(FileBrowserFake::$fs['index.php']['content'])->toBe($content);
    });

    it('saves an empty file', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => ''])
            ->assertOk();

        expect(FileBrowserFake::$fs['index.php']['content'])->toBe('');
    });

    it('refuses to save over a change someone else made since it was opened', function () {
        fakeFileBrowserServer();

        $version = $this->actingAs($this->admin)->getJson(filesUrl('/content?path=index.php'))
            ->assertOk()->json('version');
        expect($version)->toBeString()->toHaveLength(40);

        // Someone else saves in between.
        FileBrowserFake::$fs['index.php']['content'] = '<?php echo "theirs";';

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => 'mine', 'version' => $version])
            ->assertStatus(409)
            ->assertJsonPath('reason', 'changed_on_disk');

        expect(FileBrowserFake::$fs['index.php']['content'])->toBe('<?php echo "theirs";');
    });

    it('saves when the file is as it was opened, and hands back the new version', function () {
        fakeFileBrowserServer();

        $version = $this->actingAs($this->admin)->getJson(filesUrl('/content?path=index.php'))->json('version');

        $saved = $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => 'mine', 'version' => $version])
            ->assertOk();

        expect(FileBrowserFake::$fs['index.php']['content'])->toBe('mine')
            ->and($saved->json('version'))->toBe(sha1('mine'));
    });

    it('refuses to edit a path that does not exist — this is edit, not create', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'new.txt', 'content' => 'hello'])
            ->assertNotFound();
    });

    it('backs up the previous content before overwriting, above the web root', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => 'new content'])
            ->assertOk();

        $backupKeys = array_filter(
            array_keys(FileBrowserFake::$fs),
            fn (string $k) => str_starts_with($k, '/home/siteowner/shop/.panel/file-backups/index.php.bak-'),
        );

        expect($backupKeys)->toHaveCount(1);
        expect(FileBrowserFake::$fs[array_values($backupKeys)[0]]['content'])->toBe('<?php echo "hi";');
    });

    it('never writes a backup inside the served tree', function () {
        fakeFileBrowserServer();

        // wp-config.php is the case that matters: its backup holds live
        // database credentials, and a copy of it under the document root is
        // reachable over HTTP the moment any web server fails to block
        // dot-directories at that depth — which OpenLiteSpeed's rule, anchored
        // at the web root, may not.
        FileBrowserFake::$fs['wp-config.php'] = ['type' => 'f', 'size' => 20, 'content' => "define('DB_PASSWORD', 'hunter2');"];

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'wp-config.php', 'content' => 'updated'])
            ->assertOk();

        $backups = array_filter(
            array_keys(FileBrowserFake::$fs),
            fn (string $k): bool => str_contains($k, 'wp-config.php.bak-'),
        );

        expect($backups)->toHaveCount(1);

        // Keyed absolutely means it resolved outside the web root — a relative
        // key is by definition inside it. Asserted this way round because the
        // point is not "which directory" but "not the served one".
        foreach ($backups as $key) {
            expect($key)->toStartWith('/home/siteowner/shop/.panel/')
                ->and($key)->not->toStartWith('.panel/');
        }
    });

    it('lists a file\'s backups alongside its content', function () {
        fakeFileBrowserServer();
        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => 'v2'])
            ->assertOk();

        $response = $this->actingAs($this->admin)->getJson(filesUrl('/content?path=index.php'))->assertOk();

        expect($response->json('backups'))->toHaveCount(1)
            ->and($response->json('backups.0.name'))->toStartWith('index.php.bak-')
            // The limit travels with the list, so no client hardcodes it.
            ->and($response->json('backups_keep'))->toBe(FileBrowser::KEEP_BACKUPS);
    });

    it('downloads a file with attachment headers, never sniffed content-type', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->getJson(filesUrl('/download?path=index.php'))
            ->assertOk();

        expect($response->headers->get('Content-Type'))->toStartWith('application/octet-stream')
            ->and($response->headers->get('Content-Disposition'))->toContain('attachment')
            ->and($response->headers->get('Content-Disposition'))->toContain('index.php')
            // Streamed, so the body is produced by the callback rather than held on the response —
            // `getContent()` is false here by design.
            //
            // Byte-exact, no trailing newline: `cat` adds nothing, and expecting one asserted the
            // process fake's normalising habit instead of the file.
            ->and($response->streamedContent())->toBe('<?php echo "hi";');
    });

    it('does not cap a download at the size a file has to be to fit in the editor', function () {
        fakeFileBrowserServer();

        // Comfortably past FileBrowser::MAX_BYTES, which bounds `read()` (an editor has to hold the
        // file) but must not bound downloads.
        FileBrowserFake::$fs['huge.zip'] = ['type' => 'f', 'size' => 900 * 1024 * 1024];

        $response = $this->actingAs($this->admin)
            ->getJson(filesUrl('/download?path=huge.zip'))
            ->assertOk();

        expect($response->headers->get('Content-Length'))->toBe((string) (900 * 1024 * 1024))
            // Buffering the response would put back the memory cost that
            // streaming the read removed.
            ->and($response->headers->get('X-Accel-Buffering'))->toBe('no');
    });

    it('sends a filename both an old and a current client can read', function () {
        fakeFileBrowserServer();

        // `SafeRelativePath` already limits a path to [A-Za-z0-9._- ], so a
        // quote or a newline cannot reach this header at all — that rule is
        // the guard, not the encoding. What the encoding buys is the space:
        // an unencoded one is legal inside the quoted form but not in the
        // extended one, and clients disagree about the bare form.
        FileBrowserFake::$fs['my backup file.zip'] = ['type' => 'f', 'size' => 12];

        $disposition = $this->actingAs($this->admin)
            ->getJson(filesUrl('/download?path='.rawurlencode('my backup file.zip')))
            ->assertOk()
            ->headers->get('Content-Disposition');

        expect($disposition)->toContain('filename="my backup file.zip"')
            ->and($disposition)->toContain("filename*=UTF-8''my%20backup%20file.zip");
    });

    it('refuses to download a directory', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->getJson(filesUrl('/download?path=wp-content'))
            ->assertNotFound();
    });

    describe('permissions', function () {
        it('lets a viewer browse and search, but not read a file\'s contents', function () {
            // Reading contents would let a view-only role open wp-config.php or .env and read the
            // database password and APP_KEY every other screen hides from it.
            fakeFileBrowserServer();
            $user = User::factory()->create();
            grantPermission($user, 'app_file', view: true, manage: false);

            $this->actingAs($user)->getJson(filesUrl())->assertOk();
            $this->actingAs($user)->getJson(filesUrl('/search?q=index'))->assertOk();
            $this->actingAs($user)->getJson(filesUrl('/content?path=index.php'))->assertForbidden();
            $this->actingAs($user)->getJson(filesUrl('/download?path=index.php'))->assertForbidden();
            $this->actingAs($user)->getJson(filesUrl('/preview?path=index.php'))->assertForbidden();
            $this->actingAs($user)
                ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => 'x'])
                ->assertForbidden();
        });

        it('lets someone who may manage files read them', function () {
            fakeFileBrowserServer();
            $user = User::factory()->create();
            grantPermission($user, 'app_file', view: true, manage: true);

            $this->actingAs($user)->getJson(filesUrl('/content?path=index.php'))->assertOk();
            $this->actingAs($user)->getJson(filesUrl('/download?path=index.php'))->assertOk();
        });

        it('denies an unauthenticated caller', function () {
            fakeFileBrowserServer();

            $this->getJson(filesUrl())->assertUnauthorized();
        });
    });
});

describe('searching', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['index.php'] = ['type' => 'f', 'size' => 20];
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/plugins'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/plugins/hello.php'] = ['type' => 'f', 'size' => 10];
        FileBrowserFake::$fs['wp-content/themes'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/themes/hello-theme'] = ['type' => 'd'];
    });

    it('finds matches anywhere in the tree, case-insensitively, with full relative paths', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->getJson(filesUrl('/search?q=HELLO'))
            ->assertOk();

        expect($response->json('files.*.path'))->toBe(['wp-content/plugins/hello.php', 'wp-content/themes/hello-theme'])
            ->and($response->json('truncated'))->toBeFalse();
    });

    it('scopes the search to a subtree when path is given', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->getJson(filesUrl('/search?q=hello&path=wp-content/plugins'))
            ->assertOk();

        expect($response->json('files.*.path'))->toBe(['wp-content/plugins/hello.php']);
    });

    it('rejects a scope path that escapes the site root before touching the server', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->getJson(filesUrl('/search?q=hello&path=../../etc'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('path');

        expect(FileBrowserFake::$ran)->toBe([]);
    });

    it('requires a non-empty query', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->getJson(filesUrl('/search?q='))
            ->assertStatus(422)
            ->assertJsonValidationErrors('q');
    });

    it('refuses a viewer with no app_file permission at all', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();

        $this->actingAs($user)->getJson(filesUrl('/search?q=hello'))->assertForbidden();
    });

    it('lets a view-only user search', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)->getJson(filesUrl('/search?q=hello'))->assertOk();
    });
});

describe('folder size', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/uploads'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/uploads/photo.jpg'] = ['type' => 'f', 'size' => 1024];
        FileBrowserFake::$fs['wp-content/uploads/photo2.jpg'] = ['type' => 'f', 'size' => 2048];
    });

    it('sums the size of everything under the given folder', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->getJson(filesUrl('/size?path=wp-content/uploads'))
            ->assertOk();

        expect($response->json('size'))->toBe(3072);
    });

    it('404s for a path that does not exist', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->getJson(filesUrl('/size?path=no-such-dir'))
            ->assertNotFound();
    });

    it('rejects a path that escapes the site root before touching the server', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->getJson(filesUrl('/size?path=../../etc'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('path');

        expect(FileBrowserFake::$ran)->toBe([]);
    });

    it('denies an unauthenticated caller', function () {
        fakeFileBrowserServer();

        $this->getJson(filesUrl('/size?path=wp-content/uploads'))->assertUnauthorized();
    });
});

describe('uploading', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/plugins'] = ['type' => 'd'];
    });

    it('writes an uploaded file as the site\'s own user', function () {
        fakeFileBrowserServer();
        $file = UploadedFile::fake()->createWithContent('thing.zip', 'zip-bytes');

        $this->actingAs($this->admin)
            ->post(filesUrl('/upload'), ['path' => 'wp-content/plugins/thing.zip', 'file' => $file])
            ->assertOk();

        expect(FileBrowserFake::$fs['wp-content/plugins/thing.zip']['content'])->toBe('zip-bytes')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- tee')))->toBeTrue()
            ->and(ActivityLog::where('type', 'application')->where('action', 'file_uploaded')->exists())->toBeTrue();
    });

    it('never builds the target from the uploaded file\'s own name', function () {
        fakeFileBrowserServer();
        // The client picks the target path; the file's own (client-supplied,
        // equally untrusted) original name must never leak into it.
        $file = UploadedFile::fake()->createWithContent('../../etc/evil.php', 'x');

        $this->actingAs($this->admin)
            ->post(filesUrl('/upload'), ['path' => 'wp-content/plugins/safe-name.txt', 'file' => $file])
            ->assertOk();

        expect(FileBrowserFake::$fs)->toHaveKey('wp-content/plugins/safe-name.txt')
            ->and(FileBrowserFake::$fs)->not->toHaveKey('etc/evil.php');
    });

    it('rejects a target path that escapes the site root', function () {
        fakeFileBrowserServer();
        $file = UploadedFile::fake()->createWithContent('thing.zip', 'x');

        $this->actingAs($this->admin)
            ->post(filesUrl('/upload'), ['path' => '../../etc/passwd', 'file' => $file])
            ->assertStatus(422)
            ->assertJsonValidationErrors('path');
    });

    it('refuses to upload into a directory that does not exist', function () {
        fakeFileBrowserServer();
        $file = UploadedFile::fake()->createWithContent('thing.zip', 'x');

        $this->actingAs($this->admin)
            ->post(filesUrl('/upload'), ['path' => 'no-such-dir/thing.zip', 'file' => $file], ['Accept' => 'application/json'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'destination_missing')
            ->assertJsonValidationErrors(['path' => __('errors/application.destination_missing', ['path' => '/no-such-dir'])]);
    });

    it('refuses to upload onto a file that is already there', function () {
        // An upload onto an existing file is refused, not overwritten: it would destroy the file
        // with no undo (edits keep a backup, uploads do not), and a drag onto an unchecked folder is
        // easy to do by accident. Deleting the file first is the deliberate act that makes a
        // replacement intentional.
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/plugins/thing.zip'] = ['type' => 'f', 'content' => 'old'];
        $file = UploadedFile::fake()->createWithContent('thing.zip', 'new');

        $this->actingAs($this->admin)
            ->post(filesUrl('/upload'), ['path' => 'wp-content/plugins/thing.zip', 'file' => $file])
            ->assertStatus(422);

        expect(FileBrowserFake::$fs['wp-content/plugins/thing.zip']['content'])->toBe('old');
    });

    it('refuses a file above the upload size cap', function () {
        fakeFileBrowserServer();
        $file = UploadedFile::fake()->create('thing.zip', (50 * 1024) + 1);

        $this->actingAs($this->admin)
            ->post(filesUrl('/upload'), ['path' => 'wp-content/plugins/thing.zip', 'file' => $file])
            ->assertStatus(422)
            ->assertJsonValidationErrors('file');
    });

    it('refuses a viewer who cannot manage', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);
        $file = UploadedFile::fake()->createWithContent('thing.zip', 'x');

        $this->actingAs($user)
            ->post(filesUrl('/upload'), ['path' => 'wp-content/plugins/thing.zip', 'file' => $file])
            ->assertForbidden();
    });
});

/*
 * Extract is where an untrusted archive meets the filesystem — the panel's
 * own Restores\Steps\ExtractArchive gets to run as root because it only ever
 * unpacks the panel's own backups; this one takes a file a client uploaded,
 * so every entry is listed and judged before anything is written.
 */

describe('extracting', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/plugins'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/plugins/thing.zip'] = ['type' => 'f', 'size' => 100];
    });

    function extractPayload(string $path = 'wp-content/plugins/thing.zip', string $target = 'wp-content/plugins'): array
    {
        return ['path' => $path, 'target' => $target];
    }

    it('extracts a well-formed archive in place, as the site\'s own user', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => 'd', 'size' => 0, 'name' => 'my-plugin/'],
            ['type' => '-', 'size' => 12, 'name' => 'my-plugin/plugin.php'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertAccepted();

        expect(FileBrowserFake::$fs)->toHaveKey('wp-content/plugins/my-plugin/plugin.php')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- unzip -o')))->toBeTrue()
            ->and(ActivityLog::where('type', 'application')->where('action', 'files_extracted')->exists())->toBeTrue();
    });

    it('names the application folder in the activity log when extracting into the top folder', function () {
        // The top folder is the empty path: the log read "Extracted thing.zip into  on shop".
        fakeFileBrowserServer();
        FileBrowserFake::$fs['thing.zip'] = ['type' => 'f', 'size' => 100];
        FileBrowserFake::$archives['thing.zip'] = [['type' => '-', 'size' => 12, 'name' => 'readme.txt']];

        $this->actingAs($this->admin)->postJson(filesUrl('/extract'), extractPayload('thing.zip', ''))->assertAccepted();

        $log = ActivityLog::where('type', 'application')->latest('id')->first();
        $text = (new ActivityLogResource($log))->resolve()['description'];

        expect($log->action)->toBe('files_extracted_root')
            ->and($text)->toContain('into the application folder')
            ->not->toContain('into  on');
    });

    it('keeps naming the folder when extracting into a subfolder', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [['type' => '-', 'size' => 12, 'name' => 'readme.txt']];

        $this->actingAs($this->admin)->postJson(filesUrl('/extract'), extractPayload())->assertAccepted();

        $log = ActivityLog::where('type', 'application')->latest('id')->first();

        expect($log->action)->toBe('files_extracted')
            ->and((new ActivityLogResource($log))->resolve()['description'])->toContain('into wp-content/plugins');
    });

    it('overwrites an existing file at the extracted path', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/plugins/my-plugin/plugin.php'] = ['type' => 'f', 'content' => 'old'];
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => '-', 'size' => 12, 'name' => 'my-plugin/plugin.php'],
        ];

        $this->actingAs($this->admin)->postJson(filesUrl('/extract'), extractPayload())->assertAccepted();

        expect(FileBrowserFake::$fs['wp-content/plugins/my-plugin/plugin.php']['content'])->toBe('extracted');
    });

    /*
     * A zip made on Windows lists `-rw-a--` (MS-DOS attributes), one made by Python or Java lists
     * `?rw-------` (no type). A parser taking only Unix's ten-character form skips every entry.
     */
    it('extracts a zip made on Windows, or by a tool that records no file type', function (array $entries) {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = $entries;

        $this->actingAs($this->admin)->postJson(filesUrl('/extract'), extractPayload())->assertAccepted();

        expect(FileBrowserFake::$fs)->toHaveKey('wp-content/plugins/my-plugin/plugin.php');
    })->with([
        'Windows' => [[
            ['type' => 'd', 'perm' => 'drwx---', 'os' => 'fat', 'size' => 0, 'name' => 'my-plugin/'],
            ['type' => '-', 'perm' => '-rw-a--', 'os' => 'fat', 'size' => 12, 'name' => 'my-plugin/plugin.php'],
        ]],
        'no file type' => [[
            ['type' => '?', 'perm' => '?rw-------', 'size' => 12, 'name' => 'my-plugin/plugin.php'],
        ]],
    ]);

    /*
     * A zip made on Windows can name its entries `folder\file.txt`. unzip already treats `\` as a
     * folder there, then exits 1 with a warning, which must not fail the job.
     */
    it('extracts a Windows zip that uses backslashes as folder separators', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => 'd', 'perm' => 'drwx---', 'os' => 'fat', 'size' => 0, 'name' => 'my-plugin\\'],
            ['type' => '-', 'perm' => '-rw-a--', 'os' => 'fat', 'size' => 12, 'name' => 'my-plugin\\plugin.php'],
            ['type' => '?', 'perm' => '?rw-------', 'os' => 'fat', 'size' => 3, 'name' => 'my-plugin\\inc\\deep.php'],
        ];

        $this->actingAs($this->admin)->postJson(filesUrl('/extract'), extractPayload())->assertAccepted();

        expect(FileBrowserFake::$fs)->toHaveKey('wp-content/plugins/my-plugin/plugin.php')
            ->toHaveKey('wp-content/plugins/my-plugin/inc/deep.php')
            ->and(FileArchiveJob::latest('id')->first()->status)->toBe(FileArchiveStatus::Completed);
    });

    it('still fails the job on any other unzip warning', function () {
        // Exit 1 also means "skipped some entries" (an encrypted one, say).
        // Only the backslash warning, alone, is a success.
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => '-', 'perm' => '-rw-a--', 'os' => 'fat', 'size' => 12, 'name' => 'my-plugin\\plugin.php'],
        ];
        FileBrowserFake::$unzipStderr = "warning:  thing.zip appears to use backslashes as path separators\n"
            ."skipping: my-plugin/secret.php       unable to get password\n";

        Queue::fake();
        $this->actingAs($this->admin)->postJson(filesUrl('/extract'), extractPayload())->assertAccepted();
        $job = FileArchiveJob::latest('id')->first();

        expect(fn () => app()->call([new RunFileArchive($job->id), 'handle']))->toThrow(FileOperationException::class)
            ->and($job->fresh()->status)->toBe(FileArchiveStatus::Failed);
    });

    it('refuses a backslash path that still climbs out once it is a path', function (string $name, string $key) {
        // Normalised first, then checked: `..\..\x` is `../../x`, and a
        // drive or UNC path is absolute however it is spelt.
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => '-', 'perm' => '-rw-a--', 'os' => 'fat', 'size' => 12, 'name' => 'my-plugin\\plugin.php'],
            ['type' => '-', 'perm' => '-rw-a--', 'os' => 'fat', 'size' => 4, 'name' => $name],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertStatus(422)
            ->assertJsonPath('message', __($key));

        expect(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- unzip -o')))->toBeFalse()
            ->and(FileArchiveJob::count())->toBe(0);
    })->with([
        'traversal' => ['..\\..\\etc\\passwd', 'errors/application.archive_unsafe_entry'],
        'traversal mid-path' => ['my-plugin\\..\\..\\..\\x.php', 'errors/application.archive_unsafe_entry'],
        'leading backslash' => ['\\etc\\passwd', 'errors/application.archive_unsafe_entry'],
        'UNC path' => ['\\\\server\\share\\x.txt', 'errors/application.archive_unsafe_entry'],
        'drive letter' => ['C:\\x.txt', 'errors/application.archive_windows_drive'],
        'bare drive' => ['d:\\', 'errors/application.archive_windows_drive'],
    ]);

    it('refuses a backslash unzip would keep as part of a file name', function (array $entry) {
        // Not from FAT, or a name that already has `/`: unzip writes the
        // backslash literally, one file called `folder\file.txt`. Said so
        // plainly rather than called "unsafe".
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [$entry];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertStatus(422)
            ->assertJsonPath('message', __('errors/application.archive_backslash_name'));

        expect(FileArchiveJob::count())->toBe(0);
    })->with([
        'made on Linux' => [['type' => '-', 'os' => 'unx', 'size' => 4, 'name' => 'folder\\file.txt']],
        'made on NTFS' => [['type' => '-', 'perm' => '-rw----', 'os' => 'ntf', 'size' => 4, 'name' => 'folder\\file.txt']],
        'mixed separators' => [['type' => '-', 'perm' => '-rw-a--', 'os' => 'fat', 'size' => 4, 'name' => 'a/b\\c.txt']],
    ]);

    it('refuses a backslash in a .tar.gz with the same message', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/plugins/thing.tgz'] = ['type' => 'f', 'size' => 100];
        FileBrowserFake::$archives['wp-content/plugins/thing.tgz'] = [
            ['type' => '-', 'size' => 4, 'name' => '..\\..\\evil.txt'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload('wp-content/plugins/thing.tgz'))
            ->assertStatus(422)
            ->assertJsonPath('message', __('errors/application.archive_backslash_name'));
    });

    it('has the archive messages translated in every locale', function () {
        foreach (['en', 'es', 'de', 'fr', 'pt', 'ja', 'ru', 'hi'] as $locale) {
            foreach (['archive_backslash_name', 'archive_windows_drive'] as $key) {
                expect(__("errors/application.{$key}", [], $locale))->not->toBe("errors/application.{$key}");
            }
        }
    });

    it('refuses an entry that is neither a file nor a directory', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => 'p', 'perm' => 'prw-r--r--', 'size' => 0, 'name' => 'my-plugin/fifo'],
        ];

        $this->actingAs($this->admin)->postJson(filesUrl('/extract'), extractPayload())->assertStatus(422);

        expect(FileBrowserFake::$fs)->not->toHaveKey('wp-content/plugins/my-plugin/fifo');
    });

    it('refuses an archive with an entry it could not read, rather than extracting it unchecked', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => '-', 'size' => 12, 'name' => 'my-plugin/plugin.php'],
            ['raw' => 'something this parser cannot read'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertStatus(422)
            ->assertJsonPath('message', __('errors/application.archive_unreadable'));
    });

    it('refuses a zip-slip entry before extracting anything', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => '-', 'size' => 4, 'name' => '../../etc/evil.txt'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertStatus(422);

        expect(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- unzip -o')))->toBeFalse();
    });

    it('refuses an archive entry that is a symlink', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => 'l', 'size' => 5, 'name' => 'leak'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertStatus(422);
    });

    it('refuses an archive that would be too large once extracted', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => '-', 'size' => 300 * 1024 * 1024, 'name' => 'huge.bin'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertStatus(422);
    });

    it('refuses an archive with too many entries', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = array_map(
            fn (int $i) => ['type' => '-', 'size' => 1, 'name' => "file{$i}.txt"],
            range(1, 10001),
        );

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertStatus(422);
    });

    it('refuses an unreadable or corrupt archive', function () {
        fakeFileBrowserServer();
        // Deliberately not registered in FileBrowserFake::$archives.

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertStatus(422);
    });

    it('refuses anything that is not a .zip by extension', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/plugins/thing.tar.gz'] = ['type' => 'f', 'size' => 100];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload('wp-content/plugins/thing.tar.gz'))
            ->assertStatus(422);
    });

    it('names the target folder when it does not exist', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => '-', 'size' => 4, 'name' => 'file.txt'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload(target: 'no-such-dir'))
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'destination_missing')
            ->assertJsonValidationErrors(['target' => __('errors/application.destination_missing', ['path' => '/no-such-dir'])]);
    });

    it('rejects a target path that escapes the site root', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload(target: '../../etc'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('target');
    });

    it('refuses a viewer who cannot manage', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)
            ->postJson(filesUrl('/extract'), extractPayload())
            ->assertForbidden();
    });

    it('also extracts a .tar.gz archive, in place, as the site\'s own user', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/plugins/thing.tar.gz'] = ['type' => 'f', 'size' => 100];
        FileBrowserFake::$archives['wp-content/plugins/thing.tar.gz'] = [
            ['type' => '-', 'size' => 12, 'name' => 'my-plugin/plugin.php'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload('wp-content/plugins/thing.tar.gz'))
            ->assertAccepted();

        expect(FileBrowserFake::$fs)->toHaveKey('wp-content/plugins/my-plugin/plugin.php')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- tar -xzf')))->toBeTrue();
    });

    it('refuses a zip-slip entry in a .tar.gz the same way as in a .zip', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/plugins/thing.tgz'] = ['type' => 'f', 'size' => 100];
        FileBrowserFake::$archives['wp-content/plugins/thing.tgz'] = [
            ['type' => '-', 'size' => 4, 'name' => '../../etc/evil.txt'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload('wp-content/plugins/thing.tgz'))
            ->assertStatus(422);
    });

    it('refuses a symlink entry in a .tar.gz', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/plugins/thing.tar.gz'] = ['type' => 'f', 'size' => 100];
        FileBrowserFake::$archives['wp-content/plugins/thing.tar.gz'] = [
            ['type' => 'l', 'size' => 0, 'name' => 'leak'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), extractPayload('wp-content/plugins/thing.tar.gz'))
            ->assertStatus(422);
    });

    /*
     * OB-7: the tar listing was read with `^([-dl])…`, so a hard link (`h`), a device (`c`/`b`) or a
     * fifo (`p`) line was skipped: never checked, never counted, and still extracted by tar.
     */
    function extractTar(array $entries): TestResponse
    {
        FileBrowserFake::$fs['wp-content/plugins/thing.tar.gz'] = ['type' => 'f', 'size' => 100];
        FileBrowserFake::$archives['wp-content/plugins/thing.tar.gz'] = $entries;

        return test()->actingAs(test()->admin)->postJson(filesUrl('/extract'), extractPayload('wp-content/plugins/thing.tar.gz'));
    }

    function tarExtractRan(): bool
    {
        return collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_contains($c, ' -- tar -xzf'));
    }

    it('refuses a hard link to anything but a file the same archive unpacks', function (string $link) {
        fakeFileBrowserServer();

        extractTar([
            ['type' => '-', 'size' => 5, 'name' => 'a.txt'],
            ['type' => 'h', 'size' => 0, 'name' => 'hl-out', 'link' => $link],
        ])->assertUnprocessable()->assertJsonPath('message', __('errors/application.archive_unsafe_entry'));

        expect(tarExtractRan())->toBeFalse();
    })->with([
        'climbing out' => '../../secret',
        'absolute' => '/etc/passwd',
        // tar resolves it inside the target: a second name for a file already on disk, not one it unpacked.
        'a file already there' => 'wp-config.php',
        'a later entry' => 'z.txt',
    ]);

    it('extracts a hard link to a file the same archive unpacked', function () {
        fakeFileBrowserServer();

        extractTar([
            ['type' => '-', 'size' => 5, 'name' => 'my-plugin/a.txt'],
            ['type' => 'h', 'size' => 0, 'name' => 'my-plugin/b.txt', 'link' => 'my-plugin/a.txt'],
        ])->assertAccepted();

        expect(tarExtractRan())->toBeTrue();
    });

    it('refuses the archive when tar had to strip a leading / or ../ from a name or link', function () {
        // GNU tar lists `hl-out link to secret` for a `../../secret` target and says so only on stderr.
        fakeFileBrowserServer();
        FileBrowserFake::$tarListStderr = "tar: Removing leading `../../' from hard link targets\n";

        extractTar([
            ['type' => '-', 'size' => 5, 'name' => 'secret'],
            ['type' => 'h', 'size' => 0, 'name' => 'hl-out', 'link' => 'secret'],
        ])->assertUnprocessable();

        expect(tarExtractRan())->toBeFalse();
    });

    it('refuses device, fifo and other special entries outright', function (string $line) {
        fakeFileBrowserServer();

        extractTar([
            ['type' => '-', 'size' => 5, 'name' => 'a.txt'],
            ['raw' => $line],
        ])->assertUnprocessable()->assertJsonPath('message', __('errors/application.archive_unsafe_entry'));

        expect(tarExtractRan())->toBeFalse();
    })->with([
        'character device' => 'crw-r--r-- 0/0             1,3 1970-01-01 00:00 dev',
        'block device' => 'brw-r--r-- 0/0             8,0 1970-01-01 00:00 blk',
        'fifo' => 'prw-r--r-- 0/0               0 1970-01-01 00:00 fifo',
        'socket' => 'srwxr-xr-x 0/0               0 1970-01-01 00:00 sock',
    ]);

    it('refuses an archive with a tar line it cannot read, rather than skipping it', function () {
        fakeFileBrowserServer();

        extractTar([
            ['type' => '-', 'size' => 5, 'name' => 'a.txt'],
            ['raw' => 'garbage that is not a listing line'],
        ])->assertUnprocessable()->assertJsonPath('message', __('errors/application.archive_unreadable'));

        expect(tarExtractRan())->toBeFalse();
    });

    it('reads a sticky-bit file, which the old pattern skipped unchecked', function () {
        fakeFileBrowserServer();

        extractTar([
            ['raw' => '-rw-r--r-T 0/0               1 1970-01-01 00:00 ../../escape.txt'],
        ])->assertUnprocessable()->assertJsonPath('message', __('errors/application.archive_unsafe_entry'));

        expect(tarExtractRan())->toBeFalse();
    });

    it('counts hard links toward the entry limit', function () {
        fakeFileBrowserServer();
        $limit = FileBrowser::MAX_ARCHIVE_ENTRIES;

        $entries = [['type' => '-', 'size' => 1, 'name' => 'a.txt']];

        for ($i = 0; $i < $limit; $i++) {
            $entries[] = ['type' => 'h', 'size' => 0, 'name' => "l{$i}", 'link' => 'a.txt'];
        }

        extractTar($entries)->assertUnprocessable()->assertJsonPath('message', __('errors/application.archive_too_many_entries'));
    });

    it('unpacks into a staging folder above the document root and moves it into place', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/plugins/my-plugin'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/plugins/my-plugin/old.php'] = ['type' => 'f', 'content' => 'kept'];

        extractTar([['type' => '-', 'size' => 5, 'name' => 'my-plugin/plugin.php']])->assertAccepted();

        $stage = '/home/siteowner/shop/.panel/extract/'.FileArchiveJob::latest('id')->value('id');

        expect(FileBrowserFake::$ran)->toContain("runuser -u siteowner -- tar -xzf /home/siteowner/shop/public_html/wp-content/plugins/thing.tar.gz -C {$stage}")
            ->toContain("runuser -u siteowner -- cp -R -l --remove-destination -- {$stage}/. /home/siteowner/shop/public_html/wp-content/plugins/")
            ->and(FileBrowserFake::$fs)->toHaveKey('wp-content/plugins/my-plugin/plugin.php')
            ->and(FileBrowserFake::$fs['wp-content/plugins/my-plugin/old.php']['content'])->toBe('kept')
            ->and(collect(array_keys(FileBrowserFake::$fs))->contains(fn (string $k) => str_starts_with($k, $stage)))->toBeFalse()
            ->and(FileArchiveJob::latest('id')->first()->status)->toBe(FileArchiveStatus::Completed);
    });

    it('leaves nothing behind when the unpack fails part-way', function (string $archive) {
        fakeFileBrowserServer();
        FileBrowserFake::$fs["wp-content/plugins/{$archive}"] = ['type' => 'f', 'size' => 100];
        FileBrowserFake::$archives["wp-content/plugins/{$archive}"] = [
            ['type' => '-', 'size' => 5, 'name' => 'my-plugin/first.php'],
            ['type' => '-', 'size' => 5, 'name' => 'my-plugin/second.php'],
        ];
        FileBrowserFake::$extractFails = true;

        Queue::fake();
        $this->actingAs($this->admin)->postJson(filesUrl('/extract'), extractPayload("wp-content/plugins/{$archive}"))->assertAccepted();
        $job = FileArchiveJob::latest('id')->first();

        expect(fn () => app()->call([new RunFileArchive($job->id), 'handle']))->toThrow(FileOperationException::class);

        // The first entry was written (to the stage) before the failure; none of it survives anywhere.
        expect(collect(array_keys(FileBrowserFake::$fs))->contains(fn (string $k) => str_contains($k, 'first.php')))->toBeFalse()
            ->and(FileBrowserFake::$fs)->not->toHaveKey('wp-content/plugins/my-plugin')
            ->and($job->fresh()->reason)->toBe('command_failed')
            ->and($job->fresh()->message())->toBe(__('errors/application.archive_failed.command_failed'));
    })->with(['thing.tar.gz', 'thing.zip']);

    it('says some files may be in place when only the move into place failed', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$extractMoveFails = true;

        Queue::fake();
        extractTar([['type' => '-', 'size' => 5, 'name' => 'my-plugin/plugin.php']])->assertAccepted();
        $job = FileArchiveJob::latest('id')->first();

        expect(fn () => app()->call([new RunFileArchive($job->id), 'handle']))->toThrow(FileOperationException::class);

        expect($job->fresh()->reason)->toBe('extract_incomplete')
            ->and(collect(array_keys(FileBrowserFake::$fs))->contains(fn (string $k) => str_contains($k, '.panel/extract/')))->toBeFalse();
    });
});

describe('creating a directory', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
    });

    it('creates a new directory as the site\'s own user', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/directories'), ['path' => 'wp-content/uploads'])
            ->assertOk();

        expect(FileBrowserFake::$fs['wp-content/uploads']['type'])->toBe('d')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- mkdir')))->toBeTrue()
            ->and(ActivityLog::where('action', 'directory_created')->exists())->toBeTrue();
    });

    it('refuses a folder that already exists', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/uploads'] = ['type' => 'd'];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/directories'), ['path' => 'wp-content/uploads'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'path_exists')
            ->assertJsonValidationErrors(['path']);
    });

    it('refuses when a file already sits at that path', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/uploads'] = ['type' => 'f', 'content' => 'x'];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/directories'), ['path' => 'wp-content/uploads'])
            ->assertStatus(422);
    });

    it('404s when the containing directory does not exist', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/directories'), ['path' => 'no-such-dir/uploads'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'destination_missing');
    });

    it('refuses a viewer who cannot manage', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)
            ->postJson(filesUrl('/directories'), ['path' => 'wp-content/uploads'])
            ->assertForbidden();
    });
});

describe('renaming', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['old.txt'] = ['type' => 'f', 'content' => 'hello'];
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
    });

    it('renames a file as the site\'s own user', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'old.txt', 'target' => 'new.txt'])
            ->assertOk();

        expect(FileBrowserFake::$fs)->not->toHaveKey('old.txt')
            ->and(FileBrowserFake::$fs['new.txt']['content'])->toBe('hello')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- mv')))->toBeTrue()
            ->and(ActivityLog::where('action', 'file_renamed')->exists())->toBeTrue();
    });

    it('moves a file into a different directory', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'old.txt', 'target' => 'wp-content/old.txt'])
            ->assertOk();

        expect(FileBrowserFake::$fs)->toHaveKey('wp-content/old.txt');
    });

    it('refuses when the destination already exists — unlike upload, this never overwrites', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['new.txt'] = ['type' => 'f', 'content' => 'do not touch me'];

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'old.txt', 'target' => 'new.txt'])
            ->assertStatus(422);

        expect(FileBrowserFake::$fs['new.txt']['content'])->toBe('do not touch me');
    });

    it('404s when the source does not exist', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'nope.txt', 'target' => 'new.txt'])
            ->assertNotFound();
    });

    it('refuses a viewer who cannot manage', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)
            ->putJson(filesUrl('/rename'), ['path' => 'old.txt', 'target' => 'new.txt'])
            ->assertForbidden();
    });
});

describe('copying', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['old.txt'] = ['type' => 'f', 'content' => 'hello'];
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
    });

    it('names the folder that does not exist, not the file', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), ['path' => 'old.txt', 'target' => 'missing/new.txt'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'destination_missing')
            ->assertJsonValidationErrors(['target' => __('errors/application.destination_missing', ['path' => '/missing'])]);

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), ['paths' => ['old.txt'], 'target_directory' => 'missing'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['target_directory']);

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'old.txt', 'target' => 'missing/new.txt'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'destination_missing');
    });

    it('marks an occupied target with the field and a reason', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['taken.txt'] = ['type' => 'f', 'content' => 'x'];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), ['path' => 'old.txt', 'target' => 'taken.txt'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'path_exists')
            ->assertJsonValidationErrors(['target']);
    });

    it('copies a file as the site\'s own user, keeping the original', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), ['path' => 'old.txt', 'target' => 'new.txt'])
            ->assertOk();

        expect(FileBrowserFake::$fs)->toHaveKey('old.txt')
            ->and(FileBrowserFake::$fs['old.txt']['content'])->toBe('hello')
            ->and(FileBrowserFake::$fs['new.txt']['content'])->toBe('hello')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- cp -r')))->toBeTrue()
            ->and(ActivityLog::where('action', 'file_copied')->exists())->toBeTrue();
    });

    it('copies a directory into a different directory', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['a-folder'] = ['type' => 'd'];
        FileBrowserFake::$fs['a-folder/inside.txt'] = ['type' => 'f', 'content' => 'x'];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), ['path' => 'a-folder', 'target' => 'wp-content/a-folder'])
            ->assertOk();

        expect(FileBrowserFake::$fs)->toHaveKey('a-folder/inside.txt')
            ->and(FileBrowserFake::$fs)->toHaveKey('wp-content/a-folder/inside.txt');
    });

    it('refuses when the destination already exists — same non-overwrite default as rename', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['new.txt'] = ['type' => 'f', 'content' => 'do not touch me'];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), ['path' => 'old.txt', 'target' => 'new.txt'])
            ->assertStatus(422);

        expect(FileBrowserFake::$fs['new.txt']['content'])->toBe('do not touch me');
    });

    it('404s when the source does not exist', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), ['path' => 'nope.txt', 'target' => 'new.txt'])
            ->assertNotFound();
    });

    it('refuses a viewer who cannot manage', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)
            ->postJson(filesUrl('/copy'), ['path' => 'old.txt', 'target' => 'new.txt'])
            ->assertForbidden();
    });
});

describe('moving or copying a folder into itself', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['a'] = ['type' => 'd'];
        FileBrowserFake::$fs['a/b'] = ['type' => 'd'];
        FileBrowserFake::$fs['a/b/c'] = ['type' => 'd'];
        FileBrowserFake::$fs['a/inside.txt'] = ['type' => 'f', 'content' => 'x'];
        FileBrowserFake::$fs['ab'] = ['type' => 'd'];
    });

    $ranTransfer = fn (): bool => collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_contains($c, ' mv ') || str_contains($c, ' cp -r '));

    it('refuses a move into the folder itself with a 422, not a 500', function () use ($ranTransfer) {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'a', 'target' => 'a/b/a'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'into_itself')
            ->assertJsonValidationErrors(['target']);

        expect($ranTransfer())->toBeFalse()
            ->and(FileBrowserFake::$fs)->toHaveKey('a/inside.txt');
    });

    it('refuses a copy into the folder itself', function () use ($ranTransfer) {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), ['path' => 'a', 'target' => 'a/copy'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'into_itself');

        expect($ranTransfer())->toBeFalse();
    });

    it('refuses it however deep the target is, even below a folder that does not exist yet', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'a', 'target' => 'a/b/c/missing/a'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'into_itself');
    });

    it('says so in plain words', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'a', 'target' => 'a/b/a'])
            ->assertJsonPath('errors.target.0', "A folder can't be moved or copied into itself.");
    });

    it('still lets a folder move into a sibling whose name starts the same', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'a', 'target' => 'ab/a'])
            ->assertOk();

        expect(FileBrowserFake::$fs)->toHaveKey('ab/a/inside.txt');
    });

    it('leaves renaming to the same name to the "already exists" answer', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'a', 'target' => 'a'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'path_exists');
    });

    it('keeps the "not a folder" answer for a file moved below itself', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['path' => 'a/inside.txt', 'target' => 'a/inside.txt/x'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'destination_not_directory');
    });

    it('skips a selected folder that would land inside itself, and moves the rest', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), [
                'paths' => ['a', 'ab'],
                'target_directory' => 'a/b',
            ])
            ->assertOk();

        expect($response->json('failed'))->toBe([['path' => 'a', 'reason' => 'into_itself']])
            ->and($response->json('succeeded'))->toBe(['ab'])
            ->and(FileBrowserFake::$fs)->toHaveKey('a/inside.txt')
            ->and(FileBrowserFake::$fs)->toHaveKey('a/b/ab');
    });

    it('skips it in a bulk copy too, without running anything for it', function () use ($ranTransfer) {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), [
                'paths' => ['a'],
                'target_directory' => 'a',
            ])
            ->assertOk();

        expect($response->json('failed'))->toBe([['path' => 'a', 'reason' => 'into_itself']])
            ->and($ranTransfer())->toBeFalse();
    });
});

describe('compressing', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['my-plugin'] = ['type' => 'd'];
        FileBrowserFake::$fs['my-plugin/plugin.php'] = ['type' => 'f', 'content' => 'x'];
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
    });

    it('packages a folder into a tar.gz, the format extract already accepted', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), ['path' => 'my-plugin', 'target' => 'wp-content/backup.tar.gz'])
            ->assertAccepted();

        // ZIP does not carry Unix permissions, so a site zipped and unzipped loses a 0600
        // wp-config.php.
        expect(FileBrowserFake::$fs)->toHaveKey('wp-content/backup.tar.gz')
            // `--use-compress-program`, not `-z`: `-z` is gzip level 6 on one
            // core, which is what made a large compress impossible.
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- tar --use-compress-program=')))->toBeTrue()
            // Same cwd discipline as zip: bare names, so the archive does not
            // carry the server's directory layout inside it.
            ->and(FileBrowserFake::$cwds)->toContain('/home/siteowner/shop/public_html');
    });

    it('accepts .tgz too, and still refuses a name that is not an archive', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), ['path' => 'my-plugin', 'target' => 'wp-content/backup.tgz'])
            ->assertAccepted();

        // The extension decides the format, so an unrecognised one has no
        // command to run — refused rather than guessed at.
        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), ['path' => 'my-plugin', 'target' => 'wp-content/backup.rar'])
            ->assertStatus(422);
    });

    it('packages a folder into a new zip, running with the source\'s parent as cwd', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), ['path' => 'my-plugin', 'target' => 'wp-content/backup.zip'])
            ->assertAccepted();

        expect(FileBrowserFake::$fs)->toHaveKey('wp-content/backup.zip')
            // The archive contains relative paths (my-plugin/...), not the
            // full server path — that's what running with cwd set achieves.
            ->and(FileBrowserFake::$cwds)->toContain('/home/siteowner/shop/public_html')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- zip -r')))->toBeTrue()
            ->and(ActivityLog::where('action', 'files_compressed')->exists())->toBeTrue();
    });

    it('refuses a target that does not end in .zip', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), ['path' => 'my-plugin', 'target' => 'wp-content/backup.tar'])
            ->assertStatus(422);
    });

    it('refuses when the destination already exists', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['wp-content/backup.zip'] = ['type' => 'f', 'content' => 'already here'];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), ['path' => 'my-plugin', 'target' => 'wp-content/backup.zip'])
            ->assertStatus(422);
    });

    it('404s when the source does not exist', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), ['path' => 'nope', 'target' => 'wp-content/backup.zip'])
            ->assertNotFound();
    });

    it('refuses a viewer who cannot manage', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)
            ->postJson(filesUrl('/compress'), ['path' => 'my-plugin', 'target' => 'wp-content/backup.zip'])
            ->assertForbidden();
    });
});

describe('deleting', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['old.txt'] = ['type' => 'f', 'content' => 'hello'];
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/uploads'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/uploads/photo.jpg'] = ['type' => 'f'];
    });

    it('deletes a file as the site\'s own user, with confirm: true', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'old.txt', 'confirm' => true])
            ->assertOk();

        // Gone from where it was, but moved rather than destroyed: delete is
        // recoverable unless the caller asks otherwise.
        expect(FileBrowserFake::$fs)->not->toHaveKey('old.txt')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- mv')))->toBeTrue()
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- rm')))->toBeFalse()
            ->and(ActivityLog::where('action', 'file_deleted')->exists())->toBeTrue();
    });

    it('deletes permanently when asked, and only then', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'old.txt', 'confirm' => true, 'permanent' => true])
            ->assertOk();

        // The escape hatch has to stay real: deleting to free disk space must actually free it.
        expect(FileBrowserFake::$fs)->not->toHaveKey('old.txt')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- rm')))->toBeTrue();
    });

    it('deletes a directory recursively', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'wp-content/uploads', 'confirm' => true])
            ->assertOk();

        expect(FileBrowserFake::$fs)->not->toHaveKey('wp-content/uploads')
            ->and(FileBrowserFake::$fs)->not->toHaveKey('wp-content/uploads/photo.jpg');
    });

    it('refuses without confirm: true', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'old.txt'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('confirm');

        expect(FileBrowserFake::$fs)->toHaveKey('old.txt');
    });

    it('refuses to delete the site root', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => '', 'confirm' => true])
            ->assertStatus(422);
    });

    it('404s when the path does not exist', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'nope.txt', 'confirm' => true])
            ->assertNotFound();
    });

    it('refuses a viewer who cannot manage', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)
            ->deleteJson(filesUrl(), ['path' => 'old.txt', 'confirm' => true])
            ->assertForbidden();
    });
});

describe('restoring a backup', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['index.php'] = ['type' => 'f', 'size' => 20, 'content' => 'v2'];
        FileBrowserFake::$fs['.panel/backups'] = ['type' => 'd'];
        FileBrowserFake::$fs['.panel/backups/index.php.bak-20260805-090000'] = ['type' => 'f', 'content' => 'v1'];
    });

    it('puts a previous save back, and itself backs up what was there first', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/content/restore'), ['path' => 'index.php', 'backup' => 'index.php.bak-20260805-090000'])
            ->assertOk()
            ->assertJsonPath('content', "v1\n")
            ->assertJsonPath('version', sha1("v1\n"));

        // The fake's `cat` normalises output to end with one newline, same
        // as everywhere else this file asserts on read-then-write content.
        expect(FileBrowserFake::$fs['index.php']['content'])->toBe("v1\n")
            ->and(ActivityLog::where('action', 'file_restored')->exists())->toBeTrue();

        // The restored content comes back, so the editor need not ask.

        // Restoring is itself a write, so it backs up what "v2" was before
        // being replaced — restoring the wrong one is itself undoable. The new
        // copy lands above the web root; the one it restored FROM was seeded in
        // the pre-relocation location, so this also proves those are still
        // readable rather than stranded.
        $backupKeys = array_filter(
            array_keys(FileBrowserFake::$fs),
            fn (string $k) => str_starts_with($k, '/home/siteowner/shop/.panel/file-backups/index.php.bak-'),
        );
        expect($backupKeys)->toHaveCount(1);
    });

    it('refuses a name that is not shaped like a backup of this file — refused, not sanitised', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/content/restore'), ['path' => 'index.php', 'backup' => '../../../etc/passwd'])
            ->assertStatus(422);
    });

    it('refuses a backup name belonging to a different file', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['other.php'] = ['type' => 'f', 'content' => 'x'];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/content/restore'), ['path' => 'other.php', 'backup' => 'index.php.bak-20260805-090000'])
            ->assertStatus(422);
    });

    it('404s when the named backup does not exist on disk', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/content/restore'), ['path' => 'index.php', 'backup' => 'index.php.bak-20260101-000000'])
            ->assertNotFound();
    });

    it('refuses a viewer who cannot manage', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)
            ->postJson(filesUrl('/content/restore'), ['path' => 'index.php', 'backup' => 'index.php.bak-20260805-090000'])
            ->assertForbidden();
    });
});

describe('setting permissions on one file', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['index.php'] = ['type' => 'f', 'content' => 'x'];
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
    });

    it('sets the mode on a file as the site\'s own user', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/permissions'), ['path' => 'index.php', 'mode' => '600'])
            ->assertOk();

        expect(FileBrowserFake::$fs['index.php']['mode'])->toBe('600')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_starts_with($c, 'runuser -u siteowner -- chmod 600')))->toBeTrue()
            ->and(ActivityLog::where('action', 'file_chmod')->exists())->toBeTrue();
    });

    it('sets the mode on a directory', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/permissions'), ['path' => 'wp-content', 'mode' => '755'])
            ->assertOk();

        expect(FileBrowserFake::$fs['wp-content']['mode'])->toBe('755');
    });

    it('refuses a setuid mode', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/permissions'), ['path' => 'index.php', 'mode' => '4755'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('mode');
    });

    it('accepts sticky and setgid modes on a folder', function (string $mode) {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/permissions'), ['path' => 'wp-content', 'mode' => $mode])
            ->assertOk();

        expect(FileBrowserFake::$fs['wp-content']['mode'])->toBe($mode);
    })->with(['1777', '2775', '0755']);

    it('refuses setgid on a file', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/permissions'), ['path' => 'index.php', 'mode' => '2755'])
            ->assertUnprocessable()
            ->assertJsonPath('reason', 'setgid_file');

        expect(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_contains($c, 'chmod 2755')))->toBeFalse();
    });

    it('refuses a mode with an out-of-range digit', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/permissions'), ['path' => 'index.php', 'mode' => '899'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('mode');
    });

    it('404s when the path does not exist', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/permissions'), ['path' => 'nope.txt', 'mode' => '644'])
            ->assertNotFound();
    });

    it('refuses a viewer who cannot manage', function () {
        fakeFileBrowserServer();
        $user = User::factory()->create();
        grantPermission($user, 'app_file', view: true, manage: false);

        $this->actingAs($user)
            ->putJson(filesUrl('/permissions'), ['path' => 'index.php', 'mode' => '644'])
            ->assertForbidden();
    });
});

/*
 * Bulk operations: one request instead of one per path (the delete endpoint is throttled at
 * 10/min). These assert what makes a batch trustworthy: it really is one command, and a batch
 * that partly fails says exactly which parts.
 */
describe('bulk operations', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['cache'] = ['type' => 'd'];
        FileBrowserFake::$fs['cache/a.txt'] = ['type' => 'f', 'size' => 1];
        FileBrowserFake::$fs['cache/b.txt'] = ['type' => 'f', 'size' => 1];
        FileBrowserFake::$fs['cache/sub'] = ['type' => 'd'];
        FileBrowserFake::$fs['cache/sub/deep.txt'] = ['type' => 'f', 'size' => 1];
        FileBrowserFake::$fs['keep'] = ['type' => 'd'];
    });

    it('deletes a whole selection to the trash, keeping the batch together', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), [
                'paths' => ['cache/a.txt', 'cache/b.txt', 'cache/sub'],
                'confirm' => true,
                'count' => 3,
            ])
            ->assertOk()
            ->assertJsonPath('deleted', true);

        expect(FileBrowserFake::$fs)->not->toHaveKey('cache/a.txt')
            ->and(FileBrowserFake::$fs)->not->toHaveKey('cache/b.txt')
            ->and(collect(FileBrowserFake::$ran)->contains(fn (string $c) => str_contains($c, ' rm ')))->toBeFalse();

        // One timestamp for the selection, so twelve things deleted together
        // come back together rather than scattering across twelve folders.
        $batches = collect(array_keys(FileBrowserFake::$fs))
            ->filter(fn (string $k) => str_contains($k, '/.panel/trash/'))
            // `<batch>.paths` is that batch's record of what it holds.
            ->map(fn (string $k) => preg_replace('/\.paths$/', '', explode('/', explode('/.panel/trash/', $k)[1])[0]))
            ->unique();

        expect($batches)->toHaveCount(1);
    });

    it('deletes a whole selection in one pair of commands when permanent', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), [
                'paths' => ['cache/a.txt', 'cache/b.txt', 'cache/sub'],
                'confirm' => true,
                'count' => 3,
                'permanent' => true,
            ])
            ->assertOk()
            ->assertJsonPath('deleted', true)
            ->assertJsonPath('failed', []);

        expect(FileBrowserFake::$fs)->not->toHaveKey('cache/a.txt')
            ->and(FileBrowserFake::$fs)->not->toHaveKey('cache/b.txt')
            ->and(FileBrowserFake::$fs)->not->toHaveKey('cache/sub/deep.txt')
            ->and(FileBrowserFake::$fs)->toHaveKey('cache');

        // Directories and files go through separate commands: `delete()` has
        // always used -r only for a directory, and a blanket -rf would widen
        // what one mistaken path can destroy.
        $removals = collect(FileBrowserFake::$ran)->filter(fn (string $c) => str_contains($c, ' rm '));

        expect($removals)->toHaveCount(2)
            ->and($removals->first(fn (string $c) => str_contains($c, '-rf')))->toContain('cache/sub')
            ->and($removals->first(fn (string $c) => str_contains($c, '-f ') && ! str_contains($c, '-rf')))
            ->toContain('cache/a.txt')
            ->toContain('cache/b.txt');
    });

    it('reports each path that failed and still does the rest', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), [
                'paths' => ['cache/a.txt', 'cache/gone.txt', 'cache/b.txt'],
                'confirm' => true,
                'count' => 3,
            ])
            ->assertOk();

        expect($response->json('deleted'))->toBeFalse()
            ->and($response->json('succeeded'))->toEqualCanonicalizing(['cache/a.txt', 'cache/b.txt'])
            ->and($response->json('failed'))->toBe([['path' => 'cache/gone.txt', 'reason' => 'not_found']]);

        // The two that existed are gone: one bad path does not abandon the batch.
        expect(FileBrowserFake::$fs)->not->toHaveKey('cache/a.txt')
            ->and(FileBrowserFake::$fs)->not->toHaveKey('cache/b.txt');
    });

    it('refuses when the confirmed count disagrees with the selection', function () {
        fakeFileBrowserServer();

        // The realistic bulk-delete accident: a stale checkbox means the
        // selection is not what the user is looking at. `confirm` cannot
        // catch it — it is true either way.
        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), [
                'paths' => ['cache/a.txt', 'cache/b.txt'],
                'confirm' => true,
                'count' => 1,
            ])
            ->assertStatus(422);

        expect(FileBrowserFake::$fs)->toHaveKey('cache/a.txt');
    });

    it('refuses more paths than one argument vector can carry', function () {
        fakeFileBrowserServer();

        $paths = array_map(fn (int $i): string => "cache/f{$i}.txt", range(1, FileBrowser::MAX_BULK_PATHS + 1));

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['paths' => $paths, 'confirm' => true, 'count' => count($paths)])
            ->assertStatus(422);
    });

    it('validates every path in a selection, not just the first', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), [
                'paths' => ['cache/a.txt', '../../../etc/passwd'],
                'confirm' => true,
                'count' => 2,
            ])
            ->assertStatus(422);

        expect(FileBrowserFake::$fs)->toHaveKey('cache/a.txt');
    });

    it('moves a selection into a directory', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), [
                'paths' => ['cache/a.txt', 'cache/b.txt'],
                'target_directory' => 'keep',
            ])
            ->assertOk()
            ->assertJsonPath('renamed', true);

        expect(FileBrowserFake::$fs)->toHaveKey('keep/a.txt')
            ->and(FileBrowserFake::$fs)->toHaveKey('keep/b.txt')
            ->and(FileBrowserFake::$fs)->not->toHaveKey('cache/a.txt');
    });

    it('copies a selection without moving it', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), [
                'paths' => ['cache/a.txt', 'cache/sub'],
                'target_directory' => 'keep',
            ])
            ->assertOk();

        expect(FileBrowserFake::$fs)->toHaveKey('keep/a.txt')
            ->and(FileBrowserFake::$fs)->toHaveKey('keep/sub/deep.txt')
            // Still where it started, unlike a move.
            ->and(FileBrowserFake::$fs)->toHaveKey('cache/a.txt');
    });

    it('refuses to overwrite something already at the destination', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['keep/a.txt'] = ['type' => 'f', 'size' => 99];

        $response = $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), [
                'paths' => ['cache/a.txt', 'cache/b.txt'],
                'target_directory' => 'keep',
            ])
            ->assertOk();

        // The single-path form has always refused rather than overwritten; a
        // selection must not become the way around that.
        expect($response->json('failed'))->toBe([['path' => 'cache/a.txt', 'reason' => 'exists']])
            ->and($response->json('succeeded'))->toBe(['cache/b.txt'])
            ->and(FileBrowserFake::$fs['keep/a.txt']['size'])->toBe(99)
            ->and(FileBrowserFake::$fs)->toHaveKey('cache/a.txt');
    });

    it('chmods a selection in one command and verifies the mode landed', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/permissions'), [
                'paths' => ['cache/a.txt', 'cache/b.txt'],
                'mode' => '600',
            ])
            ->assertOk()
            ->assertJsonPath('chmoded', true);

        expect(FileBrowserFake::$fs['cache/a.txt']['mode'])->toBe('600')
            ->and(FileBrowserFake::$fs['cache/b.txt']['mode'])->toBe('600')
            ->and(collect(FileBrowserFake::$ran)->filter(fn (string $c) => str_contains($c, ' chmod ')))
            ->toHaveCount(1);
    });

    it('zips a selection from one folder', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), [
                'paths' => ['cache/a.txt', 'cache/b.txt'],
                'target' => 'cache/bundle.zip',
            ])
            ->assertAccepted();

        expect(FileBrowserFake::$fs)->toHaveKey('cache/bundle.zip');

        // Bare names, run from their shared parent — otherwise the archive
        // contains the whole absolute path.
        $zip = collect(FileBrowserFake::$ran)->first(fn (string $c) => str_contains($c, ' zip '));

        expect($zip)->toEndWith('a.txt b.txt');
    });

    it('refuses to zip sources spread across folders', function () {
        fakeFileBrowserServer();

        // There is no single directory to run `zip` from, so there is no way
        // to produce bare names for both.
        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), [
                'paths' => ['cache/a.txt', 'cache/sub/deep.txt'],
                'target' => 'cache/bundle.zip',
            ])
            ->assertStatus(422);
    });
});

/*
 * Rate limiting on the resumable-upload endpoints.
 *
 * `bootstrap/app.php` prepends `throttle:api` to every API route and a per-route throttle stacks
 * with it, so the lower of the two wins. These endpoints declare 240/min and 1200/min because one
 * upload is thousands of requests; the global limit must not cap them.
 *
 * Asserted by making the requests: the declared limit and the effective limit differ, and only
 * the effective one is observable.
 */
describe('upload throttling', function () {
    it('lets an upload run past the global api limit', function () {
        fakeFileBrowserServer();

        // Pinned rather than read from the environment: the loop count derives from the global
        // limit but the assertion is against the route's own 240/min, so a RATE_LIMIT_API above 210
        // in a developer's .env would overshoot it.
        config(['server.rate_limits.api' => 180]);

        // Past the global budget entirely: anything beyond it proves the
        // route's own limit is the one in force.
        $beyondGlobal = (int) config('server.rate_limits.api') + 30;

        for ($i = 1; $i <= $beyondGlobal; $i++) {
            $response = $this->actingAs($this->admin)
                ->getJson(filesUrl('/uploads/'.str_repeat('a', 32)));

            expect($response->getStatusCode())->not->toBe(429);
        }
    });

    it('still bounds the endpoints that are not part of an upload', function () {
        fakeFileBrowserServer();

        // The global limit is deliberately left on everything else: removing
        // it wholesale would be a rate limiter that bounds nothing.
        $statuses = [];
        $beyondGlobal = (int) config('server.rate_limits.api') + 10;

        for ($i = 1; $i <= $beyondGlobal; $i++) {
            $statuses[] = $this->actingAs($this->admin)->getJson(filesUrl())->getStatusCode();
        }

        expect($statuses)->toContain(429);
    });
});

it('treats an empty path as the site root, as documented', function () {
    // `?path=` reaches the request as null (ConvertEmptyStringsToNull); it was refused with "The path
    // field must be a string".
    FileBrowserFake::reset();
    FileBrowserFake::$fs[''] = ['type' => 'd'];
    FileBrowserFake::$fs['index.php'] = ['type' => 'f', 'content' => '<?php'];
    fakeFileBrowserServer();

    $this->actingAs($this->admin)->getJson(filesUrl().'?path=')->assertOk()->assertJsonPath('path', '');
    $this->actingAs($this->admin)->getJson(filesUrl('/search').'?q=index&path=')->assertOk();
});

describe('trash', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['old.txt'] = ['type' => 'f', 'size' => 5, 'content' => 'gone?'];
    });

    it('lists what was deleted from inside a folder, not the folder, and restores it', function () {
        // Deleting `qa/note.txt` makes `<batch>/qa/` as scaffolding; the listing must not read that
        // back as a deleted folder `qa` (it hid the file, and "restore all" tried to restore a `qa`
        // that was never deleted).
        fakeFileBrowserServer();
        FileBrowserFake::$fs['qa'] = ['type' => 'd'];
        FileBrowserFake::$fs['qa/note.txt'] = ['type' => 'f', 'size' => 9, 'content' => 'hello v1'];

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'qa/note.txt', 'confirm' => true])
            ->assertOk();

        $trash = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->assertOk()->json('trash');

        expect(collect($trash)->pluck('path')->all())->toBe(['qa/note.txt']);

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/trash/restore'), ['batch' => $trash[0]['batch']])
            ->assertOk()
            ->assertJsonPath('restored', true)
            ->assertJsonPath('succeeded', ['qa/note.txt']);

        expect(FileBrowserFake::$fs['qa/note.txt']['content'] ?? null)->toBe('hello v1');
    });

    describe('after a restore (OB-11)', function () {
        // What a batch leaves in the trash directory, as the fake file system holds it.
        function trashLeftovers(): array
        {
            return array_values(array_filter(
                array_keys(FileBrowserFake::$fs),
                fn (string $path): bool => str_contains($path, '/.panel/trash/'),
            ));
        }

        it('removes the batch\'s record and its empty folders once everything is back', function () {
            fakeFileBrowserServer();
            FileBrowserFake::$fs['qa'] = ['type' => 'd'];
            FileBrowserFake::$fs['qa/note.txt'] = ['type' => 'f', 'size' => 9, 'content' => 'hello v1'];

            $this->actingAs($this->admin)->deleteJson(filesUrl(), ['path' => 'qa/note.txt', 'confirm' => true])->assertOk();

            $batch = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->json('trash.0.batch');
            // The deletion left a record and `<batch>/qa/` scaffolding, as it does on the real disk.
            expect(trashLeftovers())->not->toBeEmpty();

            $this->actingAs($this->admin)
                ->postJson(filesUrl('/trash/restore'), ['batch' => $batch, 'path' => 'qa/note.txt'])
                ->assertOk();

            expect(FileBrowserFake::$fs['qa/note.txt']['content'])->toBe('hello v1')
                ->and(trashLeftovers())->toBe([]);
        });

        it('does the same when the whole batch is restored at once', function () {
            fakeFileBrowserServer();
            FileBrowserFake::$fs['other.txt'] = ['type' => 'f', 'size' => 7, 'content' => 'also gone'];

            $this->actingAs($this->admin)
                ->deleteJson(filesUrl(), ['paths' => ['old.txt', 'other.txt'], 'count' => 2, 'confirm' => true])
                ->assertOk();

            $batch = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->json('trash.0.batch');

            $this->actingAs($this->admin)->postJson(filesUrl('/trash/restore'), ['batch' => $batch])
                ->assertOk()->assertJsonPath('restored', true);

            expect(trashLeftovers())->toBe([]);
        });

        it('keeps the record while something of the batch is still in the trash', function () {
            fakeFileBrowserServer();
            FileBrowserFake::$fs['other.txt'] = ['type' => 'f', 'size' => 7, 'content' => 'also gone'];

            $this->actingAs($this->admin)
                ->deleteJson(filesUrl(), ['paths' => ['old.txt', 'other.txt'], 'count' => 2, 'confirm' => true])
                ->assertOk();

            $batch = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->json('trash.0.batch');

            $this->actingAs($this->admin)
                ->postJson(filesUrl('/trash/restore'), ['batch' => $batch, 'path' => 'old.txt'])
                ->assertOk();

            // other.txt is still recoverable, so it must still be listed.
            $listed = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->json('trash');

            expect(collect($listed)->pluck('path')->all())->toBe(['other.txt'])
                ->and(collect(trashLeftovers())->contains(fn (string $path): bool => str_ends_with($path, '.paths')))->toBeTrue();
        });

        it('keeps the record when the batch restore left a path behind', function () {
            fakeFileBrowserServer();
            FileBrowserFake::$fs['other.txt'] = ['type' => 'f', 'size' => 7, 'content' => 'also gone'];

            $this->actingAs($this->admin)
                ->deleteJson(filesUrl(), ['paths' => ['old.txt', 'other.txt'], 'count' => 2, 'confirm' => true])
                ->assertOk();

            $batch = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->json('trash.0.batch');
            FileBrowserFake::$fs['old.txt'] = ['type' => 'f', 'size' => 3, 'content' => 'new'];

            $this->actingAs($this->admin)->postJson(filesUrl('/trash/restore'), ['batch' => $batch])
                ->assertOk()->assertJsonPath('restored', false);

            $listed = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->json('trash');

            expect(collect($listed)->pluck('path')->all())->toBe(['old.txt'])
                ->and(collect(trashLeftovers())->contains(fn (string $path): bool => str_ends_with($path, '.paths')))->toBeTrue();
        });
    });

    it('empties the trash by removing what is in it, never the directory', function () {
        // `.panel` is root's, so the site user cannot remove `trash` itself: `rm -rf <trash>` deletes
        // everything, then fails on the directory, which must not turn emptying into a 500.
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl('/trash'), ['confirm' => true])
            ->assertOk();

        $trash = '/home/siteowner/shop/.panel/trash';
        $ran = collect(FileBrowserFake::$ran);

        expect($ran->contains(fn (string $c) => str_contains($c, "find {$trash} -mindepth 1 -maxdepth 1 -exec rm -rf {} +")))->toBeTrue()
            ->and($ran->contains(fn (string $c) => str_ends_with($c, "rm -rf {$trash}")))->toBeFalse();
    });

    it('empties one batch together with its record', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl('/trash'), ['batch' => '20260929-093707', 'confirm' => true])
            ->assertOk();

        $trash = '/home/siteowner/shop/.panel/trash';

        expect(collect(FileBrowserFake::$ran)->contains(
            fn (string $c) => str_contains($c, "rm -rf {$trash}/20260929-093707 {$trash}/20260929-093707.paths")
        ))->toBeTrue();
    });

    it('lists each item of a selection deleted from inside a folder', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['qa'] = ['type' => 'd'];
        FileBrowserFake::$fs['qa/keep'] = ['type' => 'd'];
        FileBrowserFake::$fs['qa/keep/a.txt'] = ['type' => 'f', 'size' => 1, 'content' => 'a'];
        FileBrowserFake::$fs['qa/keep2'] = ['type' => 'd'];

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['paths' => ['qa/keep', 'qa/keep2'], 'confirm' => true, 'count' => 2])
            ->assertOk();

        $trash = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->assertOk()->json('trash');

        // Both, and only the tops of the two deleted trees — not `qa`, and not
        // `qa/keep/a.txt`.
        expect(collect($trash)->pluck('path')->sort()->values()->all())->toBe(['qa/keep', 'qa/keep2']);
    });

    it('lists what was deleted with its size and retention, then puts it back', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'old.txt', 'confirm' => true])
            ->assertOk();

        // Listed with where it came from — "config.php" alone does not tell
        // anyone which one it was — and the reclaimable bytes are measured
        // recursively, rather than reporting a directory inode's tiny size.
        $response = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->assertOk();
        $trash = $response->json('trash');

        expect($trash)->toHaveCount(1)
            ->and($trash[0]['path'])->toBe('old.txt')
            ->and($trash[0]['batch'])->toMatch('/^\d{8}-\d{6}$/')
            ->and($trash[0]['size'])->toBe(5)
            ->and($trash[0]['size_human'])->not->toBeNull()
            ->and($response->json('total_size'))->toBe(5)
            ->and($response->json('retention_days'))->toBe((int) config('server.applications.trash_retention_days'));

        $restore = $this->actingAs($this->admin)
            ->postJson(filesUrl('/trash/restore'), ['batch' => $trash[0]['batch'], 'path' => 'old.txt'])
            ->assertOk();

        expect($restore->json('restored'))->toBeTrue()
            ->and($restore->json('succeeded'))->toBe(['old.txt'])
            ->and($restore->json('failed'))->toBe([])
            ->and(FileBrowserFake::$fs)->toHaveKey('old.txt');
    });

    it('restores a batch independently, reporting occupied paths without blocking others', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$fs['other.txt'] = ['type' => 'f', 'size' => 7, 'content' => 'also gone'];

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['paths' => ['old.txt', 'other.txt'], 'count' => 2, 'confirm' => true])
            ->assertOk();

        $batch = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->json('trash.0.batch');

        // The live file wins. Batch restore must still recover other.txt.
        FileBrowserFake::$fs['old.txt'] = ['type' => 'f', 'size' => 3, 'content' => 'new'];

        $response = $this->actingAs($this->admin)
            ->postJson(filesUrl('/trash/restore'), ['batch' => $batch])
            ->assertOk();

        expect($response->json('restored'))->toBeFalse()
            ->and($response->json('succeeded'))->toBe(['other.txt'])
            ->and($response->json('failed'))->toBe([['path' => 'old.txt', 'reason' => 'exists']])
            ->and(FileBrowserFake::$fs['old.txt']['content'])->toBe('new')
            ->and(FileBrowserFake::$fs)->toHaveKey('other.txt');
    });

    it('refuses to restore over something that is there again', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'old.txt', 'confirm' => true])
            ->assertOk();

        $batch = $this->actingAs($this->admin)->getJson(filesUrl('/trash'))->json('trash.0.batch');

        // Something new at the same path. Restoring must not win silently:
        // the file that is there now is the one somebody kept.
        FileBrowserFake::$fs['old.txt'] = ['type' => 'f', 'size' => 3, 'content' => 'new'];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/trash/restore'), ['batch' => $batch, 'path' => 'old.txt'])
            ->assertStatus(422);

        expect(FileBrowserFake::$fs['old.txt']['content'])->toBe('new');
    });

    it('refuses a batch name that is not a timestamp', function () {
        fakeFileBrowserServer();

        // It is half a filesystem path. The only thing keeping `..` out of it
        // is that it can never be anything but digits and a dash.
        $this->actingAs($this->admin)
            ->postJson(filesUrl('/trash/restore'), ['batch' => '../../etc', 'path' => 'old.txt'])
            ->assertStatus(422);
    });
});

describe('trash retention', function () {
    it('is actually scheduled, not merely written', function () {
        // Guards against pruneTrash() having no call site: the retention code, config key and API docs
        // all existed and nothing ever ran it.
        $events = collect(app(Schedule::class)->events())
            ->map(fn ($event): string => (string) $event->command);

        expect($events->contains(fn (string $c): bool => str_contains($c, 'files:prune-trash')))->toBeTrue();
    });

    it('sweeps every application, and one bad site does not stop the rest', function () {
        fakeFileBrowserServer();

        $this->artisan('files:prune-trash')->assertSuccessful();

        // The sweep is a find per site, with the configured window in it.
        $days = (int) config('server.applications.trash_retention_days');

        expect(collect(FileBrowserFake::$ran)->contains(
            fn (string $c): bool => str_contains($c, 'trash') && str_contains($c, '-mtime') && str_contains($c, '+'.$days)
        ))->toBeTrue();
    });
});

describe('panel directory ownership', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['index.php'] = ['type' => 'f', 'content' => '<?php echo "hi";'];
    });

    it('creates the backup directory elevated and hands it to the site user', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => 'new content'])
            ->assertOk();

        // `.panel` belongs to root: the web server driver creates it through ServerOps (which elevates)
        // and provisioning's chown only descends the document root. So `runuser -u siteowner -- mkdir`
        // inside it is permission denied; a faked Process never returns EACCES.
        expect(collect(FileBrowserFake::$ran)->contains(
            fn (string $c): bool => $c === 'chown -h siteowner:siteowner /home/siteowner/shop/.panel/file-backups'
        ))->toBeTrue();
    });

    it('creates the trash directory elevated and hands it to the site user', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'index.php', 'confirm' => true])
            ->assertOk();

        expect(collect(FileBrowserFake::$ran)->contains(
            fn (string $c): bool => $c === 'chown -h siteowner:siteowner /home/siteowner/shop/.panel/trash'
        ))->toBeTrue();
    });

    it('never hands over .panel itself, only the directory in use', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->deleteJson(filesUrl(), ['path' => 'index.php', 'confirm' => true])
            ->assertOk();

        // Write permission on a directory is what allows unlinking the files
        // in it, and `.panel` holds the Basic Auth credential. A system user
        // with SSH access must not be able to delete the `.htpasswd` an
        // administrator put in front of its site.
        expect(collect(FileBrowserFake::$ran)->contains(
            fn (string $c): bool => str_starts_with($c, 'chown')
                && str_ends_with($c, '/home/siteowner/shop/.panel')
        ))->toBeFalse();
    });
});

describe('the directory the browser is rooted at', function () {
    beforeEach(function () {
        $systemUser = SystemUser::create(['username' => 'statamic', 'home_path' => '/home/statamic']);

        $this->webRooted = Application::forceCreate([
            'system_user_id' => $systemUser->id,
            'name' => 'Statamic', 'slug' => 'statamic', 'domain' => 'statamic.test',
            'site_type' => 'statamic', 'serving_profile' => 'php',
            'status' => 'active', 'web_root' => '/public', 'php_version' => '8.4',
        ]);
    });

    it('browses the code root, not the served subdirectory', function () {
        // Statamic and Craft always serve from a subdirectory, and so does any
        // git site with a web root. Rooted at the document root, the file
        // manager could show neither the .env the Environment screen edits nor
        // composer.json, vendor/ or the site's config — only the small served
        // folder, with no path a user could type to reach the rest.
        $ran = new ArrayObject;

        Process::fake(function ($process) use ($ran) {
            $command = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;
            $ran[] = $command;

            // `stat` asks find for the type; without an answer the browser
            // 404s before it ever lists anything.
            return in_array('-maxdepth', $command, true) && in_array('0', $command, true)
                ? Process::result(output: "d\t4096")
                : Process::result(output: '');
        });

        app(FileBrowser::class)->list($this->webRooted->load('systemUser'), '');

        // Wrapped in `runuser -u <site user> -- find <target> …`, so the
        // target is the argument after `find`, not a fixed index.
        $find = collect($ran)->first(fn (array $c): bool => in_array('-mindepth', $c, true));
        $target = $find[array_search('find', $find, true) + 1] ?? '';

        expect($target)->toBe('/home/statamic/statamic/public_html')
            ->not->toEndWith('/public');
    });

    it('still cannot reach the panel directory from that root', function () {
        // The reason .panel sits above public_html rather than inside it: it
        // holds the Basic Auth hash and the pre-push database dump, and the
        // browser's traversal guard confines every path to the root below.
        // Moving the root up one level must not have moved it inside.
        $application = $this->webRooted->load('systemUser');

        expect($application->panelPath())->not->toStartWith($application->publicHtmlPath().'/')
            ->and($application->publicHtmlPath())->toStartWith($application->rootPath().'/');
    });
});

describe('the user may save a file without a copy', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['index.php'] = ['type' => 'f', 'size' => 20, 'content' => 'v2'];
        FileBrowserFake::$fs['.panel/backups'] = ['type' => 'd'];
        FileBrowserFake::$fs['.panel/backups/index.php.bak-20260805-090000'] = ['type' => 'f', 'content' => 'v1'];
    });

    $newCopies = fn (): array => array_values(array_filter(
        array_keys(FileBrowserFake::$fs),
        fn (string $k): bool => str_starts_with($k, '/home/siteowner/shop/.panel/file-backups/index.php.bak-'),
    ));

    it('still keeps a copy when nothing is said', function () use ($newCopies) {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => 'v3'])->assertOk();

        expect($newCopies())->toHaveCount(1);
    });

    it('saves without a copy when the user turns it off, and says so in the log', function () use ($newCopies) {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => 'v3', 'safety_copy' => false])
            ->assertOk();

        expect($newCopies())->toBe([])
            ->and(FileBrowserFake::$fs['index.php']['content'])->toBe('v3')
            ->and(ActivityLogResource::make(ActivityLog::where('action', 'file_edited')->latest('id')->first())->resolve()['description'])
            ->toEndWith('(without a safety copy)');
    });

    it('puts a previous version back without a copy of the current one', function () use ($newCopies) {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/content/restore'), ['path' => 'index.php', 'backup' => 'index.php.bak-20260805-090000', 'safety_copy' => false])
            ->assertOk();

        expect($newCopies())->toBe([])
            ->and(FileBrowserFake::$fs['index.php']['content'])->toBe("v1\n");
    });

    it('refuses a value that is not true or false', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/content'), ['path' => 'index.php', 'content' => 'x', 'safety_copy' => 'maybe'])
            ->assertJsonValidationErrors('safety_copy');
    });
});

/** `$usable` bytes free above the reserve, on every disk. */
function filesUsableSpace(int $usable): void
{
    $folder = Mockery::mock(LocalBackupFolder::class, [app(ServerOps::class), app(HomeDirectoryAccess::class)])->makePartial();
    $folder->shouldReceive('space')->andReturn(['free' => 1024 ** 3, 'total' => 100 * 1024 ** 3]);
    app()->instance(LocalBackupFolder::class, $folder);
    config(['server.backups.local.min_free_percent' => 0, 'server.backups.local.min_free_bytes' => 1024 ** 3 - $usable]);
}

describe('room on the disk first', function () {
    it('refuses to compress what would not fit, before anything is queued', function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['my-plugin'] = ['type' => 'd'];
        FileBrowserFake::$fs['my-plugin/plugin.php'] = ['type' => 'f', 'size' => 5000, 'content' => 'x'];
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
        fakeFileBrowserServer();
        filesUsableSpace(4999);

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), ['path' => 'my-plugin', 'target' => 'wp-content/backup.tar.gz'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('disk_space');

        expect(FileBrowserFake::$fs)->not->toHaveKey('wp-content/backup.tar.gz');
    });

    it('compresses when it fits', function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['my-plugin'] = ['type' => 'd'];
        FileBrowserFake::$fs['my-plugin/plugin.php'] = ['type' => 'f', 'size' => 5000, 'content' => 'x'];
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
        fakeFileBrowserServer();
        filesUsableSpace(5000);

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/compress'), ['path' => 'my-plugin', 'target' => 'wp-content/backup.tar.gz'])
            ->assertAccepted();
    });

    it('refuses to unpack what would not fit, counting what the archive says it holds', function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['wp-content'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/plugins'] = ['type' => 'd'];
        FileBrowserFake::$fs['wp-content/plugins/thing.zip'] = ['type' => 'f', 'size' => 100];
        fakeFileBrowserServer();
        FileBrowserFake::$archives['wp-content/plugins/thing.zip'] = [
            ['type' => 'd', 'size' => 0, 'name' => 'my-plugin/'],
            ['type' => '-', 'size' => 9000, 'name' => 'my-plugin/plugin.php'],
        ];
        filesUsableSpace(8999);

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), ['path' => 'wp-content/plugins/thing.zip', 'target' => 'wp-content/plugins'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('disk_space');

        expect(FileBrowserFake::$fs)->not->toHaveKey('wp-content/plugins/my-plugin/plugin.php');
    });
});

describe('the application\'s own folder as a destination', function () {
    beforeEach(function () {
        FileBrowserFake::reset();
        FileBrowserFake::$fs['thing.zip'] = ['type' => 'f', 'size' => 100];
        FileBrowserFake::$fs['docs'] = ['type' => 'd'];
        FileBrowserFake::$fs['docs/a.txt'] = ['type' => 'f', 'content' => 'a'];
    });

    it('extracts into it when the target is empty, as "Application folder" sends', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['thing.zip'] = [
            ['type' => 'd', 'size' => 0, 'name' => 'my-plugin/'],
            ['type' => '-', 'size' => 12, 'name' => 'my-plugin/plugin.php'],
        ];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), ['path' => 'thing.zip', 'target' => ''])
            ->assertAccepted();

        expect(FileBrowserFake::$fs)->toHaveKey('my-plugin/plugin.php');
    });

    it('still refuses a request with no target at all', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), ['path' => 'thing.zip'])
            ->assertJsonValidationErrors('target');
    });

    it('still refuses an archive that would climb out of it', function () {
        fakeFileBrowserServer();
        FileBrowserFake::$archives['thing.zip'] = [['type' => '-', 'size' => 1, 'name' => '../escape.php']];

        $this->actingAs($this->admin)
            ->postJson(filesUrl('/extract'), ['path' => 'thing.zip', 'target' => ''])
            ->assertStatus(422);

        expect(FileBrowserFake::$fs)->not->toHaveKey('../escape.php');
    });

    it('moves several files into it', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['paths' => ['docs/a.txt'], 'target_directory' => '']);

        expect($response->status())->toBeLessThan(300, (string) $response->getContent())
            ->and(FileBrowserFake::$fs)->toHaveKey('a.txt')
            ->and(FileBrowserFake::$fs)->not->toHaveKey('docs/a.txt');
    });

    it('still refuses a bulk move with no destination at all', function () {
        fakeFileBrowserServer();

        $this->actingAs($this->admin)
            ->putJson(filesUrl('/rename'), ['paths' => ['docs/a.txt']])
            ->assertJsonValidationErrors('target_directory');
    });

    it('copies several files into it', function () {
        fakeFileBrowserServer();

        $response = $this->actingAs($this->admin)
            ->postJson(filesUrl('/copy'), ['paths' => ['docs/a.txt'], 'target_directory' => '']);

        expect($response->status())->toBeLessThan(300, (string) $response->getContent())
            ->and(FileBrowserFake::$fs)->toHaveKey('a.txt')
            ->and(FileBrowserFake::$fs)->toHaveKey('docs/a.txt');
    });
});
