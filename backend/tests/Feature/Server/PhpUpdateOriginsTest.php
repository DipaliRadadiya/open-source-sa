<?php

use App\Models\ServerCapability;
use App\Models\User;
use App\Services\Panel\UpdateScript;
use App\Services\Server\Php\PhpUpdateOrigins;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Symfony\Component\Process\Exception\RuntimeException;

/*
 * PHP's repository in the automatic security updates (S-18).
 *
 * unattended-upgrades allowed Ubuntu's own origins only, so PHP's security releases from
 * packages.sury.org (LiteSpeed's lsphp on OpenLiteSpeed) never installed on their own: PHP 8.4.29
 * (17 Dec 2026, 15 advisories) reached no server unless someone ran apt by hand. A panel-owned
 * apt.conf.d drop-in adds PHP's origin; the installer writes it for new servers, the panel update
 * for existing ones (inside `runtimes:switch-php-repository`, not a step of its own: the update
 * script is rendered by the release being updated FROM, so a new step would run only from the
 * second update), and Settings counts the PHP updates the automatic run will install.
 */

const PHP_ORIGINS_LOCALES = ['en', 'de', 'es', 'fr', 'hi', 'ja', 'pt', 'ru'];

beforeEach(function () {
    $this->dir = sys_get_temp_dir().'/sv-oss-php-origins-'.getmypid().'-'.bin2hex(random_bytes(4));
    File::ensureDirectoryExists($this->dir);
    config(['server.php_update_origins.file' => $this->dir.'/51panel-php-origins']);
});

afterEach(fn () => File::deleteDirectory($this->dir));

function phpOriginsStack(string $stack, string $webServer): void
{
    ServerCapability::query()->delete();
    ServerCapability::create([
        'stack' => $stack, 'web_server' => $webServer,
        'capabilities' => ['php' => true, 'node' => false, 'serving_profiles' => ['php', 'node', 'static']],
        'source' => 'installer', 'verified_at' => now(),
    ]);
}

/**
 * A box answering the drop-in's two commands: `cat` (read as root) and `tee` (write as root).
 * Every command is logged, so "did not write" is an assertion, not an assumption.
 */
function phpOriginsBox(array $options = []): ArrayObject
{
    $box = new ArrayObject(['log' => []]);

    Process::fake(function ($process) use ($box, $options) {
        $cmd = $process->command;
        $box['log'] = [...$box['log'], implode(' ', $cmd)];

        return match ($cmd[0]) {
            // The switch's own look at apt's sources; a spawn failure is what "could not look" means.
            'find' => ($options['find_fails'] ?? false)
                ? throw new RuntimeException('proc_open(): posix_spawn() failed: Permission denied')
                : Process::result(),
            // No sury list, no PPA: the switch has nothing to do on these boxes.
            'test' => Process::result(exitCode: 1),
            'cat' => is_file($cmd[1])
                ? Process::result(output: (string) file_get_contents($cmd[1]))
                : Process::result(exitCode: 1, errorOutput: "cat: {$cmd[1]}: No such file or directory"),
            'tee' => ($options['tee_fails'] ?? false)
                ? Process::result(exitCode: 1, errorOutput: 'tee: Permission denied')
                : (function () use ($cmd, $process) {
                    file_put_contents($cmd[1], (string) $process->input);

                    return Process::result();
                })(),
            default => Process::result(),
        };
    });

    return $box;
}

const PHP_ORIGINS_SURY = <<<'CONF'
// Managed by the panel: PHP's security releases install with Ubuntu's own.
// Only fixes within each installed PHP version arrive (8.4.29 -> 8.4.30, never 8.5).
Unattended-Upgrade::Origins-Pattern {
    "origin=deb.sury.org,codename=${distro_codename}";
};

CONF;

const PHP_ORIGINS_LITESPEED = <<<'CONF'
// Managed by the panel: PHP's security releases install with Ubuntu's own.
// Only fixes within each installed PHP version arrive (8.4.29 -> 8.4.30, never 8.5).
Unattended-Upgrade::Origins-Pattern {
    "origin=LiteSpeedTech,archive=${distro_codename}";
};
// The web server from the same repository stays a manual upgrade.
Unattended-Upgrade::Package-Blacklist {
    "openlitespeed";
};

