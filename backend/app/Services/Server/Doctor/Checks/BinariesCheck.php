<?php

namespace App\Services\Server\Doctor\Checks;

use App\Contracts\DoctorCheck;
use App\Contracts\PhpStack;
use App\Services\Applications\SiteTypeManager;
use App\Services\Server\Capabilities\ServerCapabilities;
use App\Services\Server\Databases\Installers\EngineInstallerManager;
use App\Services\Server\ServerOps;

/**
 * Are the tools the panel shells out to actually installed?
 *
 * Sudo being permitted says nothing about the binary existing: a missing tool fails when a
 * feature is used, as a 500 with the cause deep in the logs.
 *
 * Split into required and optional: a panel with no `ufw` only loses firewall rules, and calling
 * that broken would train operators to ignore the report. Missing optional tools are a warning
 * naming the feature they cost.
 */
class BinariesCheck implements DoctorCheck
{
    /** No feature works without these. */
    private const REQUIRED = [
        'systemctl', 'useradd', 'userdel', 'usermod', 'chpasswd', 'gpasswd',
        'getent', 'tee', 'mkdir', 'chown', 'chmod', 'rm', 'cp', 'mv', 'ln',
        'tar', 'unzip', 'curl', 'git', 'ps', 'ss', 'df', 'du',
    ];

    /** Each costs exactly one feature, named so the report is actionable. */
    private const OPTIONAL = [
        'ufw' => 'firewall',
        'fail2ban-client' => 'fail2ban',
        'mysql' => 'MySQL/MariaDB databases',
        'mongosh' => 'MongoDB databases',
        'psql' => 'PostgreSQL databases',
        'redis-cli' => 'Redis',
        'fnm' => 'Node version management',
        'wp' => 'WordPress sites',
        'phpenmod' => 'PHP extension toggles',
        'hostnamectl' => 'hostname setting',
        'timedatectl' => 'timezone setting',
        'zip' => 'compressing files in the Files feature',
        'rsync' => 'the Staging Area feature',
        // Only needed when an npm dependency has no prebuilt binary for the site's Node version
        // (common on non-LTS, rare on LTS); better named here than found via a buried gyp error.
        'make' => 'building native Node modules (n8n, NodeBB)',
        'g++' => 'building native Node modules (n8n, NodeBB)',
    ];

    public function __construct(
        private ServerOps $serverOps,
        private EngineInstallerManager $engines,
        private SiteTypeManager $siteTypes,
        private ServerCapabilities $capabilities,
        private PhpStack $phpStack,
    ) {}

    public function key(): string
    {
        return 'binaries';
    }

    public function run(): array
    {
        $missingRequired = array_values(array_filter(
            self::REQUIRED,
            fn (string $binary): bool => ! $this->exists($binary),
        ));

        if ($missingRequired !== []) {
            return [
                'status' => 'fail',
                'detail' => __('doctor.details.binaries_missing', ['tools' => implode(', ', $missingRequired)]),
                'fix' => 'doctor.fixes.binaries_required',
            ];
        }

        $missingOptional = [];

        foreach (self::OPTIONAL as $binary => $feature) {
            if (! $this->exists($binary) && $this->featurePossible($binary)) {
                $missingOptional[] = $binary.' ('.$feature.')';
            }
        }

        if ($missingOptional !== []) {
            return [
                'status' => 'warn',
                'detail' => __('doctor.details.binaries_optional_missing', ['tools' => implode(', ', $missingOptional)]),
                'fix' => 'doctor.fixes.binaries_optional',
            ];
        }

        return [
            'status' => 'pass',
            'detail' => __('doctor.details.binaries_ok', ['count' => count(self::REQUIRED) + count(self::OPTIONAL)]),
            'fix' => null,
        ];
    }

    /**
     * Whether the feature a missing tool costs can exist on this server at all.
     *
     * Asked of the same sources the Setup page and the site type list answer from, so the report
     * never says "install it from the setup page" about something that page refuses: MongoDB on an
     * Ubuntu release MongoDB has no packages for, WordPress on a stack with no PHP sites (MERN).
     * A tool whose feature cannot exist here is not missing.
     */
    private function featurePossible(string $binary): bool
    {
        return match ($binary) {
            // A Docker server manages no host engine: databases run in containers there.
            'mysql' => $this->capabilities->managesDatabases()
                && ($this->engines->canInstall('mysql') || $this->engines->canInstall('mariadb')),
            'mongosh' => $this->capabilities->managesDatabases() && $this->engines->canInstall('mongodb'),
            'psql' => $this->capabilities->managesDatabases() && $this->engines->canInstall('postgresql'),
            'wp' => $this->siteTypeOffered('wordpress'),
            // Only a stack whose extension toggle runs it: LSPHP (OpenLiteSpeed) has no toggle.
            'phpenmod' => $this->capabilities->supports('php') && $this->phpStack->togglesExtensions(),
            default => true,
        };
    }

    /** A type this server's stack can never host is not offered at all (MERN and WordPress). */
    private function siteTypeOffered(string $name): bool
    {
        $type = $this->siteTypes->find($name);

        return $type !== null
            && ($this->siteTypes->unavailable($type)['code'] ?? null) !== SiteTypeManager::BLOCKED_STACK;
    }

    /**
     * Delegated to `ServerOps::binaryExists()`, which searches sudo's `secure_path`: an
     * unprivileged PATH has no /usr/sbin, so half of REQUIRED would look missing. `DockerCheck`
     * shares it (an absent and an ungranted binary give the same `sudo -n` output).
     */
    private function exists(string $binary): bool
    {
        return $this->serverOps->binaryExists($binary);
    }
}
