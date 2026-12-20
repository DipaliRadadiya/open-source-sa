<?php

/*
 * The installer must decide PHP is available by asking apt, not by looking for a filename.
 *
 * A repository file matching `ondrej*php*` does not mean apt has the index, and the installer
 * must tell these apart:
 *   - a previous run interrupted after `add-apt-repository` wrote the file
 *   - a refresh that failed to download — `apt-get update` exits **0** on an unreachable
 *     repository, printing only `W: Failed to fetch`
 *
 * A source scan rather than a live install, because a real reproduction needs a fresh Ubuntu box
 * in a broken apt state. These assertions pin the shape of the fix; they do not prove an install
 * succeeds.
 */
it('decides PHP availability by asking apt, not by matching a filename', function () {
    $source = installerSource();

    // The repository is added only when apt cannot already resolve the package.
    expect($source)->toContain('ensure_php_available')
        ->and($source)->toContain('php_candidate');

    // The old entry point is gone rather than left beside the new one.
    expect($source)->not->toContain('assert_php_available');
});

it('refreshes the PHP repository even when its sources file already exists', function () {
    // `add-apt-repository` writes the file before the download succeeds, so "the file exists"
    // never meant "apt has the index". Skipping the refresh on that basis leaves a configured
    // repository with no packages behind it.
    //
    // The refresh belongs to install_packages, not add_php_repository: the guard is that the one
    // refresh comes after the sources, is not inside any condition, and PHP is asked of apt only
    // after it.
    $add = installerFn('add_php_repository');

    expect(preg_match('/apt-get[^\n]*update/', $add))->toBe(0)
        ->and(preg_match('/apt-get[^\n]*update/', installerFn('retire_ondrej_ppa')))->toBe(0);

    $packages = installerFn('install_packages');
    $sources = strpos($packages, "\n    add_package_sources\n");
    // Four spaces: at the function's own level, not inside an if.
    $refresh = strpos($packages, "\n    run_apt \"Refreshing package lists\" apt-get update -qq\n");
    $asked = strpos($packages, 'ensure_php_available');

    expect($sources)->not->toBeFalse()
        ->and($refresh)->not->toBeFalse()
        ->and($sources)->toBeLessThan($refresh)
        ->and($refresh)->toBeLessThan($asked);

    expect(installerFn('add_package_sources'))->toContain('add_php_repository');
});

it('does not tell the user the repository lacks the package', function () {
    // It has it. Saying otherwise hides the real causes — a failed download, a stale source for
    // another release.
    $source = installerSource();

    // Scoped to the `die` text, not the whole file: a comment above the function may quote the
    // old wording, and a whole-file scan cannot tell an explanation from a claim.
    $message = substr(
        $source,
        strpos($source, 'die "apt cannot install PHP'),
        strpos($source, 'Nothing further has been installed."') - strpos($source, 'die "apt cannot install PHP'),
    );

    expect($message)->not->toContain('carries no php')
        ->and($message)->toContain('the repository index failed to download')
        // Names the stale-source case too, which waiting for ondrej would not fix.
        ->and($message)->toContain('different Ubuntu release');
});

/*
 * The ondrej/php PPA is deprecated: its Label reads "PPA for PHP (deprecated)" (Dec 2026), it
 * stopped publishing on 20 Nov 2026 -- PHP 8.4.29's security fixes never reached it -- and it never
 * published for 26.04. The same maintainer's packages.sury.org carries the same packages, so the
 * installer uses it on every release and moves a PPA an earlier install left out of apt's way.
 */
it('takes PHP from packages.sury.org on every release, never from the deprecated PPA', function () {
    $add = installerFn('add_php_repository');

    expect($add)->toContain('https://packages.sury.org/php/')
        ->and($add)->toContain('"$SURY_KEY_FPR"')
        ->and($add)->toContain('signed-by=')
        ->and($add)->toContain('retire_ondrej_ppa')
        // One path for every release: no branch on the version, nothing added from Launchpad.
        ->and($add)->not->toContain('OS_VERSION_ID')
        ->and($add)->not->toContain('add-apt-repository');

    // Nowhere in what the installer runs, comments aside.
    expect(installerCode())->not->toContain('ppa:ondrej/php')
        ->and(installerCode())->not->toContain('add-apt-repository -y -n ppa:');
});

/**
 * add_php_repository for real, under bash with the installer's own error handling, against
 * throwaway apt directories. fetch_apt_key is stubbed: it has its own tests and needs the network.
 *
 * @param  array<string, string>  $files  path relative to the sandbox => content
 * @return array{out: string, code: int, dir: string}
 */
