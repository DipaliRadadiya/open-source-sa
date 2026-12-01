<?php

/*
 * When apt fails, the installer says which package and why, and tries a failed download once more.
 *
 * Seen on OpenLiteSpeed: LiteSpeed's mirror sent a corrupt lsphp file, and the installer said "one of
 * the optional packages (local mail, or a PHP extension) could not be installed" — the panel's own PHP
 * is in that same list, so the message blamed the wrong thing, and nothing was tried again.
 */

/** @return array{code: int, out: string} */
function aptFailureRun(string $body): array
{
    $script = 'set -Eeuo pipefail
        '.installerFunctions('try_apt', 'try_apt_retry', 'apt_install_retry', 'log_size', 'apt_failure_reason', 'apt_download_failed', 'install_ols_packages').'
        say() { printf "%s\n" "$*"; }
        ok() { echo "ok: $*"; }; skip() { echo "skip: $*"; }; warn() { echo "warn: $*"; }
        die() { echo "DIE: $*"; exit 1; }
        progress_start() { :; }; progress_stop() { :; }
        BOLD=""; DIM=""; RED=""; GREEN=""; YELLOW=""; RESET=""
        RUN_DIR=$(mktemp -d); trap "rm -rf $RUN_DIR" EXIT
        LOG_FILE="$RUN_DIR/install.log"; : >"$LOG_FILE"
        APT_FAILURE=""; PHP_VERSION=8.3; OLS_PACKAGES_DONE=0
        CALLS="$RUN_DIR/calls"; : >"$CALLS"
        '.$body;

    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);

    return ['code' => $code, 'out' => implode("\n", $out)];
}

/** An apt-get that prints $first and fails on its first call, then behaves as $then. */
function flakyApt(string $first, string $then = 'return 0'): string
{
    return 'apt-get() { echo "call" >>"$CALLS"; local n; n=$(wc -l <"$CALLS")
        if (( n == 1 )); then printf "%s\n" '.escapeshellarg($first).'; return 100; fi
        '.$then.'; }';
}

const APT_CORRUPT_FETCH = 'E: Failed to fetch http://rpms.litespeedtech.com/debian/pool/main/lsphp83/lsphp83_8.3.30-1+noble_amd64.deb  Hash Sum mismatch';

