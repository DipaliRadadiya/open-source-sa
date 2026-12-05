<?php

namespace App\Services\Server\WpCli;

use App\Models\Application;
use App\Services\Server\Capabilities\ServerCapabilities;
use App\Services\Server\Runtimes\PhpRuntime;
use App\Services\Server\ServerOps;

/**
 * wp-cli, the one binary every WordPress operation in the panel goes through.
 *
 * Not installed by `install.sh`: the first WordPress install fetches it, and the setup page
 * offers it through the same download, so the two cannot disagree on where it comes from or
 * where it lands.
 */
class WpCli
{
    /** The pretty-link structure `core install` picks when its probe succeeds (as on nginx). */
    public const PERMALINK_STRUCTURE = '/%year%/%monthnum%/%day%/%postname%/';

    /** @var list<string> */
    private const HTACCESS_WEB_SERVERS = ['apache', 'openlitespeed'];

    public function __construct(private ServerOps $serverOps) {}

    public function path(): string
    {
        return (string) config('server.installers.wordpress.wp_cli', '/usr/local/bin/wp');
    }

    /**
     * wp-cli for one site, run by that site's own PHP: `/usr/bin/php7.4
     * /usr/local/bin/wp`, or the LiteSpeed binary on OpenLiteSpeed.
     *
     * The phar's `#!/usr/bin/env php` shebang picks the server default, which need not be the
     * site's PHP version. A site with no version set keeps the shebang.
     *
     * @return list<string>
     */
    public function command(Application $application): array
    {
        if (blank($application->php_version)) {
            return [$this->path()];
        }

        return [app(PhpRuntime::class)->binaryPath((string) $application->php_version), $this->path()];
    }

    /**
     * Global arguments that tell WordPress mod_rewrite is there, on a web server that serves its
     * pretty links from `.htaccess` (Apache, OpenLiteSpeed); none on nginx, which needs no file.
     *
     * From the command line WordPress cannot see Apache's modules, so `got_mod_rewrite()` is false:
     * `rewrite flush --hard` then writes no `.htaccess`, and `core install` keeps `/index.php/`
     * links (its pretty-link probe fails while there is no `.htaccess` yet). Defining
     * `apache_get_modules()` before WordPress loads is what wp-cli's own `apache_modules` setting
     * does, without a config file the site user would have to be able to read.
     *
     * @return list<string>
     */
    public function htaccessArgs(): array
    {
        if (! in_array(app(ServerCapabilities::class)->webServer(), self::HTACCESS_WEB_SERVERS, true)) {
            return [];
        }

        return ["--exec=if (! function_exists('apache_get_modules')) { function apache_get_modules() { return ['mod_rewrite']; } }"];
    }

    /** Read from the box every time: anyone with root can remove it. */
    public function installed(): bool
    {
        return $this->serverOps->probe(['test', '-x', $this->path()], ['feature' => 'wp_cli', 'op' => 'check'])->ok;
    }

    /**
     * Download, then make executable. https only, redirects included, and
     * `--fail` so an error page is never written over the binary.
     *
     * @return array<int, array<int, string>>
     */
    public function installCommands(): array
    {
        return [
            [
                'curl', '--fail', '--location', '--silent', '--show-error',
                '--proto', '=https', '--proto-redir', '=https',
                '--output', $this->path(),
                (string) config('server.installers.wordpress.wp_cli_url'),
            ],
            ['chmod', '0755', $this->path()],
        ];
    }
}
