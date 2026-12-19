<?php

use App\Support\ServerTimezone;
use App\Support\SystemdTimestamp;

/*
 * `systemctl show` prints timestamps with a zone ABBREVIATION, which is not an offset: PHP read `IST`
 * as +02:00 (not India's +05:30), so "the worker restarted at 10:00 IST" became 08:00 UTC, 3h30 late.
 * Callers ask for `--timestamp=utc`; anything else is read in the server's own zone.
 */
function systemdTz(string $zone): void
{
    $dir = sys_get_temp_dir().'/sv-systemd-tz-'.getmypid();
    @mkdir($dir);
    file_put_contents($dir.'/timezone', $zone."\n");
    config(['server.timezone_file' => $dir.'/timezone', 'server.localtime_link' => $dir.'/no-link']);
    ServerTimezone::forget();
}

afterEach(fn () => ServerTimezone::forget());

it('reads the UTC form systemd prints with --timestamp=utc', function () {
    systemdTz('Asia/Kolkata');

    expect(SystemdTimestamp::parse("Sat 2026-12-19 04:30:00 UTC\n")?->toIso8601String())->toBe('2026-12-19T04:30:00+00:00');
});

it('never trusts a zone abbreviation, reading the wall clock in the server\'s zone', function () {
    systemdTz('Asia/Kolkata');

    // `IST` would have been +02:00 to PHP.
    expect(SystemdTimestamp::parse('Sat 2026-12-19 10:00:00 IST')?->toIso8601String())->toBe('2026-12-19T04:30:00+00:00');
});

it('says nothing for a unit that never ran', function (string $value) {
    expect(SystemdTimestamp::parse($value))->toBeNull();
})->with(['', 'n/a', 'garbage']);

it('passes the UTC option on to systemctl', function () {
    expect(SystemdTimestamp::OPTION)->toBe('--timestamp=utc');
});
