<?php

use App\Models\PanelUpdate;
use App\Services\Panel\PanelLayout;
use App\Services\Panel\PanelPhpBinary;
use App\Services\Panel\PanelReleases;
use App\Services\Panel\ReleaseUpdateScript;
use App\Services\Panel\UpdateRestarts;
use App\Services\Panel\UpdateScript;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;

/*
 * Ubuntu's updates restarted PHP-FPM and the web server after every package (panel-fpm 20 times in
 * five minutes on a fresh server, each a moment of 502s). needrestart now leaves them alone and one
 * refresh runs when apt is done: PHP-FPM is reloaded gently, a web server restarted once.
 */

beforeEach(function () {
    $this->root = sys_get_temp_dir().'/update-restarts-'.uniqid();
    foreach (['/usr/local/sbin', '/etc/systemd/system', '/etc/apt/apt.conf.d', '/etc/needrestart/conf.d', '/etc/php/8.4/fpm'] as $dir) {
        File::ensureDirectoryExists($this->root.$dir);
    }
    config(['panel_update.update_restarts_root' => $this->root, 'panel_update.slug' => 'panel', 'panel_update.php_version' => '8.4']);
});

afterEach(fn () => File::deleteDirectory($this->root));

/** Installer functions under bash, as InstallerOverlapTest runs them. */
function restartsInstallerRun(string $body, string ...$functions): array
{
    $script = 'set -Eeuo pipefail
        '.installerFunctions(...$functions).'
        ok() { echo "ok: $*"; }; warn() { echo "warn: $*"; }
        '.$body;

    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);

    return ['code' => $code, 'out' => implode("\n", $out)];
}

