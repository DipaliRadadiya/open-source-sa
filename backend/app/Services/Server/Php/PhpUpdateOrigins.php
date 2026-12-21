<?php

namespace App\Services\Server\Php;

use App\Services\Server\Capabilities\ServerCapabilities;
use App\Services\Server\ManagedFile;
use App\Services\Server\ServerOps;
use Illuminate\Support\Facades\Log;

/**
 * PHP's repository in the automatic security updates.
 *
 * The panel's automatic updates are Ubuntu's unattended-upgrades, and which packages it may upgrade
 * comes from `Unattended-Upgrade::Allowed-Origins` in Ubuntu's own 50unattended-upgrades: the
 * Ubuntu archive, `-security` and ESM. PHP comes from elsewhere -- packages.sury.org on the FPM
 * stacks, LiteSpeed's repository on OpenLiteSpeed -- so its security releases (8.4.29 fixed 15
 * advisories) never installed unless someone ran apt by hand, and "Install now" skipped them too.
 *
 * This writes one panel-owned apt.conf.d drop-in that ADDS PHP's origin through
 * `Unattended-Upgrade::Origins-Pattern`. An apt list in a later file is appended to, not replaced,
 * so Ubuntu's own origins stay exactly as they were. Nothing else changes: not 50unattended-upgrades,
 * not the reboot options, and not whether updates run (the Settings toggle, 99-panel-upgrades).
 *
 * What it lets in is fixes within each installed PHP version: the packages carry the minor version
 * in their name (php8.4-*, lsphp84-*), so 8.4.29 -> 8.4.30 and never a new PHP. The repository's
 * shared libraries (libgd3 and the like) come along, exactly as in a manual upgrade, and the
 * packages' own scripts restart PHP-FPM (about a second).
 *
 * On OpenLiteSpeed the same repository ships the web server itself, which stays a manual upgrade
 * (`Unattended-Upgrade::Package-Blacklist`).
 *
 * install.sh writes the same file for new installs (write_php_update_origins); the panel update
 * writes it for servers that exist, through `runtimes:switch-php-repository`. Idempotent: an
 * unchanged file is not rewritten, and only this one file is ever written.
 */
class PhpUpdateOrigins
{
    public const WRITTEN = 'written';

    public const UNCHANGED = 'unchanged';

    public const FAILED = 'failed';

    public function __construct(
        private ServerOps $serverOps,
        private ManagedFile $files,
        private ServerCapabilities $capabilities,
    ) {}

    /**
     * Which of `php_update_origins.sources` this server's PHP comes from.
     *
     * OpenLiteSpeed runs LiteSpeed's lsphp; every other stack (lemp, lamp, mern, docker) runs PHP-FPM
     * from packages.sury.org, the panel itself included.
     */
    public function source(): string
    {
        return $this->capabilities->webServer() === 'openlitespeed' ? 'litespeed' : 'sury';
    }

    /** The drop-in for a source, byte for byte what install.sh writes. */
    public function render(string $source): string
    {
        $config = $this->sourceConfig($source);

        $lines = [
            "// Managed by the panel: PHP's security releases install with Ubuntu's own.",
            '// Only fixes within each installed PHP version arrive (8.4.29 -> 8.4.30, never 8.5).',
            'Unattended-Upgrade::Origins-Pattern {',
            '    "'.$config['pattern'].'";',
            '};',
        ];

        if ($config['blacklist'] !== []) {
            $lines[] = '// The web server from the same repository stays a manual upgrade.';
            $lines[] = 'Unattended-Upgrade::Package-Blacklist {';

            foreach ($config['blacklist'] as $package) {
                $lines[] = '    "'.$package.'";';
            }

            $lines[] = '};';
        }

        return implode("\n", $lines)."\n";
    }

