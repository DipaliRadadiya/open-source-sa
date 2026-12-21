<?php

use App\Services\Panel\UpdateScript;
use Illuminate\Support\Facades\Process;
use Symfony\Component\Process\Exception\RuntimeException as SymfonyRuntimeException;

/*
 * The ondrej/php PPA is deprecated (Label "PPA for PHP (deprecated)", Dec 2026) and stopped
 * publishing on 20 Nov 2026, so a server installed with it gets no more PHP security fixes: 8.4.29
 * (17 Dec, 15 advisories) never reached it. install.sh now uses packages.sury.org everywhere; the
 * panel's update moves the servers that already exist. Same maintainer, same packages.
 *
 * Faked at the process boundary: a small model of the box (files, dpkg, what apt offers) answers
 * every command the switch runs, so the order and the rollback are tested, not just the calls.
 */

const SURY_LIST = '/etc/apt/sources.list.d/sury-php.list';
const SURY_KEYRING = '/etc/apt/keyrings/sury-php.gpg';
const PPA_SOURCES = '/etc/apt/sources.list.d/ondrej-ubuntu-php-noble.sources';
const RETIRED = '/var/backups/ondrej-php-ppa';
const SURY_FPR = '15058500A0235D97F5D10063B188E2B695BD4743';

function ppaBuild(string $upstream): string
{
    return $upstream.'+ubuntu24.04.1+deb.sury.org+1';
}

function suryBuild(string $upstream): string
{
    return $upstream.'+debsuryorg24.04.1+1';
}

/** The key gpg describes: one primary key with this fingerprint, plus its subkey. */
function gpgShowKeys(string $fingerprint = SURY_FPR, int $keys = 1): string
{
    $one = "pub:-:3072:1:B188E2B695BD4743:1552904095:1833274004::-:::scESC::::::23::0:\n"
        ."fpr:::::::::{$fingerprint}:\n"
        ."uid:-::::1770196004::0000::DEB.SURY.ORG Automatic Signing Key <deb@sury.org>::::::::::0:\n"
        ."sub:-:3072:1:B214EAC28059B8AC:1552904095:1833274004:::::e::::::23:\n"
        ."fpr:::::::::45BEA3E529112086C622F8A4B214EAC28059B8AC:\n";

    return str_repeat($one, $keys);
}

/**
 * A box, answering the switch's commands.
 *
 * @param  array<string, string>  $files  path => content
 * @param  array<string, string>  $installed  package => version
 * @param  array<string, string>  $sury  what sury.org publishes: package => version
 */