CONF;

// ─── The panel update: runtimes:switch-php-repository ───────────────────────

it('adds packages.sury.org on the FPM stacks', function (string $stack, string $webServer) {
    phpOriginsStack($stack, $webServer);
    $box = phpOriginsBox();

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('now include PHP from packages.sury.org')
        ->assertSuccessful();

    expect(file_get_contents($this->dir.'/51panel-php-origins'))->toBe(PHP_ORIGINS_SURY)
        ->and(collect($box['log'])->filter(fn ($l) => str_starts_with($l, 'tee '))->count())->toBe(1);
})->with([
    'lemp' => ['lemp', 'nginx'],
    'lamp' => ['lamp', 'apache'],
    'mern' => ['mern', 'nginx'],
    'docker' => ['docker', 'nginx'],
]);

it("adds LiteSpeed's lsphp on OpenLiteSpeed, and keeps the openlitespeed web server a manual upgrade", function () {
    phpOriginsStack('ols', 'openlitespeed');
    phpOriginsBox();

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain("now include PHP from LiteSpeed's repository")
        ->assertSuccessful();

    expect(file_get_contents($this->dir.'/51panel-php-origins'))->toBe(PHP_ORIGINS_LITESPEED);
});

it("matches LiteSpeed's repository by its Suite, because its Release file has no Codename", function () {
    // Found live (24.04, Dec 2026): LiteSpeed's Release reads `Origin: LiteSpeedTech`,
    // `Suite: noble` and no `Codename:` line, so unattended-upgrades' own is_allowed_origin()
    // rejected lsphp84 under `codename=noble`: lsphp would never have upgraded. sury.org's Release
    // has a Codename, so it keeps the codename match.
    expect(config('server.php_update_origins.sources.litespeed.pattern'))
        ->toBe('origin=LiteSpeedTech,archive=${distro_codename}')
        ->not->toContain('codename=')
        ->and(config('server.php_update_origins.sources.sury.pattern'))
        ->toBe('origin=deb.sury.org,codename=${distro_codename}');
});

it('leaves an unchanged file alone on a re-run, and rewrites only its own file when it differs', function () {
    phpOriginsStack('lemp', 'nginx');
    file_put_contents($this->dir.'/51panel-php-origins', PHP_ORIGINS_SURY);
    file_put_contents($this->dir.'/50unattended-upgrades', "Unattended-Upgrade::Allowed-Origins { };\n");
    $box = phpOriginsBox();

    $this->artisan('runtimes:switch-php-repository')->expectsOutputToContain('already include PHP from packages.sury.org')->assertSuccessful();

    expect(collect($box['log'])->filter(fn ($l) => str_starts_with($l, 'tee '))->all())->toBe([]);

    // Edited by hand: put back. Nothing else is touched.
    file_put_contents($this->dir.'/51panel-php-origins', "// edited\n");
    $box = phpOriginsBox();

    $this->artisan('runtimes:switch-php-repository')->assertSuccessful();

    expect(file_get_contents($this->dir.'/51panel-php-origins'))->toBe(PHP_ORIGINS_SURY)
        ->and(file_get_contents($this->dir.'/50unattended-upgrades'))->toBe("Unattended-Upgrade::Allowed-Origins { };\n")
        ->and(collect($box['log'])->filter(fn ($l) => str_starts_with($l, 'tee '))->values()->all())
        ->toBe(['tee '.$this->dir.'/51panel-php-origins']);
});

it('reports a write it could not make, with a reference, and fails the step', function () {
    phpOriginsStack('lemp', 'nginx');
    phpOriginsBox(['tee_fails' => true]);

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('could not be written (reference ')
        ->assertFailed();

    expect(file_exists($this->dir.'/51panel-php-origins'))->toBeFalse();
});

