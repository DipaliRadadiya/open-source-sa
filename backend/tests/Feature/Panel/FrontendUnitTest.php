<?php

use App\Models\PanelUpdate;
use App\Services\Panel\FrontendUnit;
use App\Services\Panel\PanelLayout;
use App\Services\Panel\PanelPhpBinary;
use App\Services\Panel\PanelReleases;
use App\Services\Panel\ReleaseUpdateScript;
use App\Services\Panel\UpdateScript;
use Illuminate\Support\Facades\Process;

/*
 * The panel's web interface listened on every address. Next's
 * standalone server binds `HOSTNAME || '0.0.0.0'`, and the unit set only PORT.
 */

describe('the loopback line', function () {
    it('is added right after PORT', function () {
        expect(FrontendUnit::withLoopback("[Service]\nEnvironment=PORT=3100\nEnvironment=NODE_ENV=production\n"))
            ->toBe("[Service]\nEnvironment=PORT=3100\nEnvironment=HOSTNAME=127.0.0.1\nEnvironment=NODE_ENV=production\n");
    });

    it('leaves a unit that already has it, sets its own HOSTNAME, or has no PORT', function () {
        expect(FrontendUnit::withLoopback("Environment=PORT=3100\nEnvironment=HOSTNAME=127.0.0.1\n"))->toBeNull()
            // An operator who chose an address keeps it.
            ->and(FrontendUnit::withLoopback("Environment=PORT=3100\nEnvironment=HOSTNAME=10.0.0.5\n"))->toBeNull()
            ->and(FrontendUnit::withLoopback("[Service]\nExecStart=/usr/bin/node server.js\n"))->toBeNull();
    });
});

describe('panel:frontend-unit', function () {
    it('rewrites the unit and reloads systemd, without restarting the interface', function () {
        $dir = sys_get_temp_dir().'/fu-'.uniqid();
        mkdir($dir);
        config(['server.applications.systemd_dir' => $dir, 'panel_update.services.frontend' => 'panel-frontend.service']);
        file_put_contents("{$dir}/panel-frontend.service", "[Service]\nEnvironment=PORT=3100\n");
        Process::fake();

        $this->artisan('panel:frontend-unit')->assertSuccessful();

        expect(file_get_contents("{$dir}/panel-frontend.service"))->toContain(FrontendUnit::LISTEN);
        Process::assertRan(fn ($process) => $process->command === ['systemctl', 'daemon-reload']);
        Process::assertNotRan(fn ($process) => in_array('restart', (array) $process->command, true));

        $this->artisan('panel:frontend-unit')->expectsOutputToContain('is up to date')->assertSuccessful();

        array_map('unlink', glob("{$dir}/*"));
        rmdir($dir);
    });

    it('does nothing where there is no unit', function () {
        config(['server.applications.systemd_dir' => sys_get_temp_dir().'/fu-absent-'.uniqid()]);
        Process::fake();

        $this->artisan('panel:frontend-unit')->assertSuccessful();

        Process::assertNothingRan();
    });
});

describe('the installer and the updater agree', function () {
    it('installs new servers with the loopback line', function () {
        $install = (string) file_get_contents(base_path('../install.sh'));

        expect($install)->toContain(FrontendUnit::LISTEN);
    });

    it('updates existing servers before the interface is restarted, without failing the update', function () {
        $script = app(UpdateScript::class)->render(
            new PanelUpdate(['id' => 1, 'from_commit' => str_repeat('a', 40)]),
            '1.0.17',
        );

        $line = collect(explode("\n", $script))->first(fn (string $l) => str_contains($l, 'panel:frontend-unit'));

        expect($line)->toContain('|| echo "WARNING')
            ->and(strpos($script, 'note configure_frontend_unit'))->toBeLessThan(strpos($script, 'note restart_services'));
    });
});

