<?php

/*
 * A fresh install via Central stopped at `systemctl daemon-reload` two seconds after systemd
 * re-executed itself: Ubuntu's own updates, started by their timer minutes after boot, had upgraded
 * a library systemd uses. Nothing was wrong; systemd simply did not answer for a moment.
 *
 * Two guards: the update timers are paused for the install (and always started again), and
 * systemctl is tried again when, and only when, systemd was unreachable.
 */

/** @return array{code: int, out: string, calls: int, log: string} */
function systemdBusyRun(string $body): array
{
    $dir = sys_get_temp_dir().'/sv-oss-sdbusy-'.getmypid().'-'.bin2hex(random_bytes(3));
    @mkdir($dir, 0700, true);

    $script = 'set -Eeuo pipefail
        '.installerFunctions('run', 'run_systemctl', 'systemd_was_busy', 'pause_ubuntu_updates', 'resume_ubuntu_updates').'
        say() { printf "%s\n" "$*"; }; ok() { echo "ok: $*"; }; warn() { echo "warn: $*"; }
        progress_stop() { :; }
        report_failure() { echo "FAILED: $*"; }
        sleep() { echo "slept $1"; }
        DRY_RUN=0; SYSTEMD_BUSY_TRIES=6; UBUNTU_UPDATE_TIMERS_PAUSED=""
        LOG_FILE='.escapeshellarg($dir.'/install.log').'
        CALLS='.escapeshellarg($dir.'/calls').'; : >"$CALLS"
        '.$body;

    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
    $calls = count(file($dir.'/calls') ?: []);
    $log = (string) @file_get_contents($dir.'/install.log');
    exec('rm -rf '.escapeshellarg($dir));

    return ['code' => $code, 'out' => implode("\n", $out), 'calls' => $calls, 'log' => $log];
}

/** A fake systemctl that answers $stderr $failures times, then works. */
function busySystemctl(int $failures, string $stderr): string
{
    return 'systemctl() { echo "$*" >>"$CALLS"; (( $(wc -l <"$CALLS") > '.$failures.' )) || { echo '.escapeshellarg($stderr).' >&2; return 1; }; }';
}

