<?php

namespace App\Services\Server\Php;

use App\Services\Server\ServerOps;
use App\Services\Server\ServerOpsResult;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Moves a server's PHP off the deprecated ondrej/php PPA and onto packages.sury.org.
 *
 * Ondřej Surý's Launchpad PPA is deprecated: its Label reads "PPA for PHP (deprecated)" (Dec 2026),
 * it stopped publishing on 20 Nov 2026 -- PHP 8.4.29's security fixes never reached it -- and it
 * never published for 26.04. His own repository, packages.sury.org, carries the same packages and
 * is current, and install.sh writes it on every release now. This is how a server installed before
 * that gets there: the panel's update runs it (`switch_php_repository`).
 *
 * The order is what makes it safe:
 *  1. sury.org is added and refreshed first, and must answer for the PHP on the box;
 *  2. only then is the PPA moved aside (not deleted), so a failure anywhere before leaves a server
 *     that installs PHP from where it did;
 *  3. then the packages the PPA built are brought to sury.org's current build. That step is what
 *     actually delivers the security fixes: the panel's automatic updates cover Ubuntu's own
 *     packages only. Packages the operator held are left alone.
 *
 * Idempotent: with the PPA gone it only upgrades what is still on a PPA build, which is nothing
 * once that has run.
 */
class PhpRepository
{
    public const SWITCHED = 'switched';

    public const NOTHING_TO_DO = 'nothing_to_do';

    public const FAILED = 'failed';

    /** A PPA build's version: `8.4.28-2+ubuntu24.04.1+deb.sury.org+1`. sury.org's own read `+debsuryorg`. */
    private const PPA_BUILD = '/\+ubuntu[0-9.]+\+deb\.sury\.org\+/';

    /** The reference of a lookup that could not run, for the operator to quote. */
    private ?string $inspectReference = null;

    public function __construct(private ServerOps $serverOps) {}

    /**
     * @return array{status: string, reason: ?string, reference: ?string, retired: array<int, string>, unpublished: array<int, string>, upgraded: array<int, string>, upgrade_failed: ?string}
     */
    public function switchFromPpa(): array
    {
        $outcome = [
            'status' => self::NOTHING_TO_DO,
            'reason' => null,
            'reference' => null,
            'retired' => [],
            'unpublished' => [],
            'upgraded' => [],
            'upgrade_failed' => null,
        ];

        $ppa = $this->ppaFiles();

        // Could not look: a failure to report, never "nothing to do" (a sudo refusal or a spawn
        // failure leaves no output, which would read exactly like a server without the PPA).
        if ($ppa === null) {
            $this->log('warning', 'php.repository_switch_failed', ['reason' => 'inspect_failed', 'reference' => $this->inspectReference]);

            return [...$outcome, 'status' => self::FAILED, 'reason' => 'inspect_failed', 'reference' => $this->inspectReference];
        }

        if ($ppa !== []) {
            $switched = $this->switchSources($ppa);

            if ($switched['reason'] !== null) {
                $this->log('warning', 'php.repository_switch_failed', ['reason' => $switched['reason'], 'reference' => $switched['reference']]);

                return [...$outcome, 'status' => self::FAILED, 'reason' => $switched['reason'], 'reference' => $switched['reference']];
            }

            $outcome = [...$outcome, 'status' => self::SWITCHED, 'retired' => $ppa, 'unpublished' => $switched['unpublished']];
        }

        // Also when the PPA went on an earlier run whose upgrade did not finish.
        if ($ppa !== [] || $this->suryConfigured()) {
            [$upgraded, $failed] = $this->upgradePpaBuilds();
            $outcome['upgraded'] = $upgraded;
            $outcome['upgrade_failed'] = $failed;
        }

        $this->log('info', 'php.repository_switch', [
            'status' => $outcome['status'],
            'retired' => $outcome['retired'],
            'unpublished' => $outcome['unpublished'],
            'upgraded' => count($outcome['upgraded']),
            'upgrade_failed' => $outcome['upgrade_failed'],
        ]);

        return $outcome;
    }

