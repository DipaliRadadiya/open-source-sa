<?php

use App\Models\Application;
use App\Models\ServerCapability;
use App\Models\SystemUser;
use App\Services\Server\Applications\Installers\WordPressInstaller;
use App\Services\Server\WpCli\WpCli;
use Illuminate\Support\Facades\Process;

/*
 * RC-48 (2026-12-05): a one-click WordPress on Apache came out with `/index.php/2026/12/04/post/`
 * links and no `.htaccess`, so `/hello-world/` was a 404. `wp core install` probes for pretty
 * links before any `.htaccess` exists, which fails on Apache (and OpenLiteSpeed, which also
 * serves WordPress from `.htaccess`) but succeeds on nginx, whose try_files needs no file.
 */

beforeEach(function () {
    $this->su = SystemUser::create(['username' => 'deploy', 'home_path' => '/home/deploy', 'shell' => '/bin/bash', 'sudo' => false]);
});

function permalinkServer(string $webServer): void
{
    ServerCapability::create([
        'stack' => $webServer === 'nginx' ? 'lemp' : ($webServer === 'apache' ? 'lamp' : 'ols'),
        'web_server' => $webServer,
        'capabilities' => ['php' => true, 'node' => false],
        'source' => 'installer', 'verified_at' => now(),
    ]);
}

function permalinkSite(): Application
{
    return Application::forceCreate([
        'system_user_id' => test()->su->id,
        'name' => 'Blog', 'slug' => 'blog', 'domain' => 'blog.example.com',
        'site_type' => 'wordpress', 'serving_profile' => 'php', 'php_version' => '8.4',
        'web_root' => '/', 'status' => 'pending',
        'settings' => ['site_title' => 'Blog', 'admin_user' => 'admin', 'admin_email' => 'a@example.com'],
        'install_secrets' => ['admin_password' => 'the-admin-password'],
    ]);
}

/** @return list<array<int, string>> every command the install ran */
function installRecording(?callable $result = null): array
{
    $ran = [];
    Process::fake(function ($process) use (&$ran, $result) {
        $ran[] = (array) $process->command;

        return $result ? $result((array) $process->command) : Process::result();
    });

    app(WordPressInstaller::class)->install(permalinkSite(), '/home/deploy/blog/public_html', [
        'database' => 'blog', 'db_user' => 'blog', 'db_password' => 'db-secret', 'host' => '127.0.0.1',
    ]);

    return $ran;
}

function isPermalinkCommand(array $command): bool
{
    return in_array('rewrite', $command, true) && in_array('structure', $command, true);
}

it('sets pretty links and writes .htaccess after the install on a web server that reads .htaccess', function (string $webServer) {
    permalinkServer($webServer);

    $ran = installRecording();
    $install = collect($ran)->search(fn (array $c) => in_array('core', $c, true) && in_array('install', $c, true));
    $permalinks = collect($ran)->search(fn (array $c) => isPermalinkCommand($c));

    expect($permalinks)->not->toBeFalse()
        ->and($permalinks)->toBeGreaterThan($install);

    $command = $ran[$permalinks];

    // As the site user, so `.htaccess` is the site's own file.
    expect(array_slice($command, 0, 4))->toBe(['runuser', '-u', 'deploy', '--'])
        ->and($command)->toContain(WpCli::PERMALINK_STRUCTURE)
        ->and($command)->toContain('--hard')
        ->and($command)->toContain('--path=/home/deploy/blog/public_html')
        // Without the hint WordPress cannot see mod_rewrite and `--hard` writes no file.
        ->and(implode(' ', $command))->toContain("function apache_get_modules() { return ['mod_rewrite']; }");
})->with(['apache', 'openlitespeed']);

it('leaves nginx alone: its links are already pretty and it reads no .htaccess', function () {
    permalinkServer('nginx');

    expect(collect(installRecording())->contains(fn (array $c) => isPermalinkCommand($c)))->toBeFalse();
});

it('finishes the install when setting the links fails', function () {
    permalinkServer('apache');

    $ran = installRecording(fn (array $c) => isPermalinkCommand($c)
        ? Process::result(exitCode: 1, errorOutput: 'Error: could not write .htaccess')
        : Process::result());

    // No exception above, and the attempt was made.
    expect(collect($ran)->contains(fn (array $c) => isPermalinkCommand($c)))->toBeTrue();
});

it('hints mod_rewrite only on Apache and OpenLiteSpeed', function (?string $webServer, bool $hinted) {
    if ($webServer !== null) {
        permalinkServer($webServer);
    }

    expect(app(WpCli::class)->htaccessArgs() !== [])->toBe($hinted);
})->with([
    'apache' => ['apache', true],
    'openlitespeed' => ['openlitespeed', true],
    'nginx' => ['nginx', false],
    'mern' => ['mern', false],
]);