/** Run bash with fake commands on PATH; returns [exit code, output]. */
function runWithFakes(string $script, array $fakes, array $env = []): array
{
    $bin = sys_get_temp_dir().'/update-restarts-bin-'.uniqid();
    File::ensureDirectoryExists($bin);
    foreach ($fakes as $name => $body) {
        File::put("{$bin}/{$name}", "#!/bin/bash\n{$body}\n");
        chmod("{$bin}/{$name}", 0755);
    }

    $envLine = implode(' ', array_map(fn ($k, $v) => $k.'='.escapeshellarg($v), array_keys($env), $env));
    exec('env -i PATH='.escapeshellarg($bin.':/usr/bin:/bin').' '.$envLine.' bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
    File::deleteDirectory($bin);

    return [$code, implode("\n", $out)];
}

it('writes exactly the files the installer writes', function () {
    $dir = $this->root.'/installer';
    File::ensureDirectoryExists($dir.'/conf.d');
    foreach (['/usr/local/sbin', '/etc/systemd/system', '/etc/apt/apt.conf.d'] as $sub) {
        File::ensureDirectoryExists($dir.$sub);
    }

    $run = restartsInstallerRun('PANEL_SLUG=panel
        keep_web_from_needrestart '.escapeshellarg($dir.'/conf.d').'
        install_apply_updates '.escapeshellarg($dir), 'keep_web_from_needrestart', 'install_apply_updates');

    expect($run['code'])->toBe(0, $run['out'])
        ->and(file_get_contents($dir.'/conf.d/panel-web.conf'))->toBe(UpdateRestarts::needrestartConf('panel'))
        ->and(file_get_contents($dir.'/usr/local/sbin/panel-apply-updates'))->toBe(UpdateRestarts::script('panel'))
        ->and(file_get_contents($dir.'/etc/systemd/system/panel-apply-updates.service'))->toBe(UpdateRestarts::unit('panel'))
        ->and(file_get_contents($dir.'/etc/apt/apt.conf.d/99panel-apply-updates'))->toBe(UpdateRestarts::aptHook('panel'))
        ->and(fileperms($dir.'/usr/local/sbin/panel-apply-updates') & 0777)->toBe(0755);
});

it('writes no needrestart exception on a server without needrestart', function () {
    $run = restartsInstallerRun('PANEL_SLUG=panel; keep_web_from_needrestart /nonexistent; echo "RC=$?"', 'keep_web_from_needrestart');

    expect($run['out'])->toBe('RC=0');
});

it('installs it with the services, and gives the panel master a reload grace', function () {
    // The first update run on a new server read apt's hooks before this one existed.
    expect(installerFn('install_services'))->toContain('run systemctl start --no-block "${PANEL_SLUG}-apply-updates.service"');
    expect(installerFn('install_services'))->toContain('keep_web_from_needrestart')
        ->and(installerFn('install_services'))->toContain('install_apply_updates')
        ->and(installerFn('write_panel_fpm_master'))->toContain("[global]\nprocess_control_timeout = 30s\n");
});

it('makes needrestart skip PHP-FPM, the web server and its own apply-updates helper, and nothing else', function () {
    $file = $this->root.'/nr.conf';
    File::put($file, UpdateRestarts::needrestartConf('panel'));

    // needrestart reads its conf.d with Perl `do`, then matches each unit against every key.
    $perl = 'our %nrconf; do $ARGV[0]; die $@ if $@; '
        .'for my $u (@ARGV[1..$#ARGV]) { my $skip = grep { $u =~ /$_/ && !$nrconf{override_rc}{$_} } keys %{$nrconf{override_rc}}; print "$u=", ($skip ? "skip" : "restart"), "\n" }';
    exec('perl -e '.escapeshellarg($perl).' '.escapeshellarg($file).' panel-fpm.service php8.4-fpm.service php8.3-fpm.service nginx.service apache2.service lshttpd.service panel-apply-updates.service redis-server.service ssh.service panel-fpmx.service otherpanel-fpm.service otherpanel-apply-updates.service 2>&1', $out, $code);

    expect($code)->toBe(0, implode("\n", $out))
        ->and($out)->toBe([
            'panel-fpm.service=skip', 'php8.4-fpm.service=skip', 'php8.3-fpm.service=skip',
            'nginx.service=skip', 'apache2.service=skip', 'lshttpd.service=skip', 'panel-apply-updates.service=skip',
            'redis-server.service=restart', 'ssh.service=restart', 'panel-fpmx.service=restart', 'otherpanel-fpm.service=restart',
            'otherpanel-apply-updates.service=restart',
        ]);
});

it('reloads PHP-FPM, restarts a web server once, and leaves other services to needrestart', function () {
    [$code, $out] = runWithFakes(UpdateRestarts::script('panel'), [
        'sleep' => 'exit 0',
        'pgrep' => 'exit 1',
        'needrestart' => 'printf "NEEDRESTART-VER: 3.6\nNEEDRESTART-SVC: panel-fpm.service\nNEEDRESTART-SVC: php8.4-fpm.service\nNEEDRESTART-SVC: nginx.service\nNEEDRESTART-SVC: redis-server.service\n"',
        'systemctl' => 'echo "systemctl $*" >&2',
    ]);

    expect($code)->toBe(0)
        ->and($out)->toContain('systemctl reload panel-fpm.service')
        ->and($out)->toContain('systemctl reload php8.4-fpm.service')
        ->and($out)->toContain('systemctl restart nginx.service')
        ->and($out)->not->toContain('restart panel-fpm.service')
        ->and($out)->not->toContain('redis-server');
});

it('restarts PHP-FPM when the gentle reload fails, so the fix still lands', function () {
    [, $out] = runWithFakes(UpdateRestarts::script('panel'), [
        'sleep' => 'exit 0',
        'pgrep' => 'exit 1',
        'needrestart' => 'echo "NEEDRESTART-SVC: php8.4-fpm.service"',
        'systemctl' => 'echo "systemctl $*" >&2; [ "$1" = reload ] && exit 1; exit 0',
    ]);

    expect($out)->toContain('systemctl restart php8.4-fpm.service')
        ->and($out)->toContain('restarted php8.4-fpm.service (reload failed)');
});

it('waits while apt is still busy', function () {
    // Busy for the first two checks, then quiet: three more checks before it acts.
    [, $out] = runWithFakes(UpdateRestarts::script('panel'), [
        'sleep' => 'echo slept >&2',
        'pgrep' => '[ "$1" = -x ] || exit 1; n=$(cat /tmp/ur-pgrep-$PPID 2>/dev/null || echo 0); n=$((n+1)); echo $n > /tmp/ur-pgrep-$PPID; [ "$n" -le 2 ] && exit 0; exit 1',
        'needrestart' => 'echo "NEEDRESTART-SVC: panel-fpm.service"',
        'systemctl' => 'echo "systemctl $*" >&2',
    ]);
    exec('rm -f /tmp/ur-pgrep-*');

    expect(substr_count($out, 'slept'))->toBeGreaterThanOrEqual(4)
        ->and($out)->toContain('systemctl reload panel-fpm.service');
});

it('starts the refresh after apt, except during the installer\'s own apt runs', function () {
    // Read back by apt itself: its config strings cannot escape a double quote.
    $hook = $this->root.'/hook';
    File::put($hook, UpdateRestarts::aptHook('panel'));
    exec('apt-config -c '.escapeshellarg($hook).' dump DPkg::Post-Invoke 2>&1', $dump, $code);
    $line = collect($dump)->first(fn (string $l) => str_contains($l, 'apply-updates'));
    expect($code)->toBe(0)->and($line)->not->toBeNull();
    preg_match('/^DPkg::Post-Invoke:: "(.*)";$/', $line, $m);
    $command = $m[1];
    expect($command)->toBe('if [ -z ${NEEDRESTART_SUSPEND:+x} ] && [ -d /run/systemd/system ]; then systemctl start --no-block panel-apply-updates.service >/dev/null 2>&1 || true; fi');
    // The hook silences systemctl, so the fake writes down what it was asked.
    $log = $this->root.'/systemctl.log';
    $fakes = ['systemctl' => 'echo "systemctl $*" >> '.escapeshellarg($log)];

    runWithFakes($command, $fakes, ['NEEDRESTART_SUSPEND' => '1']);
    expect(file_exists($log))->toBeFalse();

    runWithFakes($command, $fakes);
    expect(is_dir('/run/systemd/system'))->toBeTrue()
        ->and(file_get_contents($log))->toBe("systemctl start --no-block panel-apply-updates.service\n");
});

it('writes the files on an older server, then has nothing left to do', function () {
    $master = $this->root.'/etc/php/8.4/fpm/php-fpm-panel.conf';
    File::put($master, "[global]\npid = /run/php/php8.4-fpm-panel.pid\ninclude = /etc/panel/fpm/*.conf\n");
    Process::fake();

    $this->artisan('panel:update-restarts')->assertSuccessful();

    expect(file_get_contents($this->root.'/etc/needrestart/conf.d/panel-web.conf'))->toBe(UpdateRestarts::needrestartConf('panel'))
        ->and(file_get_contents($this->root.'/usr/local/sbin/panel-apply-updates'))->toBe(UpdateRestarts::script('panel'))
        ->and(fileperms($this->root.'/usr/local/sbin/panel-apply-updates') & 0777)->toBe(0755)
        ->and(file_get_contents($this->root.'/etc/systemd/system/panel-apply-updates.service'))->toBe(UpdateRestarts::unit('panel'))
        ->and(file_get_contents($this->root.'/etc/apt/apt.conf.d/99panel-apply-updates'))->toBe(UpdateRestarts::aptHook('panel'))
        ->and(file_get_contents($master))->toBe("[global]\nprocess_control_timeout = 30s\npid = /run/php/php8.4-fpm-panel.pid\ninclude = /etc/panel/fpm/*.conf\n");
    Process::assertRan(fn ($p) => $p->command === ['systemctl', 'daemon-reload']);
    // An apt run already going never loaded the new hook: the refresh is started once right away.
    Process::assertRan(fn ($p) => $p->command === ['systemctl', 'start', '--no-block', 'panel-apply-updates.service']);

    $this->artisan('panel:update-restarts')
        ->expectsOutputToContain('already refreshed once')
        ->assertSuccessful();
    // Still the one daemon-reload and refresh from the first run.
    Process::assertRanTimes(fn ($p) => $p->command === ['systemctl', 'daemon-reload'], 1);
    Process::assertRanTimes(fn ($p) => ($p->command[1] ?? null) === 'start', 1);
});

it('leaves a master that already has a grace as it is', function () {
    expect(UpdateRestarts::masterWithGrace("[global]\nprocess_control_timeout = 10s\n"))->toBeNull()
        ->and(UpdateRestarts::masterWithGrace("pid = x\n"))->toBeNull();
});

it('skips the needrestart exception where needrestart is not installed', function () {
    File::deleteDirectory($this->root.'/etc/needrestart');
    Process::fake();

    $this->artisan('panel:update-restarts')->assertSuccessful();

    expect(file_exists($this->root.'/etc/needrestart/conf.d/panel-web.conf'))->toBeFalse()
        ->and(file_exists($this->root.'/usr/local/sbin/panel-apply-updates'))->toBeTrue();
});

it('changes nothing on a dry run', function () {
    Process::fake();

    $this->artisan('panel:update-restarts', ['--dry-run' => true])
        ->expectsOutputToContain('Would write')
        ->assertSuccessful();

    expect(file_exists($this->root.'/usr/local/sbin/panel-apply-updates'))->toBeFalse();
    Process::assertNothingRan();
});

it('reaches existing servers through both updaters, without failing the update', function () {
    $script = app(UpdateScript::class)->render(new PanelUpdate(['id' => 1, 'from_commit' => str_repeat('a', 40)]), '1.0.17');
    $layout = new PanelLayout('/var/www/panel/current/backend');
    $release = (new ReleaseUpdateScript($layout, new PanelReleases($layout), new PanelPhpBinary))
        ->render(new PanelUpdate(['id' => 1, 'from_commit' => str_repeat('a', 40)]), '1.0.2');

    foreach ([$script, $release] as $rendered) {
        $line = collect(explode("\n", $rendered))->first(fn (string $l) => str_contains($l, 'panel:update-restarts'));
        expect($line)->toContain('|| echo "WARNING');
    }
    expect($script)->toContain('note configure_update_restarts')
        // Before the restart, which applies the panel master's grace.
        ->and(strpos($script, 'note configure_update_restarts'))->toBeLessThan(strpos($script, 'note restart_services'));
});
