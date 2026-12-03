<?php

use App\Actions\Server\Application\ApplyVhost;
use App\Enums\DomainType;
use App\Models\Application;
use App\Models\Role;
use App\Models\SystemUser;
use App\Models\User;
use App\Models\WebConfiguration;
use App\Models\WebConfigurationRevision;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\Applications\SiteConfigResyncer;
use App\Services\Server\WebServers\WebServerManager;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Process;

/*
 * Web Configuration (Dipali, 2026-12-03): an application's own vhost, edited by hand, tested
 * before it is saved, every version kept in the database, any version restorable, and a reset to
 * the panel's default.
 */
beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();
    $this->home = '/home/wcuser';

    config([
        'server.web_server' => 'nginx',
        'server.web_server_drivers.nginx.sites_available_dir' => '/etc/nginx/sites-available',
        'server.web_server_drivers.nginx.sites_dir' => '/etc/nginx/sites-enabled',
    ]);

    $systemUser = SystemUser::create(['username' => 'wcuser', 'home_path' => $this->home, 'shell' => '/bin/bash', 'sudo' => false]);

    $this->application = Application::forceCreate([
        'system_user_id' => $systemUser->id,
        'name' => 'Shop', 'slug' => 'shop', 'domain' => 'shop.example.com',
        'site_type' => 'wordpress', 'serving_profile' => 'php', 'php_version' => '8.4',
        'web_root' => '/', 'status' => 'active',
    ]);
    $this->application->domains()->create(['domain' => 'shop.example.com', 'type' => DomainType::Primary]);

    $this->main = '/etc/nginx/sites-available/shop.conf';
    $this->disk = new ArrayObject([$this->main => "server {\n    listen 80;\n    server_name shop.example.com;\n}\n"]);
    $this->reloads = new ArrayObject;
    fakeVhostServer($this->disk, $this->reloads);
});

/**
 * A server whose files live in `$disk`: `cat` reads, `tee` writes, `rm` deletes. `nginx -t` fails
 * when any file holds `BROKEN`; `systemctl reload` is counted.
 */
function fakeVhostServer(ArrayObject $disk, ArrayObject $reloads, bool $reloadFails = false): void
{
    Process::fake(function ($process) use ($disk, $reloads, $reloadFails) {
        $args = $process->command[0] === 'sudo' ? array_slice($process->command, 2) : $process->command;
        $bin = $args[0] ?? '';

        if ($bin === 'cat') {
            return isset($disk[$args[1]])
                ? Process::result(output: $disk[$args[1]])
                : Process::result(exitCode: 1, errorOutput: "cat: {$args[1]}: No such file or directory");
        }

        if ($bin === 'tee') {
            $disk[$args[1]] = (string) $process->input;
        }

        if ($bin === 'rm') {
            unset($disk[end($args)]);
        }

        if ($bin === 'nginx' && ($args[1] ?? '') === '-t') {
            foreach ($disk as $contents) {
                if (str_contains((string) $contents, 'BROKEN')) {
                    return Process::result(exitCode: 1, errorOutput: 'nginx: [emerg] unknown directive "BROKEN" in /etc/nginx/sites-enabled/shop.conf:3');
                }
            }

            return Process::result(errorOutput: 'nginx: configuration file /etc/nginx/nginx.conf test is successful');
        }

        if ($bin === 'systemctl' && ($args[1] ?? '') === 'reload') {
            $reloads[] = $args[2] ?? '';

            return Process::result(exitCode: $reloadFails ? 1 : 0, errorOutput: $reloadFails ? 'reload failed' : '');
        }

        return Process::result();
    });
}

function wcUrl(string $suffix = ''): string
{
    return '/api/applications/'.test()->application->id.'/web-config'.$suffix;
}

function wcFiles(string $contents): array
{
    return ['files' => [['path' => test()->main, 'contents' => $contents]]];
}