function phpRepoBox(array $files = [], array $installed = [], array $sury = [], array $options = []): ArrayObject
{
    $box = new ArrayObject([
        'files' => $files,
        'installed' => $installed,
        'sury' => $sury,
        'held' => $options['held'] ?? [],
        'gpg' => $options['gpg'] ?? gpgShowKeys(),
        'curl_fails' => $options['curl_fails'] ?? false,
        'mv_fails' => $options['mv_fails'] ?? false,
        'cannot_start' => $options['cannot_start'] ?? [],
        'codename' => $options['codename'] ?? 'noble',
        'log' => [],
        'env' => [],
    ]);

    Process::fake(function ($process) use ($box) {
        $cmd = $process->command;
        $line = implode(' ', $cmd);
        $box['log'] = [...$box['log'], $line];
        $files = $box['files'];
        $suryOn = isset($files[SURY_LIST]);

        // What a panel account meets in a directory it cannot enter: the process never starts.
        if (in_array($cmd[0], $box['cannot_start'], true)) {
            throw new SymfonyRuntimeException('proc_open(): posix_spawn() failed: Permission denied');
        }

        $answer = match (true) {
            $cmd[0] === 'find' => (function () use ($files, $cmd) {
                $hits = array_filter(array_keys($files), fn ($path) => in_array(dirname($path), [$cmd[1], $cmd[2]], true)
                    && fnmatch('ondrej*php*', basename($path)));

                return Process::result(output: implode("\n", $hits)."\n");
            })(),
            $cmd === ['cat', '/etc/os-release'] => Process::result(output: "NAME=\"Ubuntu\"\nVERSION_CODENAME={$box['codename']}\n"),
            // The automatic-updates file the same command writes (PhpUpdateOrigins).
            $cmd[0] === 'cat' => isset($files[$cmd[1]])
                ? Process::result(output: $files[$cmd[1]])
                : Process::result(exitCode: 1, errorOutput: "cat: {$cmd[1]}: No such file or directory"),
            $cmd[0] === 'test' => Process::result(exitCode: isset($files[$cmd[2]]) ? 0 : 1),
            $cmd[0] === 'curl' => Process::result(exitCode: $box['curl_fails'] ? 22 : 0, errorOutput: $box['curl_fails'] ? 'curl: (22) 404' : ''),
            $cmd[0] === 'gpg' => Process::result(output: $box['gpg']),
            $cmd[0] === 'install' && $cmd[1] === '-d' => Process::result(),
            $cmd[0] === 'install' => (function () use ($box, $cmd) {
                $box['files'] = [...$box['files'], end($cmd) => 'key'];

                return Process::result();
            })(),
            $cmd === ['tee', SURY_LIST] => (function () use ($box, $process) {
                $box['files'] = [...$box['files'], SURY_LIST => (string) $process->input];

                return Process::result();
            })(),
            $cmd[0] === 'tee' => (function () use ($box, $cmd, $process) {
                $box['files'] = [...$box['files'], $cmd[1] => (string) $process->input];

                return Process::result();
            })(),
            $cmd[0] === 'rm' => (function () use ($box, $cmd) {
                $files = $box['files'];
                unset($files[end($cmd)]);
                $box['files'] = $files;

                return Process::result();
            })(),
            $cmd[0] === 'mv' => (function () use ($box, $cmd) {
                if ($box['mv_fails']) {
                    return Process::result(exitCode: 1, errorOutput: 'mv: cannot move');
                }
                $files = $box['files'];
                $files[$cmd[4]] = $files[$cmd[3]];
                unset($files[$cmd[3]]);
                $box['files'] = $files;

                return Process::result();
            })(),
            // dpkg's own status: `hi` for a package the operator held, `ii` otherwise.
            $cmd[0] === 'dpkg-query' => Process::result(output: implode('', array_map(
                fn ($package, $version) => (in_array($package, $box['held'], true) ? 'hi' : 'ii')." \t{$package}\t{$version}\n",
                array_keys($box['installed']),
                $box['installed'],
            ))),
            $cmd[0] === 'apt-cache' => (function () use ($box, $cmd, $suryOn) {
                $package = $cmd[2];
                $version = $box['sury'][$package] ?? null;

                if (! $suryOn || $version === null) {
                    return Process::result(output: "{$package}:\n  Installed: (none)\n  Candidate: (none)\n  Version table:\n");
                }

                return Process::result(output: "{$package}:\n  Installed: (none)\n  Candidate: {$version}\n  Version table:\n     {$version} 500\n        500 https://packages.sury.org/php {$box['codename']}/main amd64 Packages\n");
            })(),
            $cmd[0] === 'apt-get' && $cmd[1] === 'update' => Process::result(),
            $cmd[0] === 'apt-get' && $cmd[1] === 'install' => (function () use ($box, $cmd, $process, $suryOn) {
                $box['env'] = $process->environment;
                $installed = $box['installed'];

                foreach ($cmd as $package) {
                    $offered = $box['sury'][$package] ?? null;
                    if ($suryOn && isset($installed[$package]) && $offered !== null && version_compare(
                        preg_replace('/^\d+:|[-+].*$/', '', $offered),
                        preg_replace('/^\d+:|[-+].*$/', '', $installed[$package]),
                        '>=',
                    )) {
                        $installed[$package] = $offered;
                    }
                }
                $box['installed'] = $installed;

                return Process::result();
            })(),
            default => Process::result(exitCode: 127, errorOutput: "unexpected: {$line}"),
        };

        return $answer;
    });

    return $box;
}

/** The commands that ran, in order, matching a prefix. */
function ranLike(ArrayObject $box, string $prefix): array
{
    return array_values(array_filter($box['log'], fn ($line) => str_starts_with($line, $prefix)));
}

function indexOfRun(ArrayObject $box, string $prefix): int
{
    foreach ($box['log'] as $i => $line) {
        if (str_starts_with($line, $prefix)) {
            return $i;
        }
    }

    return -1;
}