it('rides on the existing PHP switch command, not a new update step', function () {
    // The update script is written by the release being updated FROM, so a step added here would
    // not run on the first update to this release (found live: v8.2.8 -> main stayed on the PPA
    // because v8.2.8's script has no switch step). Whatever reaches runtimes:switch-php-repository
    // gets the automatic-updates file too.
    expect(UpdateScript::STEPS)->toContain('switch_php_repository')
        ->not->toContain('include_php_updates')
        ->and(file_get_contents(base_path('app/Services/Panel/UpdateScript.php')))
        ->toContain('artisan runtimes:switch-php-repository || echo')
        ->and(file_get_contents(base_path('app/Console/Commands/SwitchPhpRepository.php')))
        ->toContain('PhpUpdateOrigins $origins')
        ->toContain('$origins->apply()');
});

it('writes the file even when the move off the PPA fails, and reports both', function () {
    // Independent halves: a server the switch cannot move still gets sury.org's origin, which
    // matches nothing until the move succeeds on a later update.
    phpOriginsStack('lemp', 'nginx');
    phpOriginsBox(['find_fails' => true]);

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('could not look at the server')
        ->expectsOutputToContain('now include PHP from packages.sury.org')
        ->assertFailed();

    expect(file_get_contents($this->dir.'/51panel-php-origins'))->toBe(PHP_ORIGINS_SURY);
});

it('names the file from the panel slug, after Ubuntu\'s 50unattended-upgrades', function () {
    $config = file_get_contents(base_path('config/server.php'));

    expect($config)->toContain("'/etc/apt/apt.conf.d/51'.env('PANEL_SLUG', 'panel').'-php-origins'")
        ->and(installerFn('write_php_update_origins'))->toContain('/51${PANEL_SLUG}-php-origins"');
});

// ─── The installer ───────────────────────────────────────────────────────────

/**
 * write_php_update_origins for real, under bash with the installer's own error handling, against a
 * throwaway apt.conf.d.
 *
 * @return array{out: string, code: int, file: string}
 */
function phpOriginsInstaller(string $dir, string $webServer, int $times = 1, int $dryRun = 0): array
{
    $script = 'set -Eeuo pipefail
        trap \'echo "ERR trap: line $LINENO: $BASH_COMMAND"\' ERR
        '.installerFunctions('write_php_update_origins').'
        ok() { echo "ok: $*"; }; skip() { echo "skip: $*"; }
        DRY_RUN='.$dryRun.'; DIM=""; RESET=""; PANEL_SLUG=panel
        WEB_SERVER='.escapeshellarg($webServer).'; APT_CONF_DIR='.escapeshellarg($dir).'
        '.str_repeat("write_php_update_origins\n", $times);

    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);

    return ['out' => implode("\n", $out), 'code' => $code, 'file' => $dir.'/51panel-php-origins'];
}

it('writes the FPM drop-in at install, byte for byte what the panel writes', function (string $webServer) {
    $r = phpOriginsInstaller($this->dir, $webServer);

    expect($r['code'])->toBe(0, $r['out'])
        ->and($r['out'])->not->toContain('ERR trap')
        ->and($r['out'])->toContain('ok: PHP\'s security releases added to the automatic updates (deb.sury.org)')
        ->and(file_get_contents($r['file']))->toBe(PHP_ORIGINS_SURY)
        ->and(file_get_contents($r['file']))->toBe(app(PhpUpdateOrigins::class)->render('sury'));
})->with(['nginx', 'apache']);

it('writes the OpenLiteSpeed drop-in with the web server blacklisted', function () {
    $r = phpOriginsInstaller($this->dir, 'openlitespeed');

    expect($r['code'])->toBe(0, $r['out'])
        ->and(file_get_contents($r['file']))->toBe(PHP_ORIGINS_LITESPEED)
        ->and(file_get_contents($r['file']))->toBe(app(PhpUpdateOrigins::class)->render('litespeed'));
});

it('leaves the file unchanged on a re-run of the installer', function () {
    $r = phpOriginsInstaller($this->dir, 'nginx', times: 2);

    expect($r['code'])->toBe(0, $r['out'])
        ->and(substr_count($r['out'], 'ok: '))->toBe(1)
        ->and($r['out'])->toContain('skip: PHP in the automatic security updates')
        ->and(file_get_contents($r['file']))->toBe(PHP_ORIGINS_SURY);
});

it('writes nothing on a dry run', function () {
    $r = phpOriginsInstaller($this->dir, 'nginx', dryRun: 1);

    expect($r['code'])->toBe(0, $r['out'])
        ->and($r['out'])->toContain('$ write '.$this->dir.'/51panel-php-origins')
        ->and(file_exists($r['file']))->toBeFalse();
});