describe('reading', function () {
    it('shows the vhost on disk and records it as the first version', function () {
        $this->actingAs($this->admin)->getJson(wcUrl())
            ->assertOk()
            ->assertJsonPath('web_config.mode', 'managed')
            ->assertJsonPath('web_config.files.0.path', $this->main)
            ->assertJsonPath('web_config.files.0.kind', 'main')
            ->assertJsonPath('web_config.files.0.contents', $this->disk[$this->main]);

        expect(WebConfigurationRevision::where('application_id', $this->application->id)->pluck('source')->all())->toBe(['initial']);
    });

    it('records a change made outside the panel the next time it is opened', function () {
        $this->actingAs($this->admin)->getJson(wcUrl())->assertOk();
        $this->disk[$this->main] .= "# edited over ssh\n";

        $this->actingAs($this->admin)->getJson(wcUrl())->assertOk();

        expect(WebConfigurationRevision::where('application_id', $this->application->id)->orderBy('id')->pluck('source')->all())
            ->toBe(['initial', 'outside']);
    });

    it('offers the panel\'s default for comparison', function () {
        $this->actingAs($this->admin)->getJson(wcUrl())
            ->assertOk()
            ->assertJsonPath('web_config.default_files.0.path', $this->main);
    });
});

describe('testing', function () {
    it('tests an edit without saving or reloading it', function () {
        $before = $this->disk[$this->main];

        $this->actingAs($this->admin)->postJson(wcUrl('/test'), wcFiles("server {\n    BROKEN;\n}\n"))
            ->assertOk()
            ->assertJsonPath('test.ok', false)
            ->assertJsonPath('test.output', 'nginx: [emerg] unknown directive "BROKEN" in /etc/nginx/sites-enabled/shop.conf:3');

        expect($this->disk[$this->main])->toBe($before)
            ->and($this->reloads->getArrayCopy())->toBe([]);
    });

    it('says a good edit passes, still without saving it', function () {
        $before = $this->disk[$this->main];

        $this->actingAs($this->admin)->postJson(wcUrl('/test'), wcFiles("server {\n    listen 80;\n    client_max_body_size 64M;\n}\n"))
            ->assertOk()
            ->assertJsonPath('test.ok', true);

        expect($this->disk[$this->main])->toBe($before);
    });
});

describe('saving', function () {
    it('saves a passing edit, reloads, and makes the site custom', function () {
        $edited = "server {\n    listen 80;\n    client_max_body_size 64M;\n}\n";

        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles($edited))
            ->assertOk()
            ->assertJsonPath('web_config.mode', 'custom')
            ->assertJsonPath('revision.source', 'user');

        expect($this->disk[$this->main])->toBe($edited)
            ->and($this->reloads->count())->toBe(1)
            ->and($this->application->fresh()->hasCustomVhost())->toBeTrue()
            ->and(WebConfigurationRevision::latest('id')->first()->files)->toBe([$this->main => $edited]);
    });

    it('keeps the file exactly as sent, final newline and indentation included', function () {
        $edited = "  # indented\nserver {\n\tlisten 80;\n}\n\n";

        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles($edited))->assertOk();

        expect($this->disk[$this->main])->toBe($edited);
    });

    it('refuses an edit the config test rejects, leaving the site as it was', function () {
        $before = $this->disk[$this->main];

        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    BROKEN;\n}\n"))
            ->assertStatus(422)
            ->assertJsonPath('errors.test_output.0', 'nginx: [emerg] unknown directive "BROKEN" in /etc/nginx/sites-enabled/shop.conf:3');

        expect($this->disk[$this->main])->toBe($before)
            ->and($this->reloads->count())->toBe(0)
            ->and($this->application->fresh()->hasCustomVhost())->toBeFalse();
    });

    it('puts the previous vhost back when the reload fails', function () {
        $before = $this->disk[$this->main];
        fakeVhostServer($this->disk, $this->reloads, reloadFails: true);

        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 81;\n}\n"))
            ->assertStatus(500);

        expect($this->disk[$this->main])->toBe($before)
            ->and($this->application->fresh()->hasCustomVhost())->toBeFalse();
    });

    it('refuses a file that is not this application\'s vhost', function () {
        $this->actingAs($this->admin)->putJson(wcUrl(), ['files' => [['path' => '/etc/nginx/nginx.conf', 'contents' => "user root;\n"]]])
            ->assertStatus(422)
            ->assertJsonValidationErrors('files');

        expect($this->disk->offsetExists('/etc/nginx/nginx.conf'))->toBeFalse();
    });

    it('refuses an empty file', function () {
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("   \n"))->assertStatus(422);
    });
});