it('moves a 24.04 server from the PPA to sury.org and upgrades what the PPA built', function () {
    $box = phpRepoBox(
        files: [
            PPA_SOURCES => "Types: deb\nURIs: https://ppa.launchpadcontent.net/ondrej/php/ubuntu/\n",
            PPA_SOURCES.'.save' => "old\n",
            '/etc/apt/sources.list.d/nodesource.list' => "deb https://deb.nodesource.com/node_22.x nodistro main\n",
        ],
        installed: [
            'nginx' => '1.24.0-2ubuntu7.4',
            'php8.3-fpm' => ppaBuild('8.3.27-1'),
            'php8.4-cli' => ppaBuild('8.4.28-2'),
            'php8.4-fpm' => ppaBuild('8.4.28-2'),
            'php8.4-redis' => ppaBuild('6.3.0-2'),
        ],
        sury: [
            'php8.3-fpm' => suryBuild('8.3.29-1'),
            'php8.4-cli' => suryBuild('8.4.29-1'),
            'php8.4-fpm' => suryBuild('8.4.29-1'),
            'php8.4-redis' => suryBuild('6.3.0-5'),
        ],
    );

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('PHP now comes from packages.sury.org')
        ->expectsOutputToContain('Upgraded 4 PHP package(s)')
        // The same run puts sury.org into the automatic security updates (PhpUpdateOriginsTest).
        ->expectsOutputToContain('now include PHP from packages.sury.org')
        ->assertSuccessful();

    expect($box['files'][(string) config('server.php_update_origins.file')])
        ->toContain('"origin=deb.sury.org,codename=${distro_codename}";');

    expect($box['files'][SURY_LIST])->toBe('deb [signed-by='.SURY_KEYRING."] https://packages.sury.org/php/ noble main\n")
        ->and($box['files'])->toHaveKey(SURY_KEYRING)
        ->and($box['files'])->toHaveKey(RETIRED.'/ondrej-ubuntu-php-noble.sources')
        ->and($box['files'])->not->toHaveKey(PPA_SOURCES)
        // apt ignores `.save`; other sources are not this one.
        ->and($box['files'])->toHaveKey(PPA_SOURCES.'.save')
        ->and($box['files'])->toHaveKey('/etc/apt/sources.list.d/nodesource.list');

    // sury.org answers before the PPA goes; the PPA goes before the packages move.
    expect(indexOfRun($box, 'apt-get update'))->toBeLessThan(indexOfRun($box, 'apt-cache policy'))
        ->and(indexOfRun($box, 'apt-cache policy'))->toBeLessThan(indexOfRun($box, 'mv -f'))
        ->and(indexOfRun($box, 'mv -f'))->toBeLessThan(indexOfRun($box, 'apt-get install'))
        ->and(ranLike($box, 'apt-get update'))->toHaveCount(2);

    // Only what the PPA built, never a downgrade or a new package, keeping the operator's configs,
    // and with needrestart held off: it would restart unrelated services in the middle of an update.
    $install = ranLike($box, 'apt-get install')[0];
    expect($install)->toContain('--only-upgrade -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold php8.3-fpm php8.4-cli php8.4-fpm php8.4-redis')
        ->and($install)->not->toContain('nginx')
        ->and($box['env'])->toMatchArray(['NEEDRESTART_SUSPEND' => '1', 'DEBIAN_FRONTEND' => 'noninteractive'])
        ->and($box['installed']['php8.4-fpm'])->toBe(suryBuild('8.4.29-1'));
});

it('also moves the PPA key a 22.04 install put in trusted.gpg.d, which apt trusts for every repository', function () {
    $box = phpRepoBox(
        files: [
            '/etc/apt/sources.list.d/ondrej-ubuntu-php-jammy.list' => "deb https://ppa.launchpadcontent.net/ondrej/php/ubuntu/ jammy main\n",
            '/etc/apt/trusted.gpg.d/ondrej-ubuntu-php.gpg' => 'key',
            '/etc/apt/trusted.gpg.d/ubuntu-keyring-2018-archive.gpg' => 'ubuntu',
        ],
        installed: ['php8.4-fpm' => '8.4.28-2+ubuntu22.04.1+deb.sury.org+1'],
        sury: ['php8.4-fpm' => '8.4.29-1+debsuryorg22.04.1+1'],
        options: ['codename' => 'jammy'],
    );

    $this->artisan('runtimes:switch-php-repository')->assertSuccessful();

    expect($box['files'][SURY_LIST])->toContain(' jammy main')
        ->and($box['files'])->toHaveKey(RETIRED.'/ondrej-ubuntu-php-jammy.list')
        ->and($box['files'])->toHaveKey(RETIRED.'/ondrej-ubuntu-php.gpg')
        ->and($box['files'])->not->toHaveKey('/etc/apt/trusted.gpg.d/ondrej-ubuntu-php.gpg')
        ->and($box['files'])->toHaveKey('/etc/apt/trusted.gpg.d/ubuntu-keyring-2018-archive.gpg');
});