    /**
     * Write the drop-in unless it already says exactly this.
     *
     * @return array{status: string, source: string, path: string, reference: ?string}
     */
    public function apply(): array
    {
        $source = $this->source();
        $path = $this->path();
        $wanted = $this->render($source);
        $outcome = ['status' => self::UNCHANGED, 'source' => $source, 'path' => $path, 'reference' => null];

        // apt.conf.d is world-readable, but read as root like every other panel-owned file: a read
        // that failed must not look like "absent" and a write must not be skipped on a guess.
        $current = $this->files->get($path, $this->context('read'));

        if ($current->ok && $current->output() === $wanted) {
            return $outcome;
        }

        $write = $this->files->put($path, $wanted, $this->context('write'));

        if ($write->failed()) {
            Log::channel('server-ops')->warning('php.update_origins_failed', ['feature' => 'runtime', 'reference' => $write->reference]);

            return [...$outcome, 'status' => self::FAILED, 'reference' => $write->reference];
        }

        Log::channel('server-ops')->info('php.update_origins_written', ['feature' => 'runtime', 'source' => $source, 'path' => $path]);

        return [...$outcome, 'status' => self::WRITTEN];
    }

    /**
     * Which PHP source apt's merged configuration lets unattended-upgrades install, or null.
     *
     * Read from what apt will act on (`apt-config dump`), not from the panel's file: the answer is
     * whatever the patterns say, whoever wrote them.
     *
     * @param  array<int, string>  $patterns  `Unattended-Upgrade::Origins-Pattern` entries
     */
    public function includedSource(array $patterns): ?string
    {
        foreach ($this->sources() as $source => $config) {
            foreach ($patterns as $pattern) {
                if ($this->patternOrigin($pattern) === $config['origin']) {
                    return $source;
                }
            }
        }

        return null;
    }

    /**
     * PHP upgrades the automatic run will install from that source: waiting upgrades whose
     * candidate comes from the source's repository, minus the blacklist. Null when apt could not
     * be asked (unknown is never 0).
     *
     * Ubuntu's apt-check counts only Ubuntu's `-security` pocket as security, so it leaves most of
     * these out -- but not all: it also counts an upgrade that MASKS a security version, which is
     * what sury.org's libgd3 does to Ubuntu's (found live). `uncounted` is what to add to its number.
     *
     * A simulation (`apt-get -s`) takes no lock and changes nothing; dist-upgrade rather than
     * upgrade because unattended-upgrades also takes a new dependency from an allowed origin. Held
     * packages are not in it, as unattended-upgrades skips them too.
     *
     * @param  array<int, string>  $blacklist  `Unattended-Upgrade::Package-Blacklist` entries
     * @return array{total: int, uncounted: int}|null
     */
    public function pending(string $source, array $blacklist = []): ?array
    {
        $simulated = $this->serverOps->run(
            ['apt-get', '-s', '-o', 'Debug::NoLocking=true', 'dist-upgrade'],
            $this->context('simulate'),
        );

        if ($simulated->failed()) {
            return null;
        }

        // `Inst php8.4-fpm [8.4.28-2+ubuntu24.04.1+deb.sury.org+1] (8.4.29-1+debsuryorg24.04.1+1 ...)`:
        // the bracket is the installed version, so a line without one is a new package, not an upgrade.
        preg_match_all('/^Inst (\S+) \[[^\]]+\] \((\S+) /m', $simulated->output(), $matches, PREG_SET_ORDER);

        $upgrades = [];
        foreach ($matches as $match) {
            if (! $this->blacklisted($match[1], $blacklist)) {
                $upgrades[$match[1]] = $match[2];
            }
        }

        if ($upgrades === []) {
            return ['total' => 0, 'uncounted' => 0];
        }

        $policy = $this->serverOps->run(['apt-cache', 'policy', ...array_keys($upgrades)], $this->context('policy'));

        if ($policy->failed()) {
            return null;
        }

        $host = $this->sourceConfig($source)['host'];
        $origins = $this->candidateHosts($policy->output());

        $php = array_filter(
            $upgrades,
            fn (string $version, string $package): bool => in_array($host, $origins[$package][$version] ?? [], true),
            ARRAY_FILTER_USE_BOTH,
        );

        return [
            'total' => count($php),
            'uncounted' => count(array_diff_key($php, array_flip($this->masksUbuntuSecurity($policy->output())))),
        ];
    }