describe('naming what failed', function () {
    it('names each package apt gave up on, with the reason', function () {
        $run = aptFailureRun('cat >>"$LOG_FILE" <<"LOG"
before this call
LOG
            from=$(log_size)
            cat >>"$LOG_FILE" <<"LOG"
'.APT_CORRUPT_FETCH.'
   Hashes of expected file:
E: Failed to fetch http://archive.ubuntu.com/ubuntu/pool/main/p/postfix/postfix_3.8.6-1_amd64.deb  Could not connect to archive.ubuntu.com:80
E: Unable to locate package lsphp83-imap
E: Package \'lsphp83-imagick\' has no installation candidate
dpkg: error processing package lsphp83-common (--configure):
E: Failed to fetch http://rpms.litespeedtech.com/debian/pool/main/lsphp83/lsphp83_8.3.30-1+noble_amd64.deb  Hash Sum mismatch
LOG
            echo "REASON=$(apt_failure_reason "$from")"');

        expect($run['out'])->toContain('REASON=lsphp83 (corrupt download), postfix (download failed), lsphp83-imap (not found), lsphp83-imagick (no installable version), lsphp83-common (failed to install)');
    });

    it('reads only what this call wrote, not an earlier failure in the log', function () {
        $run = aptFailureRun('echo "E: Unable to locate package old-thing" >>"$LOG_FILE"
            from=$(log_size)
            echo "E: Unable to locate package new-thing" >>"$LOG_FILE"
            echo "REASON=$(apt_failure_reason "$from")"');

        expect($run['out'])->toContain('REASON=new-thing (not found)')->not->toContain('old-thing');
    });

    it('says nothing rather than guess when apt named no package', function () {
        $run = aptFailureRun('echo "E: Sub-process /usr/bin/dpkg returned an error code (1)" >>"$LOG_FILE"
            echo "REASON=[$(apt_failure_reason 0)]"');

        expect($run['out'])->toContain('REASON=[]');
    });
});

describe('trying a failed download once more', function () {
    it('retries a corrupt download once, and carries on when it then works', function () {
        $run = aptFailureRun(flakyApt(APT_CORRUPT_FETCH).'
            try_apt_retry "Installing packages" apt-get install -y lsphp83 && echo "INSTALLED"
            echo "CALLS=$(wc -l <"$CALLS")"');

        expect($run['code'])->toBe(0, $run['out'])
            ->and($run['out'])->toContain('warn: a download failed (lsphp83 (corrupt download)) — trying once more')
            ->and($run['out'])->toContain('INSTALLED')
            ->and($run['out'])->toContain('CALLS=2');
    });

    it('tries only once more, then reports the package', function () {
        $run = aptFailureRun(flakyApt(APT_CORRUPT_FETCH, 'echo '.escapeshellarg(APT_CORRUPT_FETCH).'; return 100').'
            try_apt_retry "Installing packages" apt-get install -y lsphp83 || echo "FAILED: $APT_FAILURE"
            echo "CALLS=$(wc -l <"$CALLS")"');

        expect($run['out'])->toContain('FAILED: lsphp83 (corrupt download)')
            ->and($run['out'])->toContain('CALLS=2');
    });

    it('does not retry a package that does not exist: it will not appear on a second try', function () {
        $run = aptFailureRun(flakyApt('E: Unable to locate package lsphp83-imap').'
            try_apt_retry "Installing packages" apt-get install -y lsphp83-imap || echo "FAILED: $APT_FAILURE"
            echo "CALLS=$(wc -l <"$CALLS")"');

        expect($run['out'])->toContain('FAILED: lsphp83-imap (not found)')
            ->and($run['out'])->toContain('CALLS=1')
            ->and($run['out'])->not->toContain('trying once more');
    });
});

describe('OpenLiteSpeed\'s PHP packages', function () {
    it('retries the panel\'s own lsphp after a corrupt download instead of stopping the install', function () {
        $run = aptFailureRun(flakyApt(APT_CORRUPT_FETCH).'
            install_ols_packages
            echo "CONTINUED"');

        expect($run['code'])->toBe(0, $run['out'])
            ->and($run['out'])->toContain('trying once more')
            ->and($run['out'])->toContain('CONTINUED')
            ->and($run['out'])->not->toContain('DIE');
    });

    it('names the package when the panel\'s own lsphp still cannot be installed', function () {
        $run = aptFailureRun('apt-get() { echo '.escapeshellarg(APT_CORRUPT_FETCH).'; return 100; }
            install_ols_packages
            echo "CONTINUED"');

        expect($run['code'])->toBe(1, $run['out'])
            ->and($run['out'])->toContain('DIE: could not install lsphp83')
            ->and($run['out'])->toContain('lsphp83 (corrupt download)')
            ->and($run['out'])->not->toContain('CONTINUED');
    });

    it('names a missing extension for hosted sites in its warning', function () {
        $run = aptFailureRun('apt-get() { for a in "$@"; do [[ "$a" == lsphp83-imap ]] && { echo "E: Unable to locate package lsphp83-imap"; return 100; }; done; return 0; }
            install_ols_packages
            echo "CONTINUED"');

        expect($run['code'])->toBe(0, $run['out'])
            ->and($run['out'])->toContain('warn: lsphp83 has no imagick/imap package (lsphp83-imap (not found))');
    });
});

it('names the failed package when the one big install falls back', function () {
    expect(installerFn('install_packages'))
        ->toContain('try_apt_retry "Installing packages"')
        ->toContain('${APT_FAILURE:+: ${APT_FAILURE}}')
        ->not->toContain('one of the optional packages');
});
