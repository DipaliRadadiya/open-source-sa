<?php

/*
 * A download the install depends on is tried up to three times before the install stops.
 *
 * Seen on fresh servers two days running: an Apache install stopped at "Installing Node" because
 * nodejs.org did not answer for a moment (`fnm install`: can't get remote versions file), and an
 * nginx install the day before on GitHub answering 618 for the fnm zip. Both worked on a re-run.
 */

/** @return array{code: int, out: string, calls: int} */
function retryRun(string $body): array
{
    $dir = sys_get_temp_dir().'/sv-oss-retry-'.getmypid().'-'.bin2hex(random_bytes(3));
    @mkdir($dir, 0700, true);

    $script = 'set -Eeuo pipefail
        '.installerFunctions('run', 'run_retry').'
        say() { printf "%s\n" "$*"; }; ok() { echo "ok: $*"; }; warn() { echo "warn: $*"; }
        progress_stop() { :; }
        report_failure() { echo "FAILED: $*"; }
        sleep() { echo "slept $1"; }
        DRY_RUN=0; RETRY_DELAY=10; LOG_FILE='.escapeshellarg($dir.'/install.log').'
        CALLS='.escapeshellarg($dir.'/calls').'; : >"$CALLS"
        '.$body;

    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
    $calls = count(file($dir.'/calls') ?: []);
    exec('rm -rf '.escapeshellarg($dir));

    return ['code' => $code, 'out' => implode("\n", $out), 'calls' => $calls];
}

/** A command that fails $failures times, then works. */
function flaky(int $failures): string
{
    return 'flaky() { echo x >>"$CALLS"; (( $(wc -l <"$CALLS") > '.$failures.' )) || { echo "error: cannot reach nodejs.org" >&2; return 1; }; echo fetched; }';
}

it('tries a failed download again and carries on when it then works', function () {
    $run = retryRun(flaky(1).'
        run_retry flaky
        echo CONTINUED');

    expect($run['code'])->toBe(0, $run['out'])
        ->and($run['calls'])->toBe(2)
        ->and($run['out'])->toContain('warn: a download failed (try 1 of 3), trying again in 10s: flaky')
        ->and($run['out'])->toContain('slept 10')
        ->and($run['out'])->toContain('CONTINUED');
});

it('waits longer before the third try', function () {
    $run = retryRun(flaky(2).'
        run_retry flaky
        echo CONTINUED');

    expect($run['code'])->toBe(0, $run['out'])
        ->and($run['calls'])->toBe(3)
        ->and($run['out'])->toContain('slept 10')
        ->and($run['out'])->toContain('slept 20');
});

it('stops the install like run after the third failure, naming the command', function () {
    $run = retryRun(flaky(99).'
        run_retry flaky
        echo CONTINUED');

    expect($run['code'])->toBe(1, $run['out'])
        ->and($run['calls'])->toBe(3)
        ->and($run['out'])->toContain('FAILED: This command failed. Its output is in the log. $ flaky')
        ->and($run['out'])->not->toContain('CONTINUED');
});

it('does not wait or retry a download that works the first time', function () {
    $run = retryRun(flaky(0).'
        run_retry flaky');

    expect($run['code'])->toBe(0, $run['out'])
        ->and($run['calls'])->toBe(1)
        ->and($run['out'])->not->toContain('slept');
});

it('retries the downloads the install depends on: fnm, Node and Composer\'s installer', function () {
    expect(installerFn('install_node_body'))->toContain('run_retry "$FNM_BIN" install "$NODE_VERSION"')
        ->and(installerFn('install_fnm_binary'))->toContain('run_retry curl -fsSL -o "$zip"')
        ->and(installerFn('install_composer_binary'))->toContain('run_retry curl -fsSL -o "$setup"')
        ->and(installerFn('install_composer_binary'))->toContain('run_retry curl -fsSL -o "$sig"');
});