describe('no new privileges (review finding S1)', function () {
    // The unit runs as the panel account, whose sudo grant is root-equivalent.
    // On a real install `systemd-run -p User=panel sudo -n id -u` printed 0, so
    // a code-execution bug in the interface was one command from root.
    $installed = "[Unit]\nDescription=Control panel web interface (Next.js)\n\n[Service]\nType=simple\nUser=panel\nEnvironment=PORT=3100\nEnvironment=HOSTNAME=127.0.0.1\nStandardError=journal\n\n[Install]\nWantedBy=multi-user.target\n";

    it('is added at the end of [Service], before [Install]', function () use ($installed) {
        expect(FrontendUnit::withNoNewPrivileges($installed))
            ->toBe("[Unit]\nDescription=Control panel web interface (Next.js)\n\n[Service]\nType=simple\nUser=panel\nEnvironment=PORT=3100\nEnvironment=HOSTNAME=127.0.0.1\nStandardError=journal\nNoNewPrivileges=yes\n\n[Install]\nWantedBy=multi-user.target\n");
    });

    it('leaves a unit that already says either way, or has no [Service]', function () use ($installed) {
        expect(FrontendUnit::withNoNewPrivileges(str_replace('User=panel', "User=panel\nNoNewPrivileges=yes", $installed)))->toBeNull()
            ->and(FrontendUnit::withNoNewPrivileges(str_replace('User=panel', "User=panel\nNoNewPrivileges=no", $installed)))->toBeNull()
            ->and(FrontendUnit::withNoNewPrivileges("[Unit]\nDescription=x\n"))->toBeNull();
    });

    it('is added by panel:frontend-unit to a unit written before it, along with the loopback line', function () {
        $dir = sys_get_temp_dir().'/fu-'.uniqid();
        mkdir($dir);
        config(['server.applications.systemd_dir' => $dir, 'panel_update.services.frontend' => 'panel-frontend.service']);
        file_put_contents("{$dir}/panel-frontend.service", "[Service]\nUser=panel\nEnvironment=PORT=3100\n\n[Install]\nWantedBy=multi-user.target\n");
        Process::fake();

        $this->artisan('panel:frontend-unit')->assertSuccessful();

        expect(file_get_contents("{$dir}/panel-frontend.service"))
            ->toBe("[Service]\nUser=panel\nEnvironment=PORT=3100\n".FrontendUnit::LISTEN."\n".FrontendUnit::envFileLine(app(FrontendUnit::class)->envFilePath())."\n".FrontendUnit::NO_NEW_PRIVILEGES."\n\n[Install]\nWantedBy=multi-user.target\n");

        $this->artisan('panel:frontend-unit')->expectsOutputToContain('is up to date')->assertSuccessful();

        array_map('unlink', glob("{$dir}/*"));
        rmdir($dir);
    });

    it('is written by install.sh too', function () {
        expect((string) file_get_contents(base_path('../install.sh')))->toContain("\n".FrontendUnit::NO_NEW_PRIVILEGES."\n");
    });

    it('reaches released servers: the release updater runs panel:frontend-unit before the restart', function () {
        $layout = new PanelLayout('/var/www/panel/current/backend');
        $script = (new ReleaseUpdateScript($layout, new PanelReleases($layout), new PanelPhpBinary))
            ->render(new PanelUpdate(['id' => 1, 'from_commit' => str_repeat('a', 40)]), '1.0.2');

        $line = collect(explode("\n", $script))->first(fn (string $l) => str_contains($l, 'panel:frontend-unit'));

        expect($line)->toContain('|| echo "WARNING')
            ->and(strpos($script, 'panel:frontend-unit'))->toBeLessThan(strpos($script, 'note restart_services'));
    });
});

/*
 * The branding secret (Dipali, 2026-12-12, option B): when new branding arrives from Central the
 * backend tells the interface to drop its copy, with a secret only the two of them hold. The unit
 * reads it from a root:{panel} 0640 file, since the unit itself is readable by every account.
 */