it('is written with the other package sources, on every stack, with no apt call of its own', function () {
    $sources = installerFn('add_package_sources');

    // At the function's own level: every stack, not only the PHP-FPM ones.
    expect($sources)->toContain("\n    write_php_update_origins\n")
        ->and(installerFn('write_php_update_origins'))->not->toMatch('/\bapt(-get)?\s/');
});

// ─── Settings → Updates ──────────────────────────────────────────────────────

/** `apt-get -s dist-upgrade`, as apt prints it. */
function phpOriginsSimulated(): string
{
    return implode("\n", [
        'NOTE: This is only a simulation!',
        'Reading package lists...',
        'The following packages will be upgraded:',
        '  libc6 openlitespeed php8.4-cli php8.4-fpm',
        'Inst libc6 [2.39-0ubuntu8.6] (2.39-0ubuntu8.7 Ubuntu:24.04/noble-updates [amd64])',
        'Inst php8.4-cli [8.4.29-1+debsuryorg24.04.1+1] (8.4.30-1+debsuryorg24.04.1+1 deb.sury.org:noble [amd64]) []',
        'Inst php8.4-fpm [8.4.29-1+debsuryorg24.04.1+1] (8.4.30-1+debsuryorg24.04.1+1 deb.sury.org:noble [amd64])',
        'Inst lsphp84 [8.4.28-1+noble] (8.4.29-1+noble LST Debian Repo:noble [amd64])',
        'Inst openlitespeed [1.8.3-1+noble] (1.8.4-1+noble LST Debian Repo:noble [amd64])',
        // A new dependency, not an upgrade: not counted, as apt-check does not count it either.
        'Inst libnew1 (1.0-1+debsuryorg24.04.1+1 deb.sury.org:noble [amd64])',
        'Conf libc6 (2.39-0ubuntu8.7 Ubuntu:24.04/noble-updates [amd64])',
        '',
    ]);
}

/** `apt-cache policy` for the packages asked about, from the repositories they come from. */
function phpOriginsPolicy(array $packages): string
{
    $table = [
        'libc6' => ['2.39-0ubuntu8.6', '2.39-0ubuntu8.7', 'http://archive.ubuntu.com/ubuntu noble-updates/main amd64 Packages'],
        'php8.4-cli' => ['8.4.29-1+debsuryorg24.04.1+1', '8.4.30-1+debsuryorg24.04.1+1', 'https://packages.sury.org/php noble/main amd64 Packages'],
        'php8.4-fpm' => ['8.4.29-1+debsuryorg24.04.1+1', '8.4.30-1+debsuryorg24.04.1+1', 'https://packages.sury.org/php noble/main amd64 Packages'],
        'lsphp84' => ['8.4.28-1+noble', '8.4.29-1+noble', 'http://rpms.litespeedtech.com/debian noble/main amd64 Packages'],
        'openlitespeed' => ['1.8.3-1+noble', '1.8.4-1+noble', 'http://rpms.litespeedtech.com/debian noble/main amd64 Packages'],
    ];

    $out = '';
    foreach ($packages as $package) {
        [$installed, $candidate, $source] = $table[$package];
        $out .= "{$package}:\n  Installed: {$installed}\n  Candidate: {$candidate}\n  Version table:\n"
            ."     {$candidate} 500\n        500 {$source}\n"
            ." *** {$installed} 100\n        100 /var/lib/dpkg/status\n";
    }

    return $out;
}

/** What `apt-config dump` prints for the lists, with Ubuntu's own origins first. */
function phpOriginsAptDump(array $patterns = [], array $blacklist = []): string
{
    $dump = "APT \"\";\nAPT::Periodic::Unattended-Upgrade \"1\";\n"
        ."Unattended-Upgrade::Allowed-Origins \"\";\n"
        ."Unattended-Upgrade::Allowed-Origins:: \"\${distro_id}:\${distro_codename}\";\n"
        ."Unattended-Upgrade::Allowed-Origins:: \"\${distro_id}:\${distro_codename}-security\";\n";

    if ($patterns !== []) {
        $dump .= "Unattended-Upgrade::Origins-Pattern \"\";\n";
        foreach ($patterns as $pattern) {
            $dump .= "Unattended-Upgrade::Origins-Pattern:: \"{$pattern}\";\n";
        }
    }

    $dump .= "Unattended-Upgrade::Package-Blacklist \"\";\n";
    foreach ($blacklist as $entry) {
        $dump .= "Unattended-Upgrade::Package-Blacklist:: \"{$entry}\";\n";
    }

    return $dump;
}