describe('the directive guard', function () {
    it('refuses lines that would reach beyond the site', function (string $line, string $reason) {
        $before = $this->disk[$this->main];

        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 80;\n    {$line}\n}\n"))
            ->assertStatus(422)
            ->assertJsonPath('errors.files.0', __('web_config.refused.'.$reason, ['file' => 'shop.conf', 'line' => 3, 'text' => $line]));

        expect($this->disk[$this->main])->toBe($before);
    })->with([
        'a module' => ['load_module /usr/lib/nginx/modules/x.so;', 'load_module'],
        'another file' => ['include /etc/shadow;', 'include'],
        'a log anywhere' => ['access_log /etc/cron.d/x;', 'log_path'],
        'any file served' => ['location /x { alias /etc/; }', 'outside_home'],
        'another root' => ['root /var/www/other;', 'outside_home'],
        'a way out' => ['root /home/wcuser/../other;', 'outside_home'],
        'another socket' => ['fastcgi_pass unix:/run/php/other.sock;', 'socket'],
        'PHP settings' => ['fastcgi_param PHP_ADMIN_VALUE "open_basedir=none";', 'php_value'],
        'scripting' => ['content_by_lua_block { os.execute("id") }', 'scripting'],
    ]);

    it('does not refuse a line that is already live (a v7 vhost\'s older lines)', function () {
        // On disk before the editor ever saw it, e.g. from v7: editing something else must not
        // demand it be removed first.
        $this->disk[$this->main] = "server {\n    listen 80;\n    include /etc/nginx/v7-extra.conf;\n}\n";

        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 80;\n    include /etc/nginx/v7-extra.conf;\n    client_max_body_size 64M;\n}\n"))
            ->assertOk();
    });

    it('allows ordinary rules and paths inside the site', function (string $line) {
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 80;\n    {$line}\n}\n"))->assertOk();
    })->with([
        'redirect' => ['location = /old { return 301 /new; }'],
        'header' => ['add_header X-Frame-Options SAMEORIGIN;'],
        'upload size' => ['client_max_body_size 128M;'],
        'root inside home' => ['root /home/wcuser/shop/public;'],
        'log inside home' => ['access_log /home/wcuser/shop/logs/extra.log;'],
        'logs off' => ['access_log off;'],
    ]);
});