it('refuses a signing key that is not the pinned one, and changes nothing', function (string $gpg) {
    $box = phpRepoBox(
        files: [PPA_SOURCES => "Types: deb\n"],
        installed: ['php8.4-fpm' => ppaBuild('8.4.28-2')],
        sury: ['php8.4-fpm' => suryBuild('8.4.29-1')],
        options: ['gpg' => $gpg],
    );

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('not the pinned one')
        ->assertFailed();

    expect($box['files'])->toHaveKey(PPA_SOURCES)
        ->and($box['files'])->not->toHaveKey(SURY_LIST)
        ->and($box['files'])->not->toHaveKey(SURY_KEYRING)
        ->and(ranLike($box, 'apt-get'))->toBe([])
        ->and(ranLike($box, 'mv'))->toBe([]);
})->with([
    'another key' => [gpgShowKeys('0000000000000000000000000000000000000000')],
    'the pinned key plus another' => [gpgShowKeys().gpgShowKeys('0000000000000000000000000000000000000000')],
    'nothing gpg can read' => [''],
]);

it('changes nothing when the key cannot be downloaded', function () {
    $box = phpRepoBox(files: [PPA_SOURCES => "Types: deb\n"], options: ['curl_fails' => true]);

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('could not be downloaded')
        ->assertFailed();

    expect($box['files'])->toHaveKey(PPA_SOURCES)->and($box['files'])->not->toHaveKey(SURY_LIST);
});

it('puts everything back when sury.org does not answer for the PHP on the box', function () {
    $box = phpRepoBox(
        files: [PPA_SOURCES => "Types: deb\n"],
        installed: ['php8.4-cli' => ppaBuild('8.4.28-2'), 'php8.4-fpm' => ppaBuild('8.4.28-2')],
        sury: [],
    );

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('apt does not offer the installed PHP from packages.sury.org')
        ->assertFailed();

    // As it was: the PPA in place, sury.org's list and key gone again, the index refreshed without them.
    expect($box['files'])->toHaveKey(PPA_SOURCES)
        ->and($box['files'])->not->toHaveKey(SURY_LIST)
        ->and($box['files'])->not->toHaveKey(SURY_KEYRING)
        ->and(ranLike($box, 'apt-get update'))->toHaveCount(2)
        ->and(ranLike($box, 'apt-get install'))->toBe([])
        ->and(ranLike($box, 'mv'))->toBe([]);
});

it('keeps a PHP version sury.org does not publish as installed, and still switches', function () {
    $box = phpRepoBox(
        files: [PPA_SOURCES => "Types: deb\n"],
        installed: ['php5.6-fpm' => ppaBuild('5.6.40-80'), 'php8.4-fpm' => ppaBuild('8.4.28-2')],
        sury: ['php8.4-fpm' => suryBuild('8.4.29-1')],
    );

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('does not publish php5.6-fpm for this release')
        ->assertSuccessful();

    expect($box['files'])->not->toHaveKey(PPA_SOURCES)
        ->and($box['installed']['php5.6-fpm'])->toBe(ppaBuild('5.6.40-80'))
        ->and($box['installed']['php8.4-fpm'])->toBe(suryBuild('8.4.29-1'));
});

it('leaves held packages alone', function () {
    $box = phpRepoBox(
        files: [PPA_SOURCES => "Types: deb\n"],
        installed: ['php8.4-cli' => ppaBuild('8.4.28-2'), 'php8.4-fpm' => ppaBuild('8.4.28-2')],
        sury: ['php8.4-cli' => suryBuild('8.4.29-1'), 'php8.4-fpm' => suryBuild('8.4.29-1')],
        options: ['held' => ['php8.4-fpm']],
    );

    $this->artisan('runtimes:switch-php-repository')->assertSuccessful();

    expect(ranLike($box, 'apt-get install')[0])->toEndWith('php8.4-cli -o DPkg::Lock::Timeout=0')
        ->and($box['installed']['php8.4-fpm'])->toBe(ppaBuild('8.4.28-2'));
});