describe('systemctl while systemd is busy', function () {
    it('tries again and carries on once systemd answers', function (string $stderr) {
        $run = systemdBusyRun(busySystemctl(2, $stderr).'
            run systemctl daemon-reload
            echo CONTINUED');

        expect($run['code'])->toBe(0, $run['out'])
            ->and($run['calls'])->toBe(3)
            ->and($run['out'])->toContain('warn: systemd was busy for a moment (try 1 of 6), trying again in 5s: systemctl daemon-reload')
            ->and($run['out'])->toContain('slept 5')
            ->and($run['out'])->toContain('CONTINUED')
            ->and($run['log'])->toContain($stderr);
    })->with([
        'reply lost' => 'Failed to reload daemon: Message recipient disconnected from message bus without replying',
        'no bus' => 'Failed to connect to bus: No such file or directory',
        'not connected' => 'Failed to reload daemon: Transport endpoint is not connected',
        // Both seen racing systemctl against a real daemon-reexec on Ubuntu 24.04.
        'reset' => 'Failed to restart cron.service: Connection reset by peer',
        'terminated' => "Warning! D-Bus connection terminated.\nFailed to wait for response: Connection reset by peer",
    ]);

    it('stops the install on any other systemctl failure, without retrying', function () {
        $run = systemdBusyRun(busySystemctl(99, 'Job for nginx.service failed because the control process exited with error code.').'
            run systemctl restart nginx
            echo CONTINUED');

        expect($run['code'])->toBe(1, $run['out'])
            ->and($run['calls'])->toBe(1)
            ->and($run['out'])->toContain('FAILED: This command failed. Its output is in the log. $ systemctl restart nginx')
            ->and($run['out'])->not->toContain('slept')
            ->and($run['out'])->not->toContain('CONTINUED')
            ->and($run['log'])->toContain('Job for nginx.service failed');
    });

    it('gives up after 6 tries when systemd never answers', function () {
        $run = systemdBusyRun(busySystemctl(99, 'Failed to connect to bus: Connection refused').'
            run systemctl daemon-reload
            echo CONTINUED');

        expect($run['code'])->toBe(1, $run['out'])
            ->and($run['calls'])->toBe(6)
            ->and($run['out'])->toContain('FAILED: This command failed.')
            ->and($run['out'])->not->toContain('CONTINUED');
    });

    it('keeps run as it was for every other command', function () {
        $run = systemdBusyRun('other() { echo x >>"$CALLS"; echo "Failed to connect to bus" >&2; return 1; }
            run other
            echo CONTINUED');

        expect($run['code'])->toBe(1, $run['out'])
            ->and($run['calls'])->toBe(1)
            ->and($run['out'])->not->toContain('slept');
    });

    it('sends every systemctl the install runs through run() into the retry', function () {
        expect(installerFn('run'))->toContain('run_systemctl "$@"')
            // No systemctl call reached through run() bypasses it in some other wrapper.
            ->and(installerCode())->not->toMatch('/run_retry systemctl|run_quiet systemctl/');
    });
});

describe("Ubuntu's update timers during the install", function () {
    /** A fake systemctl: $active timers are running; every call is recorded. */
    function timerSystemctl(string $active, bool $startFails = false): string
    {
        return 'systemctl() { echo "$*" >>"$CALLS";
            if [[ "$1" == is-active ]]; then [[ " '.$active.' " == *" ${3} "* ]]; return; fi
            '.($startFails ? '[[ "$1" == start ]] && return 1;' : '').'
            return 0; }';
    }

    it('pauses the running timers and starts the same ones again', function () {
        $run = systemdBusyRun(timerSystemctl('apt-daily.timer apt-daily-upgrade.timer').'
            pause_ubuntu_updates
            echo "PAUSED=$UBUNTU_UPDATE_TIMERS_PAUSED"
            resume_ubuntu_updates
            cat "$CALLS"');

        expect($run['code'])->toBe(0, $run['out'])
            ->and($run['out'])->toContain('stop apt-daily.timer')
            ->and($run['out'])->toContain('stop apt-daily-upgrade.timer')
            ->and($run['out'])->toContain('start apt-daily.timer')
            ->and($run['out'])->toContain('start apt-daily-upgrade.timer')
            ->and($run['out'])->toContain("ok: Ubuntu's automatic updates wait until the install is done");
    });

    it('never starts a timer the server had switched off', function () {
        $run = systemdBusyRun(timerSystemctl('apt-daily.timer').'
            pause_ubuntu_updates
            resume_ubuntu_updates
            cat "$CALLS"');

        expect($run['code'])->toBe(0, $run['out'])
            ->and($run['out'])->toContain('start apt-daily.timer')
            ->and($run['out'])->not->toContain('stop apt-daily-upgrade.timer')
            ->and($run['out'])->not->toContain('start apt-daily-upgrade.timer');
    });

    it('starts the timers again when the install fails, through the EXIT trap', function () {
        $run = systemdBusyRun(timerSystemctl('apt-daily.timer apt-daily-upgrade.timer').'
            '.installerFn('on_exit').'
            release_needrestart() { :; }; RUN_DIR=""
            trap on_exit EXIT
            pause_ubuntu_updates
            false_cmd() { return 3; }
            run false_cmd');

        expect($run['code'])->toBe(1, $run['out'])
            ->and($run['out'])->toContain('FAILED:');

        // Every systemctl call is counted: both timers checked, stopped, and started again.
        expect($run['calls'])->toBe(6);
    });

    it('does not stop the install when a timer cannot be started again', function () {
        $run = systemdBusyRun(timerSystemctl('apt-daily.timer', startFails: true).'
            pause_ubuntu_updates
            resume_ubuntu_updates
            echo CONTINUED');

        expect($run['code'])->toBe(0, $run['out'])
            ->and($run['out'])->toContain('warn: could not start apt-daily.timer again; run: sudo systemctl start apt-daily.timer')
            ->and($run['out'])->toContain('CONTINUED');
    });

    it('pauses them before the first change to the server and resumes them on exit', function () {
        $source = installerSource();

        expect(installerFn('on_exit'))->toContain('resume_ubuntu_updates')
            ->and(strpos($source, "    pause_ubuntu_updates\n"))->toBeLessThan(strpos($source, "    configure_swap\n"))
            ->and(strpos($source, "    trap on_exit EXIT\n"))->toBeLessThan(strpos($source, "    pause_ubuntu_updates\n"));
    });
});
