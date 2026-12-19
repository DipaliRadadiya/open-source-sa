<?php

use App\Services\Panel\ComposerInstall;

/*
 * A fresh install stopped at "curl error 28": composer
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
        ->and($installer)->toMatch('/\n\s*run_retry composer_stall_guard sudo -u "\$APP_USER" -H "\$PANEL_PHP_BIN" -d "default_socket_timeout=\$\{COMPOSER_DOWNLOAD_TIMEOUT\}" "\$\{COMPOSER_BIN:-\/usr\/local\/bin\/composer\}" install /');
});

/*
 * A stalled download: the connection stays open and nothing arrives, so composer waits its whole
 * 30-minute limit. composer_stall_guard stops a session that has read and written nothing for
 * COMPOSER_STALL_SECONDS and lets the retry start again; a slow download that still moves is left
 * alone. Run for real in bash with short limits; the "composer" is a fake script.
 */

/** Run `composer_stall_guard <fake>` alone; returns exit code, output and seconds taken. */
function stallGuard(string $fakeBody, int $limit = 3): array
{
    $dir = sys_get_temp_dir().'/composer-stall-'.uniqid();
    mkdir($dir);
    $fake = $dir.'/fake';
    file_put_contents($fake, "#!/usr/bin/env bash\n".str_replace('{dir}', $dir, $fakeBody));
    chmod($fake, 0755);

    $script = ComposerInstall::GUARD."\nCOMPOSER_STALL_SECONDS={$limit} COMPOSER_STALL_CHECK=1 composer_stall_guard {$fake}; echo \"RC=\$?\"\n";
    $start = microtime(true);
    exec('bash -c '.escapeshellarg($script).' 2>&1', $out);
    $took = microtime(true) - $start;

    // The fake records its pid; still alive after the guard returned = left behind.
    $pid = is_file($dir.'/pid') ? (int) trim((string) file_get_contents($dir.'/pid')) : 0;
    $left = $pid > 0 && is_dir('/proc/'.$pid) ? (string) $pid : '';
    array_map('unlink', glob($dir.'/*'));
    rmdir($dir);

    return ['out' => implode("\n", $out), 'took' => $took, 'left' => $left];
}

it('stops a composer that reads and writes nothing, so it can be tried again', function () {
    $run = stallGuard("echo \$\$ > {dir}/pid\nexec /bin/sleep 60\n");

    expect($run['out'])->toContain('RC=75')
        ->and($run['out'])->toContain('stalled download')
        ->and($run['took'])->toBeLessThan(15)
        // Nothing of the stopped session keeps running.
        ->and($run['left'])->toBe('');
});

it('leaves a slow download that is still moving alone', function () {
    // Writes a little every half second for 6 s, longer than the 3 s limit.
    $run = stallGuard("for i in \$(seq 1 12); do printf x >> {dir}/part; /bin/sleep 0.5; done\nexit 0\n");

    expect($run['out'])->toContain('RC=0')
        ->and($run['out'])->not->toContain('stalled download')
        ->and($run['took'])->toBeGreaterThan(5);
});

it('passes a finished command\'s own exit code through', function () {
    expect(stallGuard("exit 3\n")['out'])->toContain('RC=3')
        ->and(stallGuard("exit 0\n")['out'])->toContain('RC=0');
});

it('tries again after a stalled download in the updater, and carries on when the retry works', function () {
    $dir = sys_get_temp_dir().'/composer-stall-retry-'.uniqid();
    mkdir($dir);
    $fake = $dir.'/php';
    // The first call stalls (no I/O); the second finishes.
    file_put_contents($fake, "#!/usr/bin/env bash\necho x >> {$dir}/calls\n[ \"\$(wc -l < {$dir}/calls)\" -gt 1 ] && exit 0\nexec /bin/sleep 60\n");
    chmod($fake, 0755);

    $block = ComposerInstall::retrying('', $fake, '/var/www/panel/backend');
    $script = "set -e\nrollback() { echo ROLLBACK; exit 1; }\ntrap rollback ERR\nexport COMPOSER_STALL_SECONDS=3 COMPOSER_STALL_CHECK=1\n{$block}\necho AFTER\n";
    $script = str_replace('sleep $((COMPOSER_TRY * 10))', 'sleep 0', $script);
    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);

    $calls = file_exists($dir.'/calls') ? count(file($dir.'/calls')) : 0;
    array_map('unlink', glob($dir.'/*'));
    rmdir($dir);

    expect($code)->toBe(0)
        ->and(implode("\n", $out))->toContain('AFTER')
        ->and(implode("\n", $out))->not->toContain('ROLLBACK')
        ->and($calls)->toBe(2);
});

it('uses the same guard in the installer and the self-updaters', function () {
    $installer = file_get_contents(base_path('../install.sh'));

    expect($installer)->toContain(ComposerInstall::GUARD);
});