describe('the branding secret', function () {
    beforeEach(function () {
        $this->dir = sys_get_temp_dir().'/fu-secret-'.uniqid();
        mkdir($this->dir);
        config([
            'server.applications.systemd_dir' => $this->dir,
            'panel_update.frontend_env_dir' => $this->dir,
            'panel_update.services.frontend' => 'panel-frontend.service',
            // The test account's own group: chgrp to it works without root.
            'panel_update.app_user' => (string) (posix_getgrgid(posix_getgid())['name'] ?? 'panel'),
        ]);
        $this->unit = "[Service]\nEnvironment=PORT=3100\n".FrontendUnit::LISTEN."\n".FrontendUnit::NO_NEW_PRIVILEGES."\n";
        Process::fake();
    });

    afterEach(function () {
        array_map('unlink', array_filter(glob($this->dir.'/{,.}*', GLOB_BRACE) ?: [], 'is_file'));
        @rmdir($this->dir);
    });

    it('reads it from a file next to the unit\'s name', function () {
        expect(app(FrontendUnit::class)->envFilePath())->toBe($this->dir.'/panel-frontend.env')
            ->and(FrontendUnit::withEnvFile($this->unit, '/etc/panel-frontend.env'))
            ->toBe("[Service]\nEnvironment=PORT=3100\n".FrontendUnit::LISTEN."\nEnvironmentFile=-/etc/panel-frontend.env\n".FrontendUnit::NO_NEW_PRIVILEGES."\n")
            ->and(FrontendUnit::withEnvFile("Environment=PORT=3100\nEnvironmentFile=-/etc/panel-frontend.env\n", '/etc/panel-frontend.env'))->toBeNull()
            ->and(FrontendUnit::withEnvFile("[Service]\nExecStart=/usr/bin/node server.js\n", '/etc/panel-frontend.env'))->toBeNull();
    });

    it('accepts only a secret of 32 to 128 letters and digits, and reads the unit\'s port', function () {
        expect(FrontendUnit::secretFrom('BRANDING_REVALIDATE_SECRET='.str_repeat('a1', 16)."\n"))->toBe(str_repeat('a1', 16))
            ->and(FrontendUnit::secretFrom('BRANDING_REVALIDATE_SECRET=short'))->toBeNull()
            ->and(FrontendUnit::secretFrom('BRANDING_REVALIDATE_SECRET='.str_repeat('a', 31).'$'))->toBeNull()
            ->and(FrontendUnit::secretFrom(''))->toBeNull()
            // systemd keeps the last assignment; so must the backend.
            ->and(FrontendUnit::secretFrom('BRANDING_REVALIDATE_SECRET='.str_repeat('a', 32)."\nBRANDING_REVALIDATE_SECRET=".str_repeat('b', 32)."\n"))->toBe(str_repeat('b', 32))
            ->and(FrontendUnit::secretFrom('BRANDING_REVALIDATE_SECRET='.str_repeat('a', 32)."\nBRANDING_REVALIDATE_SECRET=bad\n"))->toBeNull()
            ->and(FrontendUnit::portFrom("Environment=PORT=3200\n"))->toBe(3200)
            ->and(FrontendUnit::portFrom("[Service]\n"))->toBe(3100);
    });

    it('is created once by panel:frontend-unit, readable by the panel only, and kept on the next run', function () {
        file_put_contents($this->dir.'/panel-frontend.service', $this->unit);

        $this->artisan('panel:frontend-unit')->assertSuccessful();

        $file = $this->dir.'/panel-frontend.env';
        $secret = FrontendUnit::secretFrom((string) file_get_contents($file));

        expect($secret)->toMatch('/\A[0-9a-f]{64}\z/')
            ->and(fileperms($file) & 0777)->toBe(0640)
            ->and(file_get_contents($this->dir.'/panel-frontend.service'))->toContain(FrontendUnit::envFileLine($file));

        $before = file_get_contents($file);

        $this->artisan('panel:frontend-unit')->expectsOutputToContain('is up to date')->assertSuccessful();

        expect(file_get_contents($file))->toBe($before)
            ->and(FrontendUnit::secretFrom((string) file_get_contents($file)))->toBe($secret);
    });

    it('keeps the other lines of an existing file', function () {
        file_put_contents($this->dir.'/panel-frontend.service', $this->unit);
        file_put_contents($this->dir.'/panel-frontend.env', "OPERATOR=1\n");

        $this->artisan('panel:frontend-unit')->assertSuccessful();

        expect(file_get_contents($this->dir.'/panel-frontend.env'))->toStartWith("OPERATOR=1\nBRANDING_REVALIDATE_SECRET=");
    });

    it('writes nothing on a dry run', function () {
        file_put_contents($this->dir.'/panel-frontend.service', $this->unit);

        $this->artisan('panel:frontend-unit', ['--dry-run' => true])->assertSuccessful();

        expect(is_file($this->dir.'/panel-frontend.env'))->toBeFalse()
            ->and(file_get_contents($this->dir.'/panel-frontend.service'))->toBe($this->unit);
    });

    it('is written by install.sh to the same file, with the same variable, and kept on a re-run', function () {
        $fn = installerFn('write_frontend_secret');

        expect(installerFn('install_services'))->toContain('write_frontend_secret')
            ->and(installerSource())->toContain("\n".FrontendUnit::envFileLine('/etc/${PANEL_SLUG}-frontend.env')."\n")
            ->and($fn)->toContain('local file="/etc/${PANEL_SLUG}-frontend.env"')
            ->and($fn)->toContain('BRANDING_REVALIDATE_SECRET=[A-Za-z0-9]{32,128}')
            ->and($fn)->toContain("printf '".FrontendUnit::SECRET_VARIABLE."=%s\\n'")
            ->and($fn)->toContain('install -m 0640 -o root -g "$APP_USER"');
    });

    it('creates a 64-character secret from install.sh, and keeps it on a re-run', function () {
        $file = $this->dir.'/panel-frontend.env';
        $fn = str_replace('/etc/${PANEL_SLUG}-frontend.env', $file, installerFn('write_frontend_secret'));
        $script = $fn.'
            run() { if [[ "$1" == install ]]; then : >"${@: -1}"; chmod 0640 "${@: -1}"; else "$@"; fi; }
            ok() { echo "ok: $*"; }
            APP_USER=panel PANEL_SLUG=panel
            write_frontend_secret; cat '.escapeshellarg($file).'; write_frontend_secret; cat '.escapeshellarg($file);

        exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
        $out = implode("\n", $out);

        preg_match_all('/^BRANDING_REVALIDATE_SECRET=([0-9a-f]+)$/m', $out, $m);

        expect($code)->toBe(0, $out)
            ->and($m[1])->toHaveCount(2)
            ->and(strlen($m[1][0]))->toBe(64)
            ->and($m[1][1])->toBe($m[1][0])
            ->and($out)->toContain('ok: interface branding secret kept')
            ->and(FrontendUnit::secretFrom((string) file_get_contents($file)))->toBe($m[1][0]);
    });
});