    /**
     * The PPA's apt files, as add-apt-repository left them: `ondrej-ubuntu-php-<codename>.sources`
     * (key inline) on 24.04, `.list` plus a key in trusted.gpg.d on 22.04. install.sh's
     * retire_ondrej_ppa matches the same names. `.save` copies are not read by apt and stay.
     *
     * Null when find never ran (sudo refused it, or it could not be started): unknown, not empty.
     *
     * @return array<int, string>|null
     */
    public function ppaFiles(): ?array
    {
        $result = $this->serverOps->run(
            ['find', $this->config('sources_dir'), $this->config('trusted_dir'), '-maxdepth', '1', '-type', 'f', '-name', 'ondrej*php*'],
            $this->context('find_ppa'),
            // A missing trusted.gpg.d makes find exit 1 after listing the other directory.
            expectedExitCodes: [1],
        );

        // Not `answered`: find exits 1 with a message for a missing directory and still lists the
        // other one. What matters is that it ran at all.
        if ($result->exitCode() === null || $result->denied) {
            $this->inspectReference = $result->reference;

            return null;
        }

        $files = array_filter(
            array_map('trim', preg_split('/\R/', $result->output()) ?: []),
            fn (string $path): bool => preg_match('/\/ondrej[^\/]*php[^\/]*\.(list|sources|gpg|asc)$/', $path) === 1,
        );

        sort($files);

        return array_values($files);
    }

    /**
     * Steps 1 and 2. A reason when it did not happen, with the server as it was.
     *
     * @param  array<int, string>  $ppa
     * @return array{reason: ?string, reference: ?string, unpublished: array<int, string>}
     */
    private function switchSources(array $ppa): array
    {
        $codename = $this->codename();

        if ($codename === null) {
            return ['reason' => 'codename_unknown', 'reference' => null, 'unpublished' => []];
        }

        $keyring = $this->config('keyring');
        $list = $this->config('list');
        $line = sprintf("deb [signed-by=%s] %s %s main\n", $keyring, $this->config('url'), $codename);

        // Unknown counts as present: a rollback never deletes a file it could not prove it created.
        $hadKeyring = $this->exists($keyring) !== false;
        $hadList = $this->exists($list) !== false;

        $key = $this->trustedKey();

        if ($key['reason'] !== null) {
            return ['reason' => $key['reason'], 'reference' => $key['reference'], 'unpublished' => []];
        }

        $rollback = function () use ($hadKeyring, $hadList, $keyring, $list): void {
            if (! $hadList) {
                $this->serverOps->run(['rm', '-f', $list], $this->context('rollback_list'));
            }
            if (! $hadKeyring) {
                $this->serverOps->run(['rm', '-f', $keyring], $this->context('rollback_keyring'));
            }
            $this->serverOps->apt(['apt-get', 'update'], $this->context('rollback_update'), timeout: $this->timeout());
        };

        try {
            foreach ([
                ['install', '-d', '-m', '0755', dirname($keyring)],
                ['install', '-m', '0644', $key['path'], $keyring],
            ] as $command) {
                $installed = $this->serverOps->run($command, $this->context('keyring'));

                if ($installed->failed()) {
                    $rollback();

                    return ['reason' => 'keyring_failed', 'reference' => $installed->reference, 'unpublished' => []];
                }
            }
        } finally {
            File::deleteDirectory($key['dir']);
        }

        $written = $this->serverOps->run(['tee', $list], $this->context('list'), input: $line);

        if ($written->failed()) {
            $rollback();

            return ['reason' => 'list_failed', 'reference' => $written->reference, 'unpublished' => []];
        }

        // `apt-get update` exits 0 when a source cannot be fetched (only `W: Failed to fetch`), so
        // its exit code proves little. What counts is whether apt now offers PHP from sury.org.
        $this->serverOps->apt(['apt-get', 'update'], $this->context('update'), timeout: $this->timeout());

        $versions = $this->installedPhpPackages();
        $probes = $versions === [] ? [$this->config('probe_package')] : $versions;
        $published = array_values(array_filter($probes, fn (string $package): bool => $this->offeredBySury($package)));

        if ($published === []) {
            $rollback();

            return ['reason' => 'not_published', 'reference' => null, 'unpublished' => $probes];
        }

        $moved = $this->retire($ppa);

        if ($moved !== null) {
            // sury.org stays: it works, and the PPA files not yet moved still resolve the same
            // packages. A second run moves what is left.
            return ['reason' => 'retire_failed', 'reference' => $moved->reference, 'unpublished' => []];
        }

        $this->serverOps->apt(['apt-get', 'update'], $this->context('update_after'), timeout: $this->timeout());

        return ['reason' => null, 'reference' => null, 'unpublished' => array_values(array_diff($probes, $published))];
    }

