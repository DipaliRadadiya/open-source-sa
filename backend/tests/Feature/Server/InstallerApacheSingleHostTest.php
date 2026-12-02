<?php

/*
 * The panel on one name behind Apache: /api goes to Laravel, everything else to Next.
 *
 * Found on a fresh LAMP server: Laravel's .htaccess rewrites /api/... to /index.php, and Apache
 * matches the rewritten path against the proxy again. /index.php is not under /api, so it went to
 * Next, which calls /api back through Apache, and every request looped until it timed out.
 */

/** The site file write_apache_panel_site() writes, for one name or two. */
function apachePanelSite(bool $singleHost): string
{
    $dir = sys_get_temp_dir().'/sv-oss-apache-'.getmypid().'-'.bin2hex(random_bytes(3));
    mkdir($dir, 0700, true);

    $fn = str_replace('/etc/apache2/sites-available/', $dir.'/', installerFn('write_apache_panel_site'));
    $script = 'set -euo pipefail
        '.$fn.'
        PANEL_SLUG=panel; PANEL_HOST=panel.example.com; API_HOST=api.example.com
        APP_DIR=/var/www/panel; FRONTEND_PORT=3100; SINGLE_HOST='.($singleHost ? 1 : 0).'
        write_apache_panel_site';

    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
    expect($code)->toBe(0, implode("\n", $out));

    $site = (string) file_get_contents($dir.'/panel.conf');
    exec('rm -rf '.escapeshellarg($dir));

    return $site;
}

it('keeps Laravel\'s front controller out of the Next proxy on one name', function () {
    $site = apachePanelSite(singleHost: true);

    expect($site)->toContain("<Location /index.php>\n        ProxyPass !\n    </Location>")
        ->toContain("<Location /api>\n        ProxyPass !")
        ->toContain("<Location /sanctum>\n        ProxyPass !");

    // Before the catch-all, like the others: a Location written after `ProxyPass /` still
    // applies, but keeping the exclusions together is what the next reader checks.
    expect(strpos($site, '<Location /index.php>'))->toBeLessThan(strpos($site, 'ProxyPass / http://127.0.0.1:3100/'));
});

it('needs no exclusion with two names: the API has a vhost of its own', function () {
    $site = apachePanelSite(singleHost: false);

    expect($site)->not->toContain('<Location /index.php>')
        ->toContain('ServerName api.example.com')
        ->toContain('ServerName panel.example.com');
});
