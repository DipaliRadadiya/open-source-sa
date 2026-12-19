<?php

/*
 * The install never gives its terminal to apt, dpkg or `sudo -u` as their input.
 *
 * With a terminal on its input, apt switches that terminal to raw mode while dpkg runs (APT's
 * Dpkg::Use-Pty), and so does sudo while its command runs (Ubuntu's sudoers set use_pty). In raw
 * mode a new line does not go back to the left edge, so the progress lines drifted right across
 * the screen during an install over SSH: the packages, the API's PHP dependencies and the
 * interface's packages and build. A killed apt could also leave the terminal raw. With /dev/null as
 * their input, both leave the terminal alone. main runs with /dev/null as its input; the apt
 * helpers give apt /dev/null themselves too.
 */

/**
 * Runs $body after the named install.sh functions inside a pseudo-terminal, with a stub apt-get
 * first on PATH that writes what its input is to $DIR/stdin.
 *
 * @return array{code: int, out: string, stdin: string}
 */
function aptStdinRun(string $body, string ...$functions): array
{
    if (! is_executable('/usr/bin/script')) {
        test()->markTestSkipped('needs util-linux script for a pseudo-terminal');
    }

    $dir = sys_get_temp_dir().'/apt-stdin-'.bin2hex(random_bytes(6));
    mkdir($dir.'/bin', 0700, true);
    file_put_contents($dir.'/bin/apt-get', '#!/bin/bash
        { [ -t 0 ] && echo "tty" || echo "not-tty"; readlink /proc/self/fd/0; } >>"'.$dir.'/stdin"
        exit 0
        ');
    chmod($dir.'/bin/apt-get', 0700);

    $script = 'set -Eeuo pipefail
        export PATH="'.$dir.'/bin:$PATH" LC_ALL=C
        '.installerFunctions(...$functions).'
        say() { printf "%s\n" "$*"; }
        ok() { echo "ok: $*"; }; warn() { echo "warn: $*"; }
        progress_start() { :; }; progress_stop() { :; }
        report_failure() { echo "failure: $*"; }
        BOLD=""; DIM=""; RED=""; GREEN=""; YELLOW=""; RESET=""
        DRY_RUN=0; RUN_DIR="'.$dir.'"; LOG_FILE="'.$dir.'/log"; : >"$LOG_FILE"
        [ -t 0 ] && echo "shell-stdin: tty" || echo "shell-stdin: not-tty"
        '.$body;
    file_put_contents($dir.'/run.sh', $script);

    // script(1) gives the shell a real terminal on its input, as an install over SSH has.
    exec('script -qec '.escapeshellarg('bash '.$dir.'/run.sh').' /dev/null 2>&1 </dev/null', $out, $code);

    $stdin = is_file($dir.'/stdin') ? (string) file_get_contents($dir.'/stdin') : '';
    exec('rm -rf '.escapeshellarg($dir));

    return ['code' => $code, 'out' => str_replace("\r", '', implode("\n", $out)), 'stdin' => trim($stdin)];
}

it('runs apt from the ticker path with /dev/null as its input, not the terminal', function () {
    $run = aptStdinRun('try_apt "Installing packages" apt-get install -y nginx', 'try_apt');

    expect($run['out'])->toContain('shell-stdin: tty')
        ->and($run['out'])->toContain('ok: Installing packages')
        ->and($run['stdin'])->toBe("not-tty\n/dev/null");
});

it('runs apt with /dev/null as its input when there is no run directory for the ticker', function () {
    $run = aptStdinRun('RUN_DIR=""; run_apt "Refreshing package lists" apt-get update -qq', 'run_apt', 'try_apt', 'run');

    expect($run['out'])->toContain('shell-stdin: tty')
        ->and($run['stdin'])->toBe("not-tty\n/dev/null");
});

it('runs the OpenLiteSpeed package installs with /dev/null as their input', function () {
    $run = aptStdinRun('log_size() { echo 0; }; apt_install_retry lsphp84 lsphp84-common', 'apt_install_retry');

    expect($run['out'])->toContain('shell-stdin: tty')
        ->and($run['stdin'])->toBe("not-tty\n/dev/null");
});

it('gives every apt and dpkg call in install.sh /dev/null as its input', function () {
    $command = '(?:[A-Z_][A-Z0-9_]*=\S*\s+)*(?:apt-get|apt|dpkg|dpkg-reconfigure)\s';
    $calls = [];

    foreach (preg_split('/\R/', installerCode()) ?: [] as $line) {
        // A command at the start of a statement (also after if/elif/!) or in a $( … ) substitution.
        if (preg_match('/^\s*(?:(?:if|elif|then|do)\s+)?(?:!\s+)?'.$command.'/', $line)
            || preg_match('/\$\(\s*'.$command.'/', $line)) {
            $calls[] = trim($line);
        }
    }

    expect(count($calls))->toBeGreaterThanOrEqual(5, 'found fewer apt/dpkg calls than install.sh has');

    foreach ($calls as $call) {
        expect(str_contains($call, '</dev/null'))->toBeTrue("apt or dpkg reads the terminal here: {$call}");
    }

    // The helpers that run an apt command given to them as arguments ("$@").
    expect(installerFn('try_apt'))->toContain('3>>"$status" >>"$LOG_FILE" 2>&1 </dev/null')
        ->and(installerFn('run_apt'))->toContain('run "$@" </dev/null');
});

it('runs the whole install with /dev/null as its input, so sudo -u leaves the terminal alone too', function () {
    $lines = preg_split('/\R/', rtrim(installerSource())) ?: [];

    expect(end($lines))->toBe('main "$@" </dev/null');
});
