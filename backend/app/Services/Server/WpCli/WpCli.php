<?php

namespace App\Services\Server\WpCli;

use App\Models\Application;
use App\Services\Server\Capabilities\ServerCapabilities;
use App\Services\Server\ManagedFile;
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

    /** Whether this server's web server serves WordPress's pretty links from `.htaccess`. */
    public function servesFromHtaccess(): bool
    {
        return in_array(app(ServerCapabilities::class)->webServer(), self::HTACCESS_WEB_SERVERS, true);
    }

    /**
     * Command prefix that lets wp-cli write WordPress's `.htaccess`, on a web server that serves
     * pretty links from it (Apache, OpenLiteSpeed); empty on nginx, which needs no file.
     *
     * From the command line WordPress cannot see Apache's modules: `core install` keeps
     * `/index.php/` links (its pretty-link probe fails while there is no `.htaccess` yet) and
     * `rewrite flush --hard` writes nothing ("requires special configuration"). wp-cli only
     * believes its own `apache_modules` setting, which exists solely as a config-file key: no
     * flag, and defining `apache_get_modules()` via `--exec` was measured not to work, nor was
     * `/dev/stdin` as the config path. So the panel keeps one root-owned, world-readable file
     * holding just that key, rewritten before each use (anyone with root can remove it), and
     * points this one command at it. Empty when the file cannot be written: the caller still
     * sets the structure, only the `.htaccess` is missing.
     *
     * @return list<string> e.g. `['env', 'WP_CLI_CONFIG_PATH=/usr/local/etc/panel-wp-cli-htaccess.yml']`
     */
    public function htaccessPrefix(): array
    {
        if (! $this->servesFromHtaccess()) {
            return [];
        }

        $path = (string) config('server.installers.wordpress.wp_cli_htaccess_config');

        $written = app(ManagedFile::class)->put($path, "apache_modules:\n  - mod_rewrite\n", ['feature' => 'wp_cli', 'op' => 'htaccess_config']);

        return $written->ok ? ['env', 'WP_CLI_CONFIG_PATH='.$path] : [];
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