/**
 * The settings read, against a box whose apt answers as given. apt-check says 43 waiting, 1 of
 * them Ubuntu security.
 */
function phpOriginsSettingsBox(string $dump, array $options = []): ArrayObject
{
    $aptCheck = test()->dir.'/apt-check';
    File::put($aptCheck, '');
    config([
        'server.apt_check' => $aptCheck,
        'server.unattended_upgrades_file' => test()->dir.'/99-panel-upgrades',
        'server.unattended_upgrades_log' => test()->dir.'/unattended.log',
        'server.unattended_upgrades_dpkg_log' => test()->dir.'/unattended-dpkg.log',
        'server.apt_update_stamp' => test()->dir.'/stamp',
    ]);

    $box = new ArrayObject(['log' => []]);

    Process::fake(function ($process) use ($box, $dump, $aptCheck, $options) {
        $cmd = $process->command;
        $box['log'] = [...$box['log'], implode(' ', $cmd)];

        return match (true) {
            $cmd === ['apt-config', 'dump'] => Process::result(output: $dump),
            $cmd[0] === $aptCheck => Process::result(errorOutput: '43;1'),
            $cmd[0] === 'apt-get' && in_array('-s', $cmd, true) => $options['simulate'] ?? Process::result(output: phpOriginsSimulated()),
            $cmd[0] === 'apt-cache' && ($cmd[1] ?? '') === 'policy' => $options['policy'] ?? Process::result(output: phpOriginsPolicy(array_slice($cmd, 2))),
            $cmd[0] === 'tail' => Process::result(exitCode: 1),
            default => Process::result(),
        };
    });

    return $box;
}

function phpOriginsUpdates(): array
{
    test()->seed(PermissionSeeder::class);
    $admin = User::factory()->admin()->create();

    return test()->actingAs($admin)->getJson('/api/settings')->assertOk()->json('settings.updates');
}

it('counts the PHP updates the automatic run will install as waiting security updates', function () {
    phpOriginsSettingsBox(phpOriginsAptDump(['origin=deb.sury.org,codename=${distro_codename}']));

    $updates = phpOriginsUpdates();

    // apt-check's 1 (Ubuntu -security) plus php8.4-cli and php8.4-fpm from sury.org. libc6 is
    // a plain Ubuntu update, lsphp/openlitespeed are not from an allowed origin, libnew1 is new.
    expect($updates['php_updates_origin'])->toBe('sury')
        ->and($updates['php_updates_available'])->toBe(2)
        ->and($updates['security_updates_available'])->toBe(3)
        ->and($updates['updates_available'])->toBe(43);
});