    /**
     * sury.org's signing key, downloaded and trusted only if it is exactly the one pinned key
     * (signed-by trusts every key in the file, so an extra key would sign for this repository too).
     *
     * @return array{reason: ?string, reference: ?string, path: string, dir: string}
     */
    private function trustedKey(): array
    {
        $dir = sys_get_temp_dir().'/php-repository-'.Str::random(12);
        File::ensureDirectoryExists($dir.'/gnupg', 0700);
        $path = $dir.'/apt.gpg';

        $downloaded = $this->serverOps->run(
            [
                'curl', '--fail', '--location', '--silent', '--show-error',
                '--proto', '=https', '--proto-redir', '=https',
                '--output', $path,
                $this->config('key_url'),
            ],
            $this->context('key_download'),
            timeout: 120,
        );

        if ($downloaded->failed()) {
            File::deleteDirectory($dir);

            return ['reason' => 'key_download_failed', 'reference' => $downloaded->reference, 'path' => $path, 'dir' => $dir];
        }

        // Read without importing, in a throwaway home: nothing lands in the panel account's keyring.
        $shown = $this->serverOps->run(
            ['gpg', '--homedir', $dir.'/gnupg', '--batch', '--show-keys', '--with-colons', $path],
            $this->context('key_verify'),
        );

        $lines = preg_split('/\R/', $shown->output()) ?: [];
        $primaries = 0;
        $fingerprint = null;
        $afterPrimary = false;

        foreach ($lines as $row) {
            $fields = explode(':', $row);

            if ($fields[0] === 'pub') {
                $primaries++;
                $afterPrimary = true;

                continue;
            }

            if ($afterPrimary && $fields[0] === 'fpr' && $fingerprint === null) {
                $fingerprint = strtoupper($fields[9] ?? '');
            }
        }

        if ($shown->failed() || $primaries !== 1 || $fingerprint !== strtoupper($this->config('key_fingerprint'))) {
            File::deleteDirectory($dir);

            return ['reason' => 'key_unexpected', 'reference' => $shown->reference, 'path' => $path, 'dir' => $dir];
        }

        return ['reason' => null, 'reference' => null, 'path' => $path, 'dir' => $dir];
    }

    /**
     * The PPA's files, moved under retired_dir. The first failed move, or null.
     *
     * @param  array<int, string>  $ppa
     */
    private function retire(array $ppa): ?ServerOpsResult
    {
        $dest = $this->config('retired_dir');

        $made = $this->serverOps->run(['install', '-d', '-m', '0755', $dest], $this->context('retire_dir'));

        if ($made->failed()) {
            return $made;
        }

        foreach ($ppa as $file) {
            $moved = $this->serverOps->run(['mv', '-f', '--', $file, $dest.'/'.basename($file)], $this->context('retire'));

            if ($moved->failed()) {
                return $moved;
            }
        }

        return null;
    }

    /**
     * Step 3: every installed package still on a PPA build, upgraded to sury.org's build.
     *
     * `--only-upgrade` installs nothing new and never downgrades: where sury.org's build sorts lower
     * (same upstream and revision), the package stays as it is until the next release. Config files
     * the operator changed are kept (`--force-confold`). needrestart is suspended: the packages'
     * own scripts restart PHP-FPM, and it would restart unrelated services mid-update.
     *
     * @return array{0: array<int, string>, 1: ?string} upgraded packages, and a failure's reference
     */
    private function upgradePpaBuilds(): array
    {
        // Held packages are not in installed() at all: dpkg marks them `hi`, not `ii`.
        $packages = array_keys($this->ppaBuilds());

        if ($packages === []) {
            return [[], null];
        }

        $result = $this->serverOps->apt(
            [
                'apt-get', 'install', '--only-upgrade', '-y',
                '-o', 'Dpkg::Options::=--force-confdef',
                '-o', 'Dpkg::Options::=--force-confold',
                ...$packages,
            ],
            $this->context('upgrade'),
            timeout: $this->timeout(),
            env: ['NEEDRESTART_SUSPEND' => '1'],
        );

        $after = $this->ppaBuilds();
        $upgraded = array_values(array_filter($packages, fn (string $package): bool => ! isset($after[$package])));

        return [$upgraded, $result->failed() ? $result->reference : null];
    }

