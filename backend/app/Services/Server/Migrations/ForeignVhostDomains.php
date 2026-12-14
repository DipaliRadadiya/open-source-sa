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
        $listing = $this->serverOps->run(
            $this->listCommand($this->webServers->driver()->name()),
            ['feature' => 'migration', 'op' => 'preflight_list_vhosts'],
            timeout: 30,
        );

        if (! $listing->answered) {
            return null;
        }

        $tracked = Application::query()->pluck('slug')->filter()->map(fn ($slug) => strtolower((string) $slug))->all();
        $claims = [];

        foreach (preg_split('/\r?\n/', trim($listing->output())) ?: [] as $path) {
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
                $claims[$domain] ??= $path;
            }
        }

        return $claims;
    }

    /**
     * Every vhost file, enabled or not: a disabled one is a single symlink away from serving the
     * name again, and reporting it costs the user one look.
     *
     * @return array<int, string>
     */
    private function listCommand(string $driver): array
    {
        if ($driver === 'openlitespeed') {
            // <root>/<site>/<vhost file>, exactly two levels (deeper is the per-site logs).
            return array_merge(
                ['find', '-H', $this->olsLayout->root(), '-mindepth', '2', '-maxdepth', '2', '-type', 'f', '('],
                $this->olsLayout->nameTests(),
                [')'],
            );
        }

        $available = rtrim((string) config("server.web_server_drivers.{$driver}.sites_available_dir"), '/');
        $base = dirname($available);

        // Also what was dropped straight into sites-enabled (or nginx's conf.d / Apache's
        // conf-enabled) by hand: live config the panel never wrote. The panel's own entries there
        // are symlinks into sites-available, which `-type f` skips. A directory that does not exist
        // only makes find exit 1; the others are still listed (`answered` stays true).
        $extra = $driver === 'apache' ? [$base.'/sites-enabled', $base.'/conf-enabled'] : [$base.'/sites-enabled', $base.'/conf.d'];

        return ['find', '-H', $available, ...$extra, '-maxdepth', '1', '-type', 'f'];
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