it('does not count a package twice when apt-check already calls its upgrade security', function () {
    // Found live: sury.org's libgd3 masks a newer Ubuntu -security libgd3, so apt-check counts it
    // already. libpcre2 is the opposite: its -security version is older than the installed one.
    phpOriginsSettingsBox(phpOriginsAptDump(['origin=deb.sury.org,codename=${distro_codename}']), [
        'simulate' => Process::result(output: "Inst libgd3 [2.3.3-9ubuntu5] (2.3.3-17+debsuryorg24.04.1+php+2 noble [amd64])\n"
            ."Inst libpcre2-8-0 [10.48-1+debsuryorg24.04.1+1] (10.49-1+debsuryorg24.04.1+1 noble [amd64])\n"),
        'policy' => Process::result(output: <<<'POLICY'
        libgd3:
          Installed: 2.3.3-9ubuntu5
          Candidate: 2.3.3-17+debsuryorg24.04.1+php+2
          Version table:
             2.3.3-17+debsuryorg24.04.1+php+2 500
                500 https://packages.sury.org/php noble/main amd64 Packages
             2.3.3-9ubuntu5.1 500
                500 http://archive.ubuntu.com/ubuntu noble-updates/main amd64 Packages
                500 http://security.ubuntu.com/ubuntu noble-security/main amd64 Packages
         *** 2.3.3-9ubuntu5 500
                500 http://archive.ubuntu.com/ubuntu noble/main amd64 Packages
                100 /var/lib/dpkg/status
        libpcre2-8-0:
          Installed: 10.48-1+debsuryorg24.04.1+1
          Candidate: 10.49-1+debsuryorg24.04.1+1
          Version table:
             10.49-1+debsuryorg24.04.1+1 500
                500 https://packages.sury.org/php noble/main amd64 Packages
         *** 10.48-1+debsuryorg24.04.1+1 100
                100 /var/lib/dpkg/status
             10.42-4ubuntu2.2 500
                500 http://security.ubuntu.com/ubuntu noble-security/main amd64 Packages

        POLICY),
    ]);

    $updates = phpOriginsUpdates();

    // apt-check's 1 is libgd3; only libpcre2 is added to it.
    expect($updates['php_updates_available'])->toBe(2)
        ->and($updates['security_updates_available'])->toBe(2);
});

it('counts lsphp on OpenLiteSpeed, but not the blacklisted web server', function () {
    phpOriginsSettingsBox(phpOriginsAptDump(['origin=LiteSpeedTech,archive=${distro_codename}'], ['openlitespeed']));

    $updates = phpOriginsUpdates();

    expect($updates['php_updates_origin'])->toBe('litespeed')
        ->and($updates['php_updates_available'])->toBe(1)
        ->and($updates['security_updates_available'])->toBe(2);
});

it('leaves the count as apt-check says, and asks apt nothing more, when PHP is not included', function () {
    $box = phpOriginsSettingsBox(phpOriginsAptDump());

    $updates = phpOriginsUpdates();

    expect($updates['php_updates_origin'])->toBeNull()
        ->and($updates['php_updates_available'])->toBeNull()
        ->and($updates['security_updates_available'])->toBe(1)
        ->and(collect($box['log'])->filter(fn ($l) => str_starts_with($l, 'apt-get') || str_starts_with($l, 'apt-cache'))->all())->toBe([]);
});

it('says the security count is unknown, not a number without PHP, when apt cannot be asked', function (string $failing) {
    phpOriginsSettingsBox(phpOriginsAptDump(['origin=deb.sury.org,codename=${distro_codename}']), [
        $failing => Process::result(exitCode: 100, errorOutput: 'E: boom'),
    ]);

    $updates = phpOriginsUpdates();

    expect($updates['php_updates_origin'])->toBe('sury')
        ->and($updates['php_updates_available'])->toBeNull()
        ->and($updates['security_updates_available'])->toBeNull()
        ->and($updates['updates_available'])->toBe(43);
})->with(['simulate', 'policy']);

it('takes no lock for the PHP count: a simulation, never a real upgrade', function () {
    $box = phpOriginsSettingsBox(phpOriginsAptDump(['origin=deb.sury.org,codename=${distro_codename}']));

    phpOriginsUpdates();

    expect(collect($box['log'])->filter(fn ($l) => str_starts_with($l, 'apt-get'))->values()->all())
        ->toBe(['apt-get -s -o Debug::NoLocking=true dist-upgrade']);
});

it('says on Settings -> Updates that PHP is included, in every locale', function () {
    $dir = base_path('../frontend/messages');

    if (! is_dir($dir)) {
        test()->markTestSkipped('frontend/messages is not in this checkout');
    }

    foreach (PHP_ORIGINS_LOCALES as $locale) {
        $messages = json_decode((string) file_get_contents("{$dir}/{$locale}.json"), true, flags: JSON_THROW_ON_ERROR);
        $text = $messages['settings']['maintenance']['updates']['phpIncluded'] ?? null;

        expect($text)->toBeString("{$locale}: settings.maintenance.updates.phpIncluded")
            // One sentence per source, chosen by the origin the backend reports.
            ->and($text)->toContain('{origin, select,')
            ->and($text)->toContain('litespeed {')
            ->and($text)->toContain('other {')
            ->and($text)->toContain('packages.sury.org');
    }
});
