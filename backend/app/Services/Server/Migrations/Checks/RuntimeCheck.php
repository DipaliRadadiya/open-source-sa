<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Exceptions\Server\Application\UnsupportedWebServerException;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\Problem;
use App\Services\Server\Php\PhpVersionManager;
use App\Services\Server\WebServers\WebServerManager;

/**
 * Can this server run the site as it runs on the source: a site type the move supports, the same
 * web server family, and the site's PHP version installed.
 *
 * Same family only for now: a vhost is rewritten by the target's driver, but `.htaccess` rules do
 * nothing on nginx, so a move across web servers needs its own conversion (phase 3).
 */
class RuntimeCheck implements MigrationCheck
{
    /** What phase 1 can move: the files, one MySQL/MariaDB database and a PHP vhost. */
    public const SITE_TYPES = ['wordpress', 'php'];

    public function __construct(
        private PhpVersionManager $php,
        private WebServerManager $webServers,
    ) {}

    public function key(): string
    {
        return 'runtime';
    }

    public function field(): string
    {
        return 'php_version';
    }

    public function run(array $input): CheckResult
    {
        $problems = [];
        $type = (string) $input['site_type'];

        if (! in_array($type, self::SITE_TYPES, true)) {
            $problems[] = new Problem('site_type', 'site_type_unsupported', __('errors/migration.site_type_unsupported', ['type' => $type]));
        }

        if (($problem = $this->webServer((string) $input['web_server'])) !== null) {
            $problems[] = $problem;
        }

        if (($problem = $this->phpVersion((string) $input['php_version'])) !== null) {
            $problems[] = $problem;
        }

        return new CheckResult($this->key(), $problems);
    }

    private function webServer(string $source): ?Problem
    {
        try {
            $target = $this->webServers->driver()->name();
        } catch (UnsupportedWebServerException) {
            return Problem::checkFailed('web_server', 'web_server', 'web_server_unknown');
        }

        if ($target === $source) {
            return null;
        }

        return new Problem('web_server', 'web_server_different', __('errors/migration.web_server_different', [
            'target' => $this->label($target),
            'source' => $this->label($source),
        ]));
    }

    private function phpVersion(string $version): ?Problem
    {
        $installed = $this->php->versions();

        // Nothing detected means an unreadable stack, not "no PHP" (create lets that through; a
        // move must not).
        if ($installed === []) {
            return Problem::checkFailed('php_version', 'php', 'php_unreadable');
        }

        return in_array($version, $installed, true)
            ? null
            : new Problem('php_version', 'php_missing', __('errors/migration.php_missing', ['version' => $version]));
    }

    private function label(string $webServer): string
    {
        return (string) config("server.web_server_drivers.{$webServer}.label", $webServer);
    }
}
