<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use Throwable;

/**
 * A timestamp property from `systemctl show` (`ActiveEnterTimestamp`, `ExecMainExitTimestamp`, ...).
 *
 * systemd prints them in the server's zone with only an abbreviation (`Sat 2026-12-19 11:42:48 IST`),
 * and an abbreviation is not an offset: PHP read `IST` as +02:00, not India's +05:30, and `CST` as
 * America's, not China's. So callers ask for `--timestamp=utc` (systemd 243+) and this reads that.
 *
 * A value without the UTC suffix (a systemd that ignored the option) is read as wall-clock time in
 * the server's own zone, which is what it is; the abbreviation is never trusted.
 */
final class SystemdTimestamp
{
    /** The option every caller passes to `systemctl show`. */
    public const OPTION = '--timestamp=utc';

    public static function parse(string $value): ?CarbonImmutable
    {
        $value = trim($value);

        if ($value === '' || $value === 'n/a') {
            return null;
        }

        if (preg_match('/^(?:[A-Za-z]{3}\s+)?(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})(?:\s+(\S+))?$/', $value, $m) !== 1) {
            return null;
        }

        $zone = ($m[2] ?? '') === 'UTC' ? 'UTC' : ServerTimezone::get();

        try {
            return CarbonImmutable::createFromFormat('Y-m-d H:i:s', $m[1], $zone)?->utc();
        } catch (Throwable) {
            return null;
        }
    }
}
