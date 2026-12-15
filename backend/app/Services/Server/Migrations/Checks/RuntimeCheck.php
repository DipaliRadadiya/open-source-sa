<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\Problem;
use App\Services\Server\Php\PhpVersionManager;

/**
 * Can this server run the site as it runs on the source: a site type the move supports and the
 * site's PHP version installed. The web server pair is {@see WebServerCheck}'s question.
 */
class RuntimeCheck implements MigrationCheck
{
    /** What phase 1 can move: the files, one MySQL/MariaDB database and a PHP vhost. */
    public const SITE_TYPES = ['wordpress', 'php'];

    public function __construct(private PhpVersionManager $php) {}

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

        if (($problem = $this->phpVersion((string) $input['php_version'])) !== null) {
            $problems[] = $problem;
        }

        return new CheckResult($this->key(), $problems);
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
}
