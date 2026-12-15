<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\MigrationWebServer;
use App\Services\Server\Migrations\Problem;

/**
 * Can the site move from the source's web server to this one ({@see MigrationWebServer::pair()}):
 *  - same, or Apache ↔ OpenLiteSpeed: `ok` (the detail says both read `.htaccess`);
 *  - Nginx ↔ Apache/OpenLiteSpeed: `needs_confirmation`, with what changes, named from the
 *    source's facts (`.htaccess` files with rules of their own, a hand-edited vhost). Creating the
 *    migration then needs `confirm_web_server_change: true` ({@see MigrationPreflight::run()});
 *  - a MERN or Docker server at either end: `web_server_different`, as before.
 */
class WebServerCheck implements MigrationCheck
{
    public function __construct(private MigrationWebServer $moves) {}

    public function key(): string
    {
        return 'web_server';
    }

    public function field(): string
    {
        return 'web_server';
    }

    public function run(array $input): CheckResult
    {
        $source = (string) $input['web_server'];
        $target = $this->moves->target();

        if ($target === null) {
            return new CheckResult($this->key(), [Problem::checkFailed('web_server', 'web_server', 'web_server_unknown')]);
        }

        $sourceStack = isset($input['stack']) ? (string) $input['stack'] : null;
        $targetStack = $this->moves->targetStack();
        $pair = MigrationWebServer::pair($source, $target, $sourceStack, $targetStack);

        if ($pair === MigrationWebServer::BLOCKED) {
            return new CheckResult($this->key(), [new Problem('web_server', 'web_server_different', __('errors/migration.web_server_different', [
                'target' => $this->label($target, $targetStack),
                'source' => $this->label($source, $sourceStack),
            ]))]);
        }

        $detail = implode(' ', MigrationWebServer::consequences($pair, $source, $target, $input));

        return new CheckResult(
            $this->key(),
            detail: $detail === '' ? null : $detail,
            needsConfirmation: $pair === MigrationWebServer::NEEDS_CONFIRMATION,
        );
    }

    /** `Nginx`, or `Nginx (MERN)` for a stack that hosts no PHP site. */
    private function label(string $webServer, ?string $stack): string
    {
        $label = MigrationWebServer::label($webServer);

        return in_array($stack, MigrationWebServer::NO_PHP_STACKS, true) ? $label.' ('.($stack === 'docker' ? 'Docker' : 'MERN').')' : $label;
    }
}
