<?php

namespace App\Services\Server\Migrations;

use App\Models\Application;
use App\Services\Server\ServerOps;
use App\Services\Server\WebServers\OlsVhostLayout;
use App\Services\Server\WebServers\SharedConfigFile;
use App\Services\Server\WebServers\VhostParser;
use App\Services\Server\WebServers\WebServerManager;

/**
 * The hostnames this server's web server already answers to in configs the panel did not write.
 *
 * `application_domains` knows only what the panel made. A vhost added by hand (or left behind by
 * another panel) still claims its names, and a second vhost on the same name means the web server
 * serves whichever it reads first. Read the way Server Sync reads a vhost ({@see VhostParser}),
 * from the same directories it lists, so the two cannot disagree about what a file claims.
 *
 * Skipped: files of sites the panel tracks (their names are in its table already) and the panel's
 * own shared files (first line {@see SharedConfigFile::MARKER}).
 */
class ForeignVhostDomains
{
    public function __construct(
        private ServerOps $serverOps,
        private WebServerManager $webServers,
        private VhostParser $parser,
        private OlsVhostLayout $olsLayout,
    ) {}

    /**
     * Hostname => the config file claiming it; null when a directory or a file could not be read,
     * which the caller must report rather than read as "nothing there".
     *
     * @return array<string, string>|null
     */
    public function map(): ?array
    {
        $listing = $this->listing($this->webServers->driver()->name());

        if ($listing === null) {
            return null;
        }

        $tracked = Application::query()->pluck('slug')->filter()->map(fn ($slug) => strtolower((string) $slug))->all();
        $claims = [];

        foreach ($listing as $path) {
            $path = trim($path);

            if ($path === '' || in_array(strtolower($this->vhostName($path)), $tracked, true)) {
                continue;
            }

            $contents = $this->serverOps->run(
                ['cat', $path],
                ['feature' => 'migration', 'op' => 'preflight_read_vhost'],
                timeout: 30,
            );

            if (! $contents->answered) {
                return null;
            }

            if (str_starts_with(ltrim($contents->output()), SharedConfigFile::MARKER)) {
                continue;
            }

            foreach ($this->parser->parse($contents->output())['domains'] as $domain) {
                // nginx allows a quoted name: `server_name "shop.example.com";`.
                $claims[trim($domain, '"\'')] ??= $path;
            }
        }

        return $claims;
    }

    /**
     * Every vhost file, enabled or not: a disabled one is a single symlink away from serving the
     * name again, and reporting it costs the user one look. Null when a directory could not be
     * read.
     *
     * @return list<string>|null
     */
    private function listing(string $driver): ?array
    {
        if ($driver === 'openlitespeed') {
            // <root>/<site>/<vhost file>, exactly two levels (deeper is the per-site logs).
            $result = $this->serverOps->run(
                array_merge(
                    ['find', '-H', $this->olsLayout->root(), '-mindepth', '2', '-maxdepth', '2', '-type', 'f', '('],
                    $this->olsLayout->nameTests(),
                    [')'],
                ),
                ['feature' => 'migration', 'op' => 'preflight_list_vhosts'],
                timeout: 30,
            );

            return $result->answered ? self::lines($result->output()) : null;
        }

        $available = rtrim((string) config("server.web_server_drivers.{$driver}.sites_available_dir"), '/');
        $base = dirname($available);

        // Also what was dropped straight into sites-enabled (or nginx's conf.d / Apache's
        // conf-enabled) by hand: live config the panel never wrote, as a file or as a link to one
        // kept elsewhere (`-xtype f`). The panel's own links there point into sites-available and
        // are skipped as tracked sites. One find per directory: an optional one that does not
        // exist is empty, not unknown, and must not hide what the others list.
        $optional = $driver === 'apache' ? [$base.'/sites-enabled', $base.'/conf-enabled'] : [$base.'/sites-enabled', $base.'/conf.d'];
        $paths = [];

        foreach ([$available, ...$optional] as $directory) {
            $result = $this->serverOps->run(
                ['find', '-H', $directory, '-maxdepth', '1', '-xtype', 'f'],
                ['feature' => 'migration', 'op' => 'preflight_list_vhosts'],
                timeout: 30,
                expectedExitCodes: [1],
            );

            if ($result->answered) {
                array_push($paths, ...self::lines($result->output()));

                continue;
            }

            $missing = $directory !== $available
                && $result->exitCode() === 1
                && preg_match('#^find: \\S{0,3}'.preg_quote($directory, '#').'\\S{0,3}: No such file or directory$#', trim($result->errorOutput())) === 1;

            if (! $missing) {
                return null;
            }
        }

        return array_values(array_unique($paths));
    }

    /** @return list<string> */
    private static function lines(string $output): array
    {
        return array_values(array_filter(array_map('trim', preg_split('/\r?\n/', trim($output)) ?: []), fn (string $line) => $line !== ''));
    }

    /** The site a file belongs to: the file on nginx/Apache, its directory on OpenLiteSpeed. */
    private function vhostName(string $path): string
    {
        if (in_array(basename($path), OlsVhostLayout::FILENAMES, true)) {
            return basename(dirname($path));
        }

        return preg_replace('/(-le-ssl)?\.conf$/', '', basename($path)) ?? basename($path);
    }
}
