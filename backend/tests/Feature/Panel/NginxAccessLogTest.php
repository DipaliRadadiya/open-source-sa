<?php

use App\Models\PanelUpdate;
use App\Services\Panel\NginxAccessLog;
use App\Services\Panel\PanelLayout;
use App\Services\Panel\PanelPhpBinary;
use App\Services\Panel\PanelReleases;
use App\Services\Panel\ReleaseUpdateScript;
use App\Services\Panel\UpdateScript;
use Illuminate\Support\Facades\Process;

/*
 * The panel's nginx site had no access_log, so every panel request (its screens' API calls,
 * Central's) landed in /var/log/nginx/access.log: the sites' access log on the Logs screen.
 */

describe('the line', function () {
    it('goes right after the "Managed by" header', function () {
        expect(app(NginxAccessLog::class)->desired("# Managed by the Control panel installer.\nclient_max_body_size 64M;\n"))
            ->toBe("# Managed by the Control panel installer.\naccess_log /var/log/nginx/panel-access.log;\n\nclient_max_body_size 64M;\n");
    });

    it('is not added where the snippet already logs at its top, an operator\'s choice included', function () {
        $log = app(NginxAccessLog::class);

        expect($log->desired("# h\naccess_log /var/log/nginx/panel-access.log;\n"))->toBeNull()
            ->and($log->desired("# h\naccess_log off;\n"))->toBeNull();
    });

    it('does not count a static-asset location turning its own log off', function () {
        expect(app(NginxAccessLog::class)->desired("# h\nlocation /_next/static/ {\n    access_log off;\n}\n"))->not->toBeNull();
    });

    it('knows one hostname from two', function () {
        expect(NginxAccessLog::singleHost("server {\n listen 80;\n}\n"))->toBeTrue()
            ->and(NginxAccessLog::singleHost("server {\n}\n\nserver {\n}\n"))->toBeFalse();
    });
});

describe('panel:nginx-access-log', function () {
    beforeEach(function () {
        $this->dir = sys_get_temp_dir().'/nal-'.uniqid();
        mkdir("{$this->dir}/snippets", 0777, true);
        mkdir("{$this->dir}/sites", 0777, true);
        config(['panel_update.slug' => 'panel', 'panel_update.nginx_snippet_dir' => "{$this->dir}/snippets", 'panel_update.nginx_sites_dir' => "{$this->dir}/sites"]);
        file_put_contents("{$this->dir}/snippets/panel-api.conf", "# Managed by the Control panel installer.\nclient_max_body_size 64M;\n");
        file_put_contents("{$this->dir}/snippets/panel-web.conf", "# Managed by the Control panel installer.\nlocation / {\n}\n");
    });

    it('adds the line to both snippets when the panel has two hostnames, tests and reloads', function () {
        file_put_contents("{$this->dir}/sites/panel.conf", "server {\n}\n\nserver {\n}\n");
        Process::fake();

        $this->artisan('panel:nginx-access-log')->expectsOutputToContain('panel-access.log')->assertSuccessful();

        expect(file_get_contents("{$this->dir}/snippets/panel-api.conf"))->toContain("\naccess_log /var/log/nginx/panel-access.log;\n")
            ->and(file_get_contents("{$this->dir}/snippets/panel-web.conf"))->toContain("\naccess_log /var/log/nginx/panel-access.log;\n");
        Process::assertRan(fn ($p) => $p->command === ['nginx', '-t']);
        Process::assertRan(fn ($p) => $p->command === ['systemctl', 'reload', 'nginx']);
    });

    it('adds it to the API snippet only on one hostname, so no request is logged twice', function () {
        file_put_contents("{$this->dir}/sites/panel.conf", "server {\n}\n");
        Process::fake();

        $this->artisan('panel:nginx-access-log')->assertSuccessful();

        expect(file_get_contents("{$this->dir}/snippets/panel-api.conf"))->toContain('access_log')
            ->and(file_get_contents("{$this->dir}/snippets/panel-web.conf"))->not->toContain('access_log');
    });

    it('puts the snippets back and does not reload when nginx refuses the config', function () {
        file_put_contents("{$this->dir}/sites/panel.conf", "server {\n}\n\nserver {\n}\n");
        Process::fake(fn ($p) => Process::result(exitCode: $p->command === ['nginx', '-t'] ? 1 : 0));

        $this->artisan('panel:nginx-access-log')->assertFailed();

        expect(file_get_contents("{$this->dir}/snippets/panel-api.conf"))->not->toContain('access_log');
        Process::assertNotRan(fn ($p) => $p->command === ['systemctl', 'reload', 'nginx']);
    });

    it('does nothing the second time, or where there is no nginx', function () {
        file_put_contents("{$this->dir}/sites/panel.conf", "server {\n}\n");
        Process::fake();
        $this->artisan('panel:nginx-access-log')->assertSuccessful();

        $this->artisan('panel:nginx-access-log')->expectsOutputToContain('already logs')->assertSuccessful();
        expect(substr_count(file_get_contents("{$this->dir}/snippets/panel-api.conf"), 'access_log'))->toBe(1);

        config(['panel_update.nginx_snippet_dir' => "{$this->dir}/none"]);
        $this->artisan('panel:nginx-access-log')->expectsOutputToContain('nothing to change')->assertSuccessful();
    });
});

describe('the installer and both updaters agree', function () {
    it('installs new servers with the line in the API snippet', function () {
        expect((string) file_get_contents(base_path('../install.sh')))
            ->toContain('access_log /var/log/nginx/${PANEL_SLUG}-access.log;');
    });

    it('updates existing servers without failing the update', function () {
        $script = app(UpdateScript::class)->render(new PanelUpdate(['id' => 1, 'from_commit' => str_repeat('a', 40)]), '1.0.17');
        $line = collect(explode("\n", $script))->first(fn (string $l) => str_contains($l, 'panel:nginx-access-log'));

        expect($line)->toContain('|| echo "WARNING')
            ->and($script)->toContain('note configure_panel_access_log');
    });

    it('reaches released servers too', function () {
        $layout = new PanelLayout('/var/www/panel/current/backend');
        $script = (new ReleaseUpdateScript($layout, new PanelReleases($layout), new PanelPhpBinary))
            ->render(new PanelUpdate(['id' => 1, 'from_commit' => str_repeat('a', 40)]), '1.0.2');
        $line = collect(explode("\n", $script))->first(fn (string $l) => str_contains($l, 'panel:nginx-access-log'));

        expect($line)->toContain('|| echo "WARNING');
    });
});