function runAddPhpRepository(array $files, int $times = 1, string $codename = 'noble'): array
{
    $dir = sys_get_temp_dir().'/sv-oss-php-repo-'.getmypid().'-'.bin2hex(random_bytes(4));

    foreach (['sources', 'trusted', 'keyrings'] as $sub) {
        mkdir($dir.'/'.$sub, 0755, true);
    }
    foreach ($files as $path => $content) {
        file_put_contents($dir.'/'.$path, $content);
    }

    $script = 'set -Eeuo pipefail
        trap \'echo "ERR trap: line $LINENO: $BASH_COMMAND"\' ERR
        '.installerFunctions('add_php_repository', 'retire_ondrej_ppa').'
        ok() { echo "ok: $*"; }; skip() { echo "skip: $*"; }; run() { "$@"; }
        fetch_apt_key() { echo "fetch_apt_key: $2 $3"; printf "key" >"$4"; }
        DRY_RUN=0; DIM=""; RESET=""; OS_CODENAME='.escapeshellarg($codename).'; SURY_KEY_FPR=15058500A0235D97F5D10063B188E2B695BD4743
        APT_SOURCES_DIR='.escapeshellarg($dir.'/sources').'; APT_TRUSTED_DIR='.escapeshellarg($dir.'/trusted').'
        APT_KEYRINGS_DIR='.escapeshellarg($dir.'/keyrings').'; PHP_PPA_RETIRED_DIR='.escapeshellarg($dir.'/retired').'
        '.str_repeat("add_php_repository\n", $times);

    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);

    return ['out' => implode("\n", $out), 'code' => $code, 'dir' => $dir];
}

afterEach(function () {
    foreach (glob(sys_get_temp_dir().'/sv-oss-php-repo-'.getmypid().'-*') ?: [] as $dir) {
        exec('rm -rf '.escapeshellarg($dir));
    }
});

it('moves a PPA left by an earlier install out of apt\'s way, and adds sury.org', function () {
    $r = runAddPhpRepository([
        // 24.04: add-apt-repository's deb822 file, key inline.
        'sources/ondrej-ubuntu-php-noble.sources' => "Types: deb\nURIs: https://ppa.launchpadcontent.net/ondrej/php/ubuntu/\n",
        // apt ignores `.save`; it stays.
        'sources/ondrej-ubuntu-php-noble.sources.save' => "old\n",
        // Other sources, including another of Ondřej's PPAs, are not this one.
        'sources/nodesource.list' => "deb https://deb.nodesource.com/node_22.x nodistro main\n",
        'sources/ondrej-ubuntu-apache2-noble.sources' => "Types: deb\n",
    ]);

    expect($r['code'])->toBe(0, $r['out'])
        ->and($r['out'])->not->toContain('ERR trap')
        ->and($r['out'])->toContain('the deprecated ondrej/php PPA retired')
        ->and($r['out'])->toContain('fetch_apt_key: https://packages.sury.org/php/apt.gpg 15058500A0235D97F5D10063B188E2B695BD4743');

    expect(file_get_contents($r['dir'].'/sources/sury-php.list'))
        ->toBe('deb [signed-by='.$r['dir'].'/keyrings/sury-php.gpg] https://packages.sury.org/php/ noble main'."\n")
        ->and(file_exists($r['dir'].'/sources/ondrej-ubuntu-php-noble.sources'))->toBeFalse()
        ->and(file_get_contents($r['dir'].'/retired/ondrej-ubuntu-php-noble.sources'))->toContain('launchpadcontent')
        ->and(file_exists($r['dir'].'/sources/ondrej-ubuntu-php-noble.sources.save'))->toBeTrue()
        ->and(file_exists($r['dir'].'/sources/nodesource.list'))->toBeTrue()
        ->and(file_exists($r['dir'].'/sources/ondrej-ubuntu-apache2-noble.sources'))->toBeTrue();
});

it('also moves the key a 22.04 install put in trusted.gpg.d, which apt trusts for every repository', function () {
    $r = runAddPhpRepository([
        'sources/ondrej-ubuntu-php-jammy.list' => "deb https://ppa.launchpadcontent.net/ondrej/php/ubuntu/ jammy main\n",
        'trusted/ondrej-ubuntu-php.gpg' => 'key',
        'trusted/ubuntu-keyring-2018-archive.gpg' => 'ubuntu',
    ], codename: 'jammy');

    expect($r['code'])->toBe(0, $r['out'])
        ->and(file_exists($r['dir'].'/retired/ondrej-ubuntu-php-jammy.list'))->toBeTrue()
        ->and(file_exists($r['dir'].'/retired/ondrej-ubuntu-php.gpg'))->toBeTrue()
        ->and(file_exists($r['dir'].'/trusted/ondrej-ubuntu-php.gpg'))->toBeFalse()
        ->and(file_exists($r['dir'].'/trusted/ubuntu-keyring-2018-archive.gpg'))->toBeTrue()
        ->and(file_get_contents($r['dir'].'/sources/sury-php.list'))->toContain(' jammy main');
});

it('converges on a re-run and on a server that never had the PPA', function () {
    $again = runAddPhpRepository(['sources/ondrej-ubuntu-php-noble.sources' => "Types: deb\n"], times: 2);

    expect($again['code'])->toBe(0, $again['out'])
        ->and($again['out'])->not->toContain('ERR trap')
        ->and(substr_count($again['out'], 'fetch_apt_key:'))->toBe(1)
        ->and(substr_count($again['out'], 'PPA retired'))->toBe(1)
        ->and($again['out'])->toContain('skip: sury.org PHP repository');

    $fresh = runAddPhpRepository([]);

    expect($fresh['code'])->toBe(0, $fresh['out'])
        ->and($fresh['out'])->not->toContain('ERR trap')
        ->and($fresh['out'])->not->toContain('retired')
        ->and(is_dir($fresh['dir'].'/retired'))->toBeFalse()
        ->and(file_exists($fresh['dir'].'/sources/sury-php.list'))->toBeTrue();
});
