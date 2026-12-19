<?php

use App\Models\Application;
use App\Models\ServerCapability;
use App\Models\SystemUser;
use App\Models\User;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Process;

/**
 * A container site's compose.yml and compose.panel.yml are the panel's, not the user's.
 *
 * Both are root's: a File Manager save (run as the site user) failed with a bare 500, while a
 * rename or delete succeeded, because the folder is the site user's, and left the panel starting
 * the container from a file that was gone. Every write path refuses them with a reason the screen
 * can show; reading stays allowed.
 */
beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();

    $systemUser = SystemUser::create(['username' => 'dockowner', 'home_path' => '/home/dockowner']);

    $this->application = Application::forceCreate([
        'system_user_id' => $systemUser->id,
        'name' => 'Dock',
        'slug' => 'dock',
        'domain' => 'dock.test',
        'site_type' => 'docker',
        'serving_profile' => 'docker',
        'status' => 'active',
        'web_root' => '/',
        'image' => 'nginx:alpine',
        'container_port' => 80,
        'app_port' => 18080,
    ]);

    ServerCapability::query()->delete();
    ServerCapability::query()->create([
        'stack' => 'docker',
        'web_server' => 'nginx',
        'capabilities' => ['php' => false, 'node' => false, 'docker' => true],
        'source' => 'installer',
        'verified_at' => now(),
    ]);

    $this->ran = [];
    $root = '/home/dockowner/dock/public_html';
    Process::fake(function ($process) use ($root) {
        $args = $process->command;
        while (in_array($args[0] ?? '', ['sudo', '-n', 'runuser', '-u', 'dockowner', '--'], true)) {
            array_shift($args);
        }
        $this->ran[] = $args;

        $isFile = fn (string $p): bool => str_ends_with($p, '.yml') || str_ends_with($p, '.txt');

        // A single stat (`%y\t%s`): compose files and notes are files, the rest folders.
        if (($args[0] ?? '') === 'find' && in_array("%y\t%s", $args, true)) {
            return Process::result(output: ($isFile($args[1]) ? "f\t10" : "d\t4096"));
        }

        // statMany: every asked path exists.
        if (($args[0] ?? '') === 'find' && in_array('-maxdepth', $args, true)) {
            $lines = [];
            foreach ($args as $arg) {
                if (str_starts_with($arg, $root)) {
                    $lines[] = $arg."\t".($isFile($arg) ? 'f' : 'd')."\t644";
                }
            }

            return Process::result(output: implode("\n", $lines)."\n");
        }

        return Process::result();
    });
});

function panelFilesUrl(string $suffix = ''): string
{
    return '/api/applications/'.test()->application->id.'/files'.$suffix;
}

/** Did any command change something on disk? */
function panelFileMutated(array $ran): bool
{
    return collect($ran)->contains(fn (array $a) => in_array($a[0] ?? '', ['tee', 'mv', 'rm', 'chmod', 'cp'], true));
}

it('refuses saving compose.yml with a reason, not a 500', function (string $file) {
    $this->actingAs($this->admin)
        ->putJson(panelFilesUrl('/content'), ['path' => $file, 'content' => "services: {}\n"])
        ->assertStatus(422)
        ->assertJsonPath('reason', 'panel_managed')
        ->assertJsonPath('message', __('errors/application.file_panel_managed', ['name' => $file]));

    expect(panelFileMutated($this->ran))->toBeFalse();
})->with(['compose.yml', 'compose.panel.yml']);

it('refuses renaming, deleting and chmod on the panel\'s files', function () {
    $this->actingAs($this->admin)
        ->putJson(panelFilesUrl('/rename'), ['path' => 'compose.yml', 'target' => 'compose.old.yml'])
        ->assertStatus(422)->assertJsonPath('reason', 'panel_managed');

    $this->actingAs($this->admin)
        ->deleteJson(panelFilesUrl(), ['path' => 'compose.yml', 'confirm' => true])
        ->assertStatus(422)->assertJsonPath('reason', 'panel_managed');

    $this->actingAs($this->admin)
        ->deleteJson(panelFilesUrl(), ['path' => 'compose.panel.yml', 'confirm' => true, 'permanent' => true])
        ->assertStatus(422)->assertJsonPath('reason', 'panel_managed');

    $this->actingAs($this->admin)
        ->putJson(panelFilesUrl('/permissions'), ['path' => 'compose.yml', 'mode' => '666'])
        ->assertStatus(422)->assertJsonPath('reason', 'panel_managed');

    expect(panelFileMutated($this->ran))->toBeFalse();
});

it('keeps them out of a bulk delete or move and says why, doing the rest', function () {
    $response = $this->actingAs($this->admin)
        ->deleteJson(panelFilesUrl(), ['paths' => ['compose.yml', 'notes.txt'], 'count' => 2, 'confirm' => true, 'permanent' => true])
        ->assertOk();

    expect($response->json('failed'))->toContain(['path' => 'compose.yml', 'reason' => 'panel_managed'])
        ->and(collect($this->ran)->contains(fn (array $a) => ($a[0] ?? '') === 'rm' && in_array('/home/dockowner/dock/public_html/compose.yml', $a, true)))->toBeFalse()
        ->and(collect($this->ran)->contains(fn (array $a) => ($a[0] ?? '') === 'rm' && in_array('/home/dockowner/dock/public_html/notes.txt', $a, true)))->toBeTrue();

    $moved = $this->actingAs($this->admin)
        ->putJson(panelFilesUrl('/rename'), ['paths' => ['compose.yml'], 'target_directory' => 'keep'])
        ->assertOk();

    expect($moved->json('failed'))->toContain(['path' => 'compose.yml', 'reason' => 'panel_managed'])
        ->and(collect($this->ran)->contains(fn (array $a) => ($a[0] ?? '') === 'mv'))->toBeFalse();
});

it('refuses a folder that holds them when the site is served from a subfolder', function () {
    $this->application->forceFill(['web_root' => 'app'])->save();

    $this->actingAs($this->admin)
        ->deleteJson(panelFilesUrl(), ['path' => 'app', 'confirm' => true])
        ->assertStatus(422)->assertJsonPath('reason', 'panel_managed');

    $this->actingAs($this->admin)
        ->putJson(panelFilesUrl('/rename'), ['path' => 'app', 'target' => 'app2'])
        ->assertStatus(422)->assertJsonPath('reason', 'panel_managed');

    expect(panelFileMutated($this->ran))->toBeFalse();
});

it('leaves a file of the same name alone on a site that is not a container', function () {
    $this->application->forceFill(['serving_profile' => 'php', 'site_type' => 'php', 'php_version' => '8.4'])->save();

    $this->actingAs($this->admin)
        ->deleteJson(panelFilesUrl(), ['path' => 'compose.yml', 'confirm' => true, 'permanent' => true])
        ->assertOk();

    expect(collect($this->ran)->contains(fn (array $a) => ($a[0] ?? '') === 'rm'))->toBeTrue();
});

it('has the message in every language', function () {
    foreach (['de', 'en', 'es', 'fr', 'hi', 'ja', 'pt', 'ru'] as $locale) {
        $text = __('errors/application.file_panel_managed', ['name' => 'compose.yml'], $locale);

        expect($text)->not->toBe('errors/application.file_panel_managed')->toContain('compose.yml');
    }
});
