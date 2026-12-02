<?php

use App\Jobs\DeployApplication;
use App\Models\Application;
use App\Models\SystemUser;
use App\Models\User;
use App\Services\ActivityLogger;
use App\Services\Server\Applications\ApplicationProvisioner;
use App\Services\Server\Applications\DeploymentRecorder;
use App\Services\Server\Applications\GitDeployer;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Process;
use PHPUnit\Framework\AssertionFailedError;

/*
 * A Laravel repository deployed from git with no script of its own gets Laravel's steps: composer,
 * the public storage link, and its migrations — the migrations from the second deploy on, because
 * the first runs with a `.env` just copied from `.env.example`. Any other repository deploys as
 * before, and a script the user wrote is the only thing that runs.
 */

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();

    $systemUser = SystemUser::create([
        'username' => 'larauser', 'home_path' => sys_get_temp_dir().'/sv-oss-laravel-'.getmypid(), 'shell' => '/bin/bash', 'sudo' => false,
    ]);

    $this->application = Application::forceCreate([
        'system_user_id' => $systemUser->id, 'name' => 'Shop', 'slug' => 'shop', 'domain' => 'shop.example.com',
        'site_type' => 'git', 'serving_profile' => 'php', 'php_version' => '8.4', 'web_root' => 'public',
        'status' => 'active', 'repository' => 'acme/shop', 'repository_url' => 'https://github.com/acme/shop.git',
        'branch' => 'main',
    ]);
});

/** A checkout holding exactly $files (relative to the code root). */
function fakeLaravelCheckout(array $files): void
{
    Process::fake(function ($process) use ($files) {
        $command = $process->command;
        $args = ($command[0] ?? null) === 'sudo' ? array_slice($command, 2) : $command;

        if (($args[0] ?? null) === 'test' && ($args[1] ?? null) === '-f') {
            foreach ($files as $file) {
                if (str_ends_with((string) ($args[2] ?? ''), '/'.$file)) {
                    return Process::result(exitCode: 0);
                }
            }

            return Process::result(exitCode: 1);
        }

        if (($args[0] ?? null) === 'cat' && str_contains((string) ($args[1] ?? ''), 'composer.json')) {
            return in_array('composer.json', $files, true)
                ? Process::result(output: '{"require":{"laravel/framework":"^13.0"}}')
                : Process::result(errorOutput: 'No such file or directory', exitCode: 1);
        }

        if (($args[0] ?? null) === 'curl') {
            return Process::result(output: '200');
        }

        return Process::result(exitCode: 0);
    });
}

function runLaravelDeploy(): void
{
    (new DeployApplication(test()->application->id, test()->admin->id))->handle(
        app(GitDeployer::class),
        app(ApplicationProvisioner::class),
        app(ActivityLogger::class),
        app(DeploymentRecorder::class),
    );
}

/** The script the deploy ran as the site user, or null. */
function laravelDeployScript(): ?string
{
    $found = null;

    try {
        Process::assertRan(function ($process) use (&$found) {
            $body = (string) end($process->command);
            // The deploy script, not the `.env` seeding (also `set -e`, run the same way).
            if (in_array('runuser', $process->command, true) && str_starts_with($body, 'set -e') && ! str_contains($body, "\nenv=")) {
                $found = $body;

                return true;
            }

            return false;
        });
    } catch (AssertionFailedError) {
        return null;
    }

    return $found;
}

const LARAVEL_REPO = ['artisan', 'composer.json', 'public/index.php', 'vendor/autoload.php'];

it('runs composer, the storage link and the migrations on a Laravel deploy after the first', function () {
    $this->application->update(['last_deployed_at' => now()->subDay()]);
    fakeLaravelCheckout(LARAVEL_REPO);

    runLaravelDeploy();

    $script = laravelDeployScript();

    expect($script)->toContain('composer install --no-dev')
        ->toContain("if [ ! -e public/storage ]; then\n    /usr/bin/php8.4 artisan storage:link\nfi")
        ->toContain('/usr/bin/php8.4 artisan migrate --force')
        ->and(strpos($script, 'composer install'))->toBeLessThan(strpos($script, 'artisan migrate'))
        ->and($this->application->fresh()->failed_reason)->toBeNull();
});

it('leaves the migrations out of the first deploy, and says why in the deploy log', function () {
    fakeLaravelCheckout(LARAVEL_REPO);

    runLaravelDeploy();

    $script = laravelDeployScript();

    expect($script)->toContain('composer install --no-dev')
        ->toContain('artisan storage:link')
        ->not->toContain('artisan migrate')
        ->toContain('Set your database on the Environment screen, then deploy again');
});