describe('history', function () {
    it('lists every version, newest first, the current one marked', function () {
        $this->actingAs($this->admin)->getJson(wcUrl())->assertOk();
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 81;\n}\n"))->assertOk();

        $this->actingAs($this->admin)->getJson(wcUrl('/revisions'))
            ->assertOk()
            ->assertJsonPath('revisions.0.source', 'user')
            ->assertJsonPath('revisions.0.current', true)
            ->assertJsonPath('revisions.0.user.id', $this->admin->id)
            ->assertJsonPath('revisions.1.source', 'initial')
            ->assertJsonPath('revisions.1.current', false);
    });

    it('shows one version in full', function () {
        $this->actingAs($this->admin)->getJson(wcUrl())->assertOk();
        $first = WebConfigurationRevision::first();

        $this->actingAs($this->admin)->getJson(wcUrl('/revisions/'.$first->id))
            ->assertOk()
            ->assertJsonPath('revision.files.0.contents', $first->files[$this->main]);
    });

    it('restores an earlier version as a new one', function () {
        $original = $this->disk[$this->main];
        $this->actingAs($this->admin)->getJson(wcUrl())->assertOk();
        $first = WebConfigurationRevision::first();
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 81;\n}\n"))->assertOk();

        $this->actingAs($this->admin)->postJson(wcUrl('/revisions/'.$first->id.'/restore'))
            ->assertOk()
            ->assertJsonPath('revision.source', 'restore')
            ->assertJsonPath('revision.restored_from_id', $first->id);

        expect($this->disk[$this->main])->toBe($original)
            ->and(WebConfigurationRevision::count())->toBe(3);
    });

    it('tests a version before restoring it', function () {
        $this->actingAs($this->admin)->getJson(wcUrl())->assertOk();
        $broken = WebConfigurationRevision::create([
            'application_id' => $this->application->id, 'source' => 'user', 'mode' => 'custom',
            'files' => [$this->main => "BROKEN\n"], 'checksum' => 'x',
        ]);
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 81;\n}\n"))->assertOk();
        $before = $this->disk[$this->main];

        $this->actingAs($this->admin)->postJson(wcUrl('/revisions/'.$broken->id.'/restore'))->assertStatus(422);

        expect($this->disk[$this->main])->toBe($before);
    });

    it('restores a version the panel wrote even when today\'s default reads differently', function () {
        // Found live on OpenLiteSpeed: the version from before the certificate had lines today's
        // default no longer has, and the guard refused the panel's own text.
        $this->actingAs($this->admin)->getJson(wcUrl())->assertOk();
        $panel = WebConfigurationRevision::create([
            'application_id' => $this->application->id, 'source' => 'panel', 'mode' => 'managed',
            'files' => [$this->main => "server {\n    listen 80;\n    root /var/www/from-an-older-template;\n}\n"], 'checksum' => 'p',
        ]);
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 81;\n}\n"))->assertOk();

        $this->actingAs($this->admin)->postJson(wcUrl('/revisions/'.$panel->id.'/restore'))->assertOk();
    });

    it('still checks a version a person wrote when it is restored', function () {
        $this->actingAs($this->admin)->getJson(wcUrl())->assertOk();
        $mine = WebConfigurationRevision::create([
            'application_id' => $this->application->id, 'source' => 'outside', 'mode' => 'custom',
            'files' => [$this->main => "server {\n    listen 80;\n    root /etc;\n}\n"], 'checksum' => 'o',
        ]);
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 81;\n}\n"))->assertOk();

        $this->actingAs($this->admin)->postJson(wcUrl('/revisions/'.$mine->id.'/restore'))->assertStatus(422);
    });

    it('deletes a saved version but never the current one', function () {
        $this->actingAs($this->admin)->getJson(wcUrl())->assertOk();
        $first = WebConfigurationRevision::first();
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 81;\n}\n"))->assertOk();
        $current = WebConfigurationRevision::latest('id')->first();
        $live = $this->disk[$this->main];

        $this->actingAs($this->admin)->deleteJson(wcUrl('/revisions/'.$current->id))->assertStatus(422);
        $this->actingAs($this->admin)->deleteJson(wcUrl('/revisions/'.$first->id))->assertNoContent();

        expect(WebConfigurationRevision::pluck('id')->all())->toBe([$current->id])
            // Deleting history never touches the live file.
            ->and($this->disk[$this->main])->toBe($live);
    });

    it('keeps only the newest versions', function () {
        config(['server.web_config.history_limit' => 3]);

        foreach ([81, 82, 83, 84] as $port) {
            $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen {$port};\n}\n"))->assertOk();
        }

        expect(WebConfigurationRevision::count())->toBe(3)
            ->and(WebConfigurationRevision::latest('id')->first()->files[$this->main])->toContain('listen 84');
    });

    it('does not show another application\'s version', function () {
        $other = Application::forceCreate([
            'system_user_id' => $this->application->system_user_id, 'name' => 'Other', 'slug' => 'other',
            'domain' => 'other.example.com', 'site_type' => 'wordpress', 'serving_profile' => 'php', 'web_root' => '/', 'status' => 'active',
        ]);
        $foreign = WebConfigurationRevision::create([
            'application_id' => $other->id, 'source' => 'user', 'mode' => 'custom', 'files' => ['/x' => 'y'], 'checksum' => 'x',
        ]);

        $this->actingAs($this->admin)->getJson(wcUrl('/revisions/'.$foreign->id))->assertNotFound();
        $this->actingAs($this->admin)->postJson(wcUrl('/revisions/'.$foreign->id.'/restore'))->assertNotFound();
    });
});