    /**
     * Installed packages on a PPA build, package => version.
     *
     * @return array<string, string>
     */
    private function ppaBuilds(): array
    {
        $builds = [];

        foreach ($this->installed() as $package => $version) {
            if (preg_match(self::PPA_BUILD, $version) === 1) {
                $builds[$package] = $version;
            }
        }

        return $builds;
    }

    /**
     * The PHP CLI and FPM packages installed, one per version: what sury.org must answer for.
     *
     * @return array<int, string>
     */
    private function installedPhpPackages(): array
    {
        $packages = [];

        foreach (array_keys($this->installed()) as $package) {
            if (preg_match('/^php(\d+\.\d+)-(cli|fpm)$/', $package, $m) === 1) {
                $packages[$m[1]] ??= $package;
            }
        }

        ksort($packages, SORT_NATURAL);

        return array_values($packages);
    }

    /**
     * Installed packages the operator has not held, package => version.
     *
     * dpkg's status says both: `ii` is installed, `hi` installed and held (what `apt-mark hold`
     * sets), so a held package is simply not here and nothing upgrades it.
     *
     * @return array<string, string>
     */
    private function installed(): array
    {
        $result = $this->serverOps->run(
            ['dpkg-query', '-W', '-f', '${db:Status-Abbrev}\t${Package}\t${Version}\n'],
            $this->context('installed'),
        );

        $installed = [];

        foreach (preg_split('/\R/', $result->output()) ?: [] as $row) {
            $fields = explode("\t", $row);

            if (count($fields) === 3 && str_starts_with($fields[0], 'ii')) {
                $installed[$fields[1]] = $fields[2];
            }
        }

        return $installed;
    }

    /** Does apt's policy for the package list sury.org as a source of a candidate? */
    private function offeredBySury(string $package): bool
    {
        $policy = $this->serverOps->run(['apt-cache', 'policy', $package], $this->context('policy'));

        if ($policy->failed() || ! preg_match('/^\s*Candidate:\s*(\S+)/m', $policy->output(), $m) || $m[1] === '(none)') {
            return false;
        }

        $host = (string) parse_url($this->config('url'), PHP_URL_HOST);

        return $host !== '' && str_contains($policy->output(), $host);
    }

    private function suryConfigured(): bool
    {
        return $this->exists($this->config('list')) === true;
    }

    /** Null when `test` never ran: unknown, which a rollback must read as "it was there". */
    private function exists(string $path): ?bool
    {
        $result = $this->serverOps->run(['test', '-f', $path], $this->context('exists'), expectedExitCodes: [1]);

        if ($result->exitCode() === null || $result->denied) {
            return null;
        }

        return $result->exitCode() === 0;
    }

    /** The release's codename from /etc/os-release; null rather than a guess. */
    private function codename(): ?string
    {
        $release = $this->serverOps->run(['cat', (string) config('server.os_release', '/etc/os-release')], $this->context('codename'));

        if ($release->ok && preg_match('/^VERSION_CODENAME=(\S+)/m', $release->output(), $m) === 1) {
            $codename = trim($m[1], "\"'");

            return preg_match('/^[a-z]+$/', $codename) === 1 ? $codename : null;
        }

        return null;
    }

    private function config(string $key): string
    {
        return (string) config('server.runtimes.php.repository.'.$key);
    }

    private function timeout(): int
    {
        return (int) config('server.runtimes.php.install_timeout', 900);
    }

    /** @return array<string, string> */
    private function context(string $op): array
    {
        return ['feature' => 'runtime', 'op' => 'php_repository_'.$op];
    }

    /** @param array<string, mixed> $data */
    private function log(string $level, string $event, array $data): void
    {
        Log::channel('server-ops')->{$level}($event, ['feature' => 'runtime', ...$data]);
    }
}