it('fails the deploy when the migrations fail', function () {
    $this->application->update(['last_deployed_at' => now()->subDay()]);
    fakeLaravelCheckout(LARAVEL_REPO);
    Process::fake(function ($process) {
        $script = (string) end($process->command);
        if (in_array('runuser', $process->command, true) && str_contains($script, 'artisan migrate')) {
            return Process::result(errorOutput: 'SQLSTATE[HY000] [1045] Access denied', exitCode: 1);
        }

        $args = ($process->command[0] ?? null) === 'sudo' ? array_slice($process->command, 2) : $process->command;
        if (($args[0] ?? null) === 'test' && ($args[1] ?? null) === '-f') {
            foreach (LARAVEL_REPO as $file) {
                if (str_ends_with((string) ($args[2] ?? ''), '/'.$file)) {
                    return Process::result(exitCode: 0);
                }
            }

            return Process::result(exitCode: 1);
        }

        return ($args[0] ?? null) === 'curl' ? Process::result(output: '200') : Process::result(exitCode: 0);
    });

    runLaravelDeploy();

    expect($this->application->fresh()->failed_step)->toBe('script');
});

it('does not add Laravel\'s steps to a repository that is not Laravel', function (array $files) {
    $this->application->update(['last_deployed_at' => now()->subDay()]);
    fakeLaravelCheckout($files);

    runLaravelDeploy();

    // The deploy before this change: composer alone.
    expect((string) laravelDeployScript())->toContain('composer install --no-dev')->not->toContain('artisan');
})->with([
    'plain composer project' => [['composer.json', 'vendor/autoload.php', 'index.php']],
    'Statamic' => [['artisan', 'please', 'composer.json', 'vendor/autoload.php']],
    'Craft' => [['artisan', 'craft', 'composer.json', 'vendor/autoload.php']],
    'Symfony' => [['bin/console', 'composer.json', 'vendor/autoload.php']],
]);

it('runs only the user\'s own script on a Laravel repository', function () {
    $this->application->update(['last_deployed_at' => now()->subDay(), 'deploy_script' => "cd {path}\necho mine"]);
    fakeLaravelCheckout(LARAVEL_REPO);

    runLaravelDeploy();

    expect(laravelDeployScript())->toContain('echo mine')
        ->not->toContain('artisan')
        ->not->toContain('composer install');
});

it('never runs them for a site that is not served by PHP', function () {
    $this->application->update(['serving_profile' => 'static', 'last_deployed_at' => now()->subDay()]);
    fakeLaravelCheckout(LARAVEL_REPO);

    runLaravelDeploy();

    expect((string) laravelDeployScript())->not->toContain('artisan');
});

describe('the Deployment screen', function () {
    it('suggests the Laravel steps for a Laravel checkout', function () {
        $this->application->update(['last_commit' => 'abc1234']);
        fakeLaravelCheckout(LARAVEL_REPO);

        $default = $this->actingAs($this->admin)
            ->getJson("/api/applications/{$this->application->id}/deployments")
            ->assertOk()
            ->json('settings.default_deploy_script');

        expect($default)->toStartWith("cd {path}\ncomposer install")
            ->toContain('{php} artisan storage:link')
            ->toContain('{php} artisan migrate --force');
    });

    it('keeps the PHP suggestion for a checkout that is not Laravel', function () {
        $this->application->update(['last_commit' => 'abc1234']);
        fakeLaravelCheckout(['composer.json', 'index.php']);

        $default = $this->actingAs($this->admin)
            ->getJson("/api/applications/{$this->application->id}/deployments")
            ->json('settings.default_deploy_script');

        expect($default)->toContain('if [ -f composer.json ]')->not->toContain('artisan');
    });

    it('does not call a saved copy of the old PHP suggestion the user\'s own script', function () {
        $this->application->update([
            'last_commit' => 'abc1234',
            'deploy_script' => (string) config('server.deployments.default_scripts.php'),
        ]);
        fakeLaravelCheckout(LARAVEL_REPO);

        expect($this->actingAs($this->admin)
            ->getJson("/api/applications/{$this->application->id}/deployments")
            ->json('settings.deploy_script_customised'))->toBeFalse();
    });
});

it('says why the migrations were skipped in every language', function () {
    foreach (glob(lang_path('*/deployment.php')) as $file) {
        expect((require $file))->toHaveKey('laravel_migrate_skipped');
    }
});