it('leaves sury.org in place when the PPA cannot all be moved, for the next update to finish', function () {
    $box = phpRepoBox(
        files: [PPA_SOURCES => "Types: deb\n"],
        installed: ['php8.4-fpm' => ppaBuild('8.4.28-2')],
        sury: ['php8.4-fpm' => suryBuild('8.4.29-1')],
        options: ['mv_fails' => true],
    );

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('The next panel update finishes the move')
        ->assertFailed();

    expect($box['files'])->toHaveKey(SURY_LIST)->and($box['files'])->toHaveKey(PPA_SOURCES);
});

it('finishes an upgrade an earlier run could not, once the PPA is gone', function () {
    $box = phpRepoBox(
        files: [SURY_LIST => "deb ...\n", SURY_KEYRING => 'key'],
        installed: ['php8.4-fpm' => ppaBuild('8.4.28-2')],
        sury: ['php8.4-fpm' => suryBuild('8.4.29-1')],
    );

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('Upgraded 1 PHP package(s)')
        ->assertSuccessful();

    expect(ranLike($box, 'curl'))->toBe([])->and(ranLike($box, 'mv'))->toBe([]);
});

it('does nothing on a server already on sury.org, or one that never had the PPA', function (array $files) {
    $box = phpRepoBox(
        files: $files,
        installed: ['php8.4-fpm' => suryBuild('8.4.29-1')],
        sury: ['php8.4-fpm' => suryBuild('8.4.29-1')],
    );

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('Nothing to do')
        ->assertSuccessful();

    expect(ranLike($box, 'apt-get'))->toBe([])
        ->and(ranLike($box, 'curl'))->toBe([])
        ->and(ranLike($box, 'mv'))->toBe([]);
})->with([
    'a fresh install' => [[SURY_LIST => "deb ...\n", SURY_KEYRING => 'key']],
    'OpenLiteSpeed: PHP from LiteSpeed' => [['/etc/apt/sources.list.d/litespeed.list' => "deb ...\n"]],
]);

it('reports a server it could not look at, instead of calling it done', function () {
    // Found live: run by hand from a directory the panel account cannot enter, every command
    // failed to start, find printed nothing, and the switch called a server with the PPA done.
    $box = phpRepoBox(
        files: [PPA_SOURCES => "Types: deb\n"],
        installed: ['php8.4-fpm' => ppaBuild('8.4.28-2')],
        sury: ['php8.4-fpm' => suryBuild('8.4.29-1')],
        options: ['cannot_start' => ['find', 'test']],
    );

    $this->artisan('runtimes:switch-php-repository')
        ->expectsOutputToContain('could not look at the server')
        ->doesntExpectOutputToContain('Nothing to do')
        ->assertFailed();

    expect($box['files'])->toHaveKey(PPA_SOURCES)
        ->and(ranLike($box, 'apt-get'))->toBe([])
        ->and(ranLike($box, 'curl'))->toBe([]);
});

it('runs on every panel update, after migrate, and never fails the update', function () {
    $steps = array_flip(UpdateScript::STEPS);

    expect($steps)->toHaveKey('switch_php_repository')
        ->and($steps['switch_php_repository'])->toBeGreaterThan($steps['migrate'])
        ->and($steps['switch_php_repository'])->toBeLessThan($steps['restart_services'])
        ->and(file_get_contents(base_path('app/Services/Panel/UpdateScript.php')))
        ->toContain('note switch_php_repository')
        ->toContain('artisan runtimes:switch-php-repository || echo');

    foreach (['en', 'de', 'es', 'fr', 'hi', 'ja', 'pt', 'ru'] as $locale) {
        expect(trans('panel_update.steps.switch_php_repository', [], $locale))->not->toBe('panel_update.steps.switch_php_repository')
            ->and(trans('panel_update.reasons.switch_php_repository', [], $locale))->not->toBe('panel_update.reasons.switch_php_repository');
    }
});

it('pins the same key and paths as install.sh', function () {
    $source = installerSource();

    expect($source)->toContain('SURY_KEY_FPR="'.config('server.runtimes.php.repository.key_fingerprint').'"')
        ->and(installerFn('add_php_repository'))->toContain('/sury-php.gpg"')
        ->and(installerFn('add_php_repository'))->toContain('/sury-php.list"')
        ->and(installerFn('retire_ondrej_ppa'))->toContain(config('server.runtimes.php.repository.retired_dir'));
});