describe('reset and the rest of the panel', function () {
    it('resets to the panel\'s vhost, keeping the custom one in history', function () {
        $custom = "server {\n    listen 80;\n    # mine\n}\n";
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles($custom))->assertOk();

        $this->actingAs($this->admin)->postJson(wcUrl('/reset'))
            ->assertOk()
            ->assertJsonPath('web_config.mode', 'managed')
            ->assertJsonPath('revision.source', 'reset');

        $application = $this->application->fresh('domains');
        $generated = app(WebServerManager::class)->driver()->configFiles($application, app(ApplicationProvisioner::class)->documentRoot($application))[$this->main];

        expect($this->disk[$this->main])->not->toBe($custom)
            ->and($this->disk[$this->main])->toBe($generated)
            ->and(WebConfigurationRevision::where('source', 'user')->first()->files[$this->main])->toBe($custom);
    });

    it('leaves a custom vhost alone on a resync, and keeps a managed one current', function () {
        $custom = "server {\n    listen 80;\n    # mine\n}\n";
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles($custom))->assertOk();

        $result = app(SiteConfigResyncer::class)->run();

        expect($this->disk[$this->main])->toBe($custom)
            ->and($result['custom'])->toBe(1);

        WebConfiguration::where('application_id', $this->application->id)->update(['mode' => 'managed']);
        app(SiteConfigResyncer::class)->run();

        expect($this->disk[$this->main])->not->toBe($custom)
            ->and(WebConfigurationRevision::latest('id')->first()->source)->toBe('panel');
    });

    it('lets another screen replace a custom vhost, keeping it in history (option A)', function () {
        $custom = "server {\n    listen 80;\n    # mine\n}\n";
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles($custom))->assertOk();

        app(ApplyVhost::class)->execute($this->application->fresh());

        $application = $this->application->fresh();

        expect($application->hasCustomVhost())->toBeFalse()
            ->and(WebConfigurationRevision::latest('id')->first()->source)->toBe('panel')
            ->and(WebConfigurationRevision::where('source', 'user')->first()->files[$this->main])->toBe($custom);
    });

    it('keeps an SSH edit of a custom vhost before another screen replaces it', function () {
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 80;\n}\n"))->assertOk();
        $this->disk[$this->main] = "server {\n    listen 80;\n    # added over ssh\n}\n";

        app(ApplyVhost::class)->execute($this->application->fresh());

        expect(WebConfigurationRevision::where('source', 'outside')->first()->files[$this->main])->toContain('# added over ssh');
    });

    it('tells the frontend the site has a custom vhost', function () {
        $this->actingAs($this->admin)->putJson(wcUrl(), wcFiles("server {\n    listen 81;\n}\n"))->assertOk();

        $this->actingAs($this->admin)->getJson('/api/applications/'.$this->application->id)
            ->assertJsonPath('application.web_config_mode', 'custom');
    });
});

describe('who may', function () {
    it('is refused without the permission, even to read', function () {
        $user = User::factory()->create();

        $this->actingAs($user)->getJson(wcUrl())->assertForbidden();
        $this->actingAs($user)->putJson(wcUrl(), wcFiles("server {}\n"))->assertForbidden();
    });

    it('lets a viewer read but not change', function () {
        $user = User::factory()->create();
        grantPermission($user, 'app_web_config');
        $before = $this->disk[$this->main];

        $this->actingAs($user)->getJson(wcUrl())->assertOk();
        $this->actingAs($user)->getJson(wcUrl('/revisions'))->assertOk();
        $this->actingAs($user)->postJson(wcUrl('/test'), wcFiles("server {}\n"))->assertForbidden();
        $this->actingAs($user)->putJson(wcUrl(), wcFiles("server {}\n"))->assertForbidden();
        $this->actingAs($user)->postJson(wcUrl('/reset'))->assertForbidden();

        expect($this->disk[$this->main])->toBe($before);
    });

    it('is not given to any role but Administrator by the seeder', function () {
        $roles = Role::query()->whereHas('permissions', fn ($q) => $q->where('name', 'app_web_config'))->pluck('name')->all();

        expect($roles)->toBe(['Administrator']);
    });
});
