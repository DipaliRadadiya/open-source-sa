<?php

namespace App\Services\Panel;

/**
 * The panel's own nginx traffic in a log file of its own.
 *
 * Servers installed before install.sh wrote `access_log` into the panel's location snippets sent
 * every request to the panel (its screens' API calls, Central's) to /var/log/nginx/access.log,
 * which the Logs screen shows as the sites' access log. The line goes in the snippets because
 * every panel server block includes them, port 80 and 443 alike, certbot's edits included.
 */
class NginxAccessLog
{
    public function slug(): string
    {
        return (string) config('panel_update.slug', 'panel');
    }

    public function snippetDir(): string
    {
        return rtrim((string) config('panel_update.nginx_snippet_dir', '/etc/nginx/snippets'), '/');
    }

    public function apiSnippet(): string
    {
        return $this->snippetDir().'/'.$this->slug().'-api.conf';
    }

    public function webSnippet(): string
    {
        return $this->snippetDir().'/'.$this->slug().'-web.conf';
    }

    /** The panel's port-80 site, which says whether it runs on one hostname or two. */
    public function siteConfig(): string
    {
        return rtrim((string) config('panel_update.nginx_sites_dir', '/etc/nginx/sites-available'), '/').'/'.$this->slug().'.conf';
    }

    public function line(): string
    {
        return 'access_log /var/log/nginx/'.$this->slug().'-access.log;';
    }

    /**
     * A snippet with the line, or null when it already logs somewhere of its own.
     *
     * Any `access_log` at the top of the snippet counts, not only this path: one an operator set
     * (or `off`) is theirs. Location-level ones (`access_log off;` for static assets) are indented
     * and do not count.
     */
    public function desired(string $snippet): ?string
    {
        if (preg_match('/^access_log\s/m', $snippet) === 1) {
            return null;
        }

        $lines = explode("\n", $snippet);
        // After the "Managed by" header when there is one, so the file still opens with it.
        $at = str_starts_with($lines[0] ?? '', '#') ? 1 : 0;
        array_splice($lines, $at, 0, [$this->line(), '']);

        return implode("\n", $lines);
    }

    /**
     * One hostname: a single server block includes both snippets, so only the API one may carry
     * the line, or every request would be logged twice.
     */
    public static function singleHost(string $siteConfig): bool
    {
        return preg_match_all('/^server\s*\{/m', $siteConfig) <= 1;
    }
}
