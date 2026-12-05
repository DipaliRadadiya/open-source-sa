<?php

use App\Services\Panel\ComposerInstall;

/*
 * 2026-12-05: a fresh install stopped at "curl error 28" on 2 of 2 servers (QA 3 of 3): composer
 * gives a download 300 s, and google/apiclient-services (~50 MB) needs ~10 minutes when GitHub
 * serves 77-100 KB/s. The installer and both self-updaters now give it 30 minutes and three tries.
 *
 * The updater half is run for real in bash, under the same `set -e` + `trap rollback ERR` the update
 * scripts use, with a fake "PHP" that fails a set number of times.
 */

/**
 * Run the updater's composer block; `$failures` tries fail before one succeeds.
 *
 * @return array{code: int, out: string, calls: list<string>}
 */
function composerBlock(int $failures, bool $once = false): array
{
    $dir = sys_get_temp_dir().'/composer-retry-'.uniqid();
    mkdir($dir);
    $fake = $dir.'/php';
    file_put_contents($fake, "#!/usr/bin/env bash\necho \"\$*\" >> {$dir}/calls\nn=\$(wc -l < {$dir}/calls)\n[ \"\$n\" -gt {$failures} ] || { echo 'curl error 28' >&2; exit 1; }\n");
    chmod($fake, 0755);

    $block = $once
        ? ComposerInstall::once('', $fake, '/var/www/panel/backend').' || true'
        : ComposerInstall::retrying('', $fake, '/var/www/panel/backend');

    // `sleep` is stubbed: the waits are not what is under test.
    $script = "set -e\nrollback() { echo ROLLBACK; exit 1; }\ntrap rollback ERR\nsleep() { :; }\n{$block}\necho AFTER\n";
    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);

    $calls = file_exists($dir.'/calls') ? file($dir.'/calls', FILE_IGNORE_NEW_LINES) : [];
    array_map('unlink', glob($dir.'/*'));
    rmdir($dir);

    return ['code' => $code, 'out' => implode("\n", $out), 'calls' => $calls];
}

it('carries on after a download that failed twice and then worked', function () {
    $run = composerBlock(failures: 2);

    expect($run['code'])->toBe(0)
        ->and($run['out'])->toContain('AFTER')
        ->and($run['out'])->not->toContain('ROLLBACK')
        ->and($run['calls'])->toHaveCount(3)
        ->and($run['out'])->toContain('composer install failed (try 1 of 3)');
});

it('rolls the update back when all three tries fail', function () {
    // The last try must count as a failure for `set -e` and the ERR trap: as a condition, a broken
    // update would carry on with half a vendor/.
    $run = composerBlock(failures: 3);

    expect($run['out'])->toContain('ROLLBACK')
        ->and($run['out'])->not->toContain('AFTER')
        ->and($run['code'])->not->toBe(0)
        ->and($run['calls'])->toHaveCount(3);
});

it('runs once when the first try works', function () {
    $run = composerBlock(failures: 0);

    expect($run['calls'])->toHaveCount(1)
        ->and($run['out'])->toContain('AFTER');
});

it('gives each download 30 minutes, not composer\'s 5', function () {
    $run = composerBlock(failures: 0);

    expect($run['calls'][0])->toStartWith('-d default_socket_timeout=1800 ')
        ->and($run['calls'][0])->toContain(' install --no-dev --no-interaction --prefer-dist --optimize-autoloader -d /var/www/panel/backend');
});

it('keeps the rollback\'s own reinstall best-effort', function () {
    $run = composerBlock(failures: 5, once: true);

    expect($run['out'])->toContain('AFTER')
        ->and($run['out'])->not->toContain('ROLLBACK')
        ->and($run['calls'])->toHaveCount(1)
        ->and($run['calls'][0])->toStartWith('-d default_socket_timeout=1800 ');
});

it('gives the installer the same limit and retries', function () {
    $installer = file_get_contents(base_path('../install.sh'));

    expect($installer)->toContain('COMPOSER_DOWNLOAD_TIMEOUT="${COMPOSER_DOWNLOAD_TIMEOUT:-'.ComposerInstall::DOWNLOAD_TIMEOUT.'}"')
        ->and($installer)->toMatch('/\n\s*run_retry sudo -u "\$APP_USER" -H "\$PANEL_PHP_BIN" -d "default_socket_timeout=\$\{COMPOSER_DOWNLOAD_TIMEOUT\}" "\$\{COMPOSER_BIN:-\/usr\/local\/bin\/composer\}" install /');
});
