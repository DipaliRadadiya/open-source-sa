<?php

use App\Models\PanelUpdate;
use App\Models\ServerCapability;
use App\Services\Panel\PanelLayout;
use App\Services\Panel\PanelPhpBinary;
use App\Services\Panel\PanelReleases;
use App\Services\Panel\ReleaseUpdateScript;
use App\Services\Panel\UpdateScript;
use App\Services\Server\Capabilities\ServerCapabilities;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;

/*
 * RC-44: on a stack that hosts no PHP sites the distro PHP-FPM ran its default pool for nothing.
 * install.sh now stops it there; panel:idle-php-fpm does the same on servers installed before.
 */
beforeEach(function () {
    $this->phpDir = sys_get_temp_dir().'/idle-fpm-'.uniqid();
    File::ensureDirectoryExists($this->phpDir.'/8.4/fpm');
    config(['server.php_dir' => $this->phpDir]);
    ServerCapability::query()->delete();
});

afterEach(fn () => File::deleteDirectory($this->phpDir));

/** systemctl answering "running and enabled" (or not) for every unit. */
function fakeFpmUnit(bool $running, bool $enabled): void
{
    Process::fake(fn ($p) => match ($p->command[1] ?? null) {
        'is-active' => Process::result(exitCode: $running ? 0 : 3),
        'is-enabled' => Process::result(exitCode: $enabled ? 0 : 1),
        default => Process::result(),
    });
}

it('stops and disables it on a stack that hosts no PHP sites', function (string $stack) {
    app(ServerCapabilities::class)->recordStack($stack);
    fakeFpmUnit(running: true, enabled: true);

    $this->artisan('panel:idle-php-fpm')->expectsOutputToContain('Stopped and disabled php8.4-fpm')->assertSuccessful();

    Process::assertRan(fn ($p) => $p->command === ['systemctl', 'disable', '--now', 'php8.4-fpm']);
})->with(['mern', 'docker']);

it('leaves it alone on a stack that hosts PHP sites', function () {
    app(ServerCapabilities::class)->recordStack('lemp');
    fakeFpmUnit(running: true, enabled: true);

    $this->artisan('panel:idle-php-fpm')->expectsOutputToContain('stays as it is')->assertSuccessful();

    Process::assertNotRan(fn ($p) => ($p->command[1] ?? null) === 'disable');
});

it('does nothing when it is already stopped and disabled', function () {
    app(ServerCapabilities::class)->recordStack('mern');
    fakeFpmUnit(running: false, enabled: false);

    $this->artisan('panel:idle-php-fpm')->expectsOutputToContain('already stopped')->assertSuccessful();

    Process::assertNotRan(fn ($p) => ($p->command[1] ?? null) === 'disable');
});

it('is stopped by install.sh on MERN and Docker, and kept running elsewhere', function () {
    $install = (string) file_get_contents(base_path('../install.sh'));

    expect($install)->toContain('if [[ "$STACK" == "mern" || "$STACK" == "docker" ]]; then')
        ->and($install)->toContain('run systemctl disable --now "php${PHP_VERSION}-fpm"');
});

it('reaches existing servers through both updaters, without failing the update', function () {
    $script = app(UpdateScript::class)->render(new PanelUpdate(['id' => 1, 'from_commit' => str_repeat('a', 40)]), '1.0.17');
    $layout = new PanelLayout('/var/www/panel/current/backend');
    $release = (new ReleaseUpdateScript($layout, new PanelReleases($layout), new PanelPhpBinary))
        ->render(new PanelUpdate(['id' => 1, 'from_commit' => str_repeat('a', 40)]), '1.0.2');

    foreach ([$script, $release] as $rendered) {
        $line = collect(explode("\n", $rendered))->first(fn (string $l) => str_contains($l, 'panel:idle-php-fpm'));
        expect($line)->toContain('|| echo "WARNING');
    }
    expect($script)->toContain('note configure_idle_php_fpm');
});