    public function path(): string
    {
        return (string) config('server.php_update_origins.file');
    }

    /**
     * `apt-cache policy`'s version tables: package => version => hosts it is fetched from.
     *
     * @return array<string, array<string, array<int, string>>>
     */
    private function candidateHosts(string $output): array
    {
        $hosts = [];
        $package = null;
        $version = null;

        foreach (preg_split('/\R/', $output) ?: [] as $line) {
            if (preg_match('/^(\S+):$/', $line, $m) === 1) {
                // apt prints `name:arch` for a foreign architecture; upgrades are named without it.
                $package = explode(':', $m[1])[0];
                $version = null;
            } elseif ($package !== null && preg_match('/^ (?:\*\*\*| {3}) (\S+) -?\d+$/', $line, $m) === 1) {
                $version = $m[1];
            } elseif ($package !== null && $version !== null && preg_match('/^\s+-?\d+ \w+:\/\/([^\/\s]+)/', $line, $m) === 1) {
                $hosts[$package][$version][] = $m[1];
            }
        }

        return $hosts;
    }

    /**
     * Packages with an Ubuntu `-security` version newer than the installed one: apt-check counts
     * their upgrade as security whatever repository the candidate comes from.
     *
     * The version table runs newest first and marks the installed version `***`, so only the rows
     * above that mark are newer.
     *
     * @return array<int, string>
     */
    private function masksUbuntuSecurity(string $output): array
    {
        $masking = [];
        $package = null;
        $newer = false;

        foreach (preg_split('/\R/', $output) ?: [] as $line) {
            if (preg_match('/^(\S+):$/', $line, $m) === 1) {
                $package = explode(':', $m[1])[0];
                $newer = true;
            } elseif (str_starts_with($line, ' *** ')) {
                $newer = false;
            } elseif ($package !== null && $newer && preg_match('/^\s+-?\d+ \w+:\/\/\S+ [a-z]+-security\//', $line) === 1) {
                $masking[$package] = $package;
            }
        }

        return array_values($masking);
    }

    /**
     * unattended-upgrades reads each blacklist entry as a regular expression matched from the start
     * of the name. One that is not a valid expression is compared literally.
     *
     * @param  array<int, string>  $blacklist
     */
    private function blacklisted(string $package, array $blacklist): bool
    {
        foreach ($blacklist as $entry) {
            $matched = @preg_match('/^(?:'.str_replace('/', '\/', $entry).')/', $package);

            if ($matched === 1 || ($matched === false && $entry === $package)) {
                return true;
            }
        }

        return false;
    }

    /** `origin=deb.sury.org,codename=noble` -> `deb.sury.org`; `o=` is the short form. */
    private function patternOrigin(string $pattern): ?string
    {
        foreach (explode(',', $pattern) as $part) {
            [$key, $value] = array_pad(explode('=', trim($part), 2), 2, null);

            if (in_array($key, ['origin', 'o'], true) && $value !== null) {
                return str_replace('\\,', ',', $value);
            }
        }

        return null;
    }

    /** @return array<string, array{origin: string, pattern: string, host: string, blacklist: array<int, string>}> */
    private function sources(): array
    {
        return (array) config('server.php_update_origins.sources', []);
    }

    /** @return array{origin: string, pattern: string, host: string, blacklist: array<int, string>} */
    private function sourceConfig(string $source): array
    {
        $config = $this->sources()[$source] ?? null;

        if ($config === null) {
            throw new \InvalidArgumentException("Unknown PHP update source: {$source}");
        }

        return $config;
    }

    /** @return array<string, string> */
    private function context(string $op): array
    {
        return ['feature' => 'runtime', 'op' => 'php_update_origins_'.$op];
    }
}
