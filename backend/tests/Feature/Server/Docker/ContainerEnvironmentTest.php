<?php

use App\Exceptions\Server\Application\ProvisioningFailedException;
use App\Models\Application;
use App\Models\ApplicationRun;
use App\Models\ServerCapability;
use App\Models\SystemUser;
use App\Models\User;
use App\Services\Server\Applications\ContainerEnvFile;
use App\Services\Server\Applications\ContainerSupervisor;
use App\Services\Server\Applications\ProcessSupervisor;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\Process;

/*
 * The Environment screen on a container site.
 *
 * A container created from an image reads its variables from the site's `.env`: the generated
 * compose file loads it with `env_file`, and the variables typed at create are written there.
 * The screen is offered only where the compose file really loads that file, it edits exactly
 * that file, and a save recreates the container (a restart keeps the old values).
 */

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();

    ServerCapability::query()->delete();
    ServerCapability::create([
        'stack' => 'docker', 'web_server' => 'nginx',
        'capabilities' => ['php' => true, 'node' => false, 'serving_profiles' => ['docker']],
        'source' => 'installer', 'verified_at' => now(),
    ]);

    $this->systemUser = SystemUser::create(['username' => 'boxer', 'home_path' => '/home/boxer']);

    $this->application = Application::forceCreate([
        'system_user_id' => $this->systemUser->id,
        'name' => 'Box', 'slug' => 'box', 'domain' => 'box.test',
        'site_type' => 'docker', 'serving_profile' => 'docker', 'web_root' => '',
        'image' => 'nginx:1.27-alpine', 'container_port' => 80, 'app_port' => 20011,
        'status' => 'active',
    ]);

    $this->envPath = $this->application->envPath();
    $this->disk = [$this->envPath => "COMPANY=acme\n"];
    $this->written = new ArrayObject;
});

/** A server whose files are `$this->disk`; writes are recorded per path. */
function fakeContainerEnvBox(): void
{
    Process::fake(function ($process) {
        $args = $process->command;

        while (in_array($args[0] ?? '', ['sudo', '-n', 'env'], true) || str_contains($args[0] ?? '', '=')) {
            array_shift($args);
        }

        if (($args[0] ?? '') === 'runuser') {
            $args = array_slice($args, 4);
        }

        $disk = test()->disk;

        return match ($args[0] ?? '') {
            'test' => Process::result(exitCode: array_key_exists($args[2] ?? '', $disk) ? 0 : 1),
            'cat' => array_key_exists($args[1] ?? '', $disk)
                ? Process::result(output: $disk[$args[1]])
                : Process::result(errorOutput: 'No such file', exitCode: 1),
            // Written to `<path>.panel-tmp`, then renamed: recorded under the final name.
            'tee' => (function () use ($args, $process) {
                test()->written[end($args)] = $process->input ?? '';

                return Process::result(exitCode: 0);
            })(),
            'mv' => (function () use ($args) {
                test()->written[$args[2]] = test()->written[$args[1]] ?? null;
                unset(test()->written[$args[1]]);

                return Process::result(exitCode: 0);
            })(),
            default => Process::result(exitCode: 0),
        };
    });
}

function containerEnvUrl(): string
{
    return '/api/applications/'.test()->application->id.'/environment';
}

function containerSidebar(Application $application): array
{
    return collect(
        test()->actingAs(test()->admin)
            ->getJson('/api/permissions?level=application&application_id='.$application->id)
            ->json('permissions')
    )->pluck('name')->all();
}

it('offers Environment on a container created from an image', function () {
    expect(containerSidebar($this->application))->toContain('app_environment')->toContain('app_compose');
});

it('does not offer Environment on a one-click app, whose variables are in its compose file', function () {
    $ghost = Application::forceCreate([
        'system_user_id' => $this->systemUser->id,
        'name' => 'Ghost', 'slug' => 'ghosty', 'domain' => 'ghosty.test',
        'site_type' => 'ghost', 'serving_profile' => 'docker', 'web_root' => '',
        'app_port' => 20012, 'status' => 'active',
    ]);

    expect(containerSidebar($ghost))->not->toContain('app_environment')->toContain('app_compose');
});

it('follows a pasted compose file: offered only when it loads the site\'s env file', function (string $envFile, bool $offered) {
    $this->application->forceFill([
        'compose' => "services:\n  app:\n    image: nginx\n{$envFile}    ports:\n      - \"127.0.0.1:20011:80\"\n",
    ])->save();

    expect(app(ContainerEnvFile::class)->loadedBy($this->application->fresh()))->toBe($offered);
})->with([
    'no env_file' => ['', false],
    'absolute path, string' => [fn () => '    env_file: '.test()->envPath."\n", true],
    'absolute path, list' => [fn () => '    env_file:'."\n      - ".test()->envPath."\n", true],
    'long form' => [fn () => '    env_file:'."\n      - path: ".test()->envPath."\n        required: false\n", true],
    'relative to the compose file' => [fn () => '    env_file: '.relativeEnvPath()."\n", true],
    'another file' => ["    env_file: ./other.env\n", false],
    'a variable' => ["    env_file: \${ENV_PATH}\n", false],
]);

/** The site's env file written relative to the compose file's directory (the document root). */
function relativeEnvPath(): string
{
    $from = explode('/', trim(test()->application->documentRoot(), '/'));
    $to = explode('/', trim(test()->envPath, '/'));

    while ($from !== [] && $to !== [] && $from[0] === $to[0]) {
        array_shift($from);
        array_shift($to);
    }

    return str_repeat('../', count($from)).implode('/', $to);
}

it('sends the same answer in the application itself, for clients that build their own menu', function () {
    // Central cannot read the compose file; `features` carries OSS's per-app answer.
    $ghost = Application::forceCreate([
        'system_user_id' => $this->systemUser->id,
        'name' => 'Ghost', 'slug' => 'ghosty', 'domain' => 'ghosty.test',
        'site_type' => 'ghost', 'serving_profile' => 'docker', 'web_root' => '',
        'app_port' => 20012, 'status' => 'active',
    ]);

    $features = fn (Application $app) => test()->actingAs(test()->admin)
        ->getJson('/api/applications/'.$app->id)->assertOk()->json('application.features');

    expect($features($this->application))->toContain('app_environment')->toContain('app_compose')
        ->and($features($ghost))->not->toContain('app_environment')->toContain('app_compose')
        ->and(collect(test()->actingAs(test()->admin)->getJson('/api/applications')->assertOk()->json('applications'))
            ->firstWhere('id', $this->application->id)['features'] ?? null)->toContain('app_environment');
});

it('does not offer it for unreadable compose text', function () {
    $this->application->forceFill(['compose' => "services: [unclosed\n"])->save();

    expect(app(ContainerEnvFile::class)->loadedBy($this->application->fresh()))->toBeFalse();
});

it('edits exactly the file the compose file loads, never a .env among the site files', function () {
    // A `.env` in the served files would be what a PHP site's editor opens; nothing in a container
    // reads it.
    $this->disk[$this->application->codePath().'/.env'] = "DECOY=1\n";
    fakeContainerEnvBox();

    $response = $this->actingAs($this->admin)->getJson(containerEnvUrl())->assertOk();

    expect($response->json('environment.path'))->toBe($this->envPath)
        ->and($response->json('environment.raw'))->toBe("COMPANY=acme\n")
        // A save only takes effect after the container is recreated; the button says so.
        ->and($response->json('environment.requires_restart'))->toBeTrue();
});

it('recreates the container after a save', function () {
    fakeContainerEnvBox();

    $containers = Mockery::mock(ContainerSupervisor::class);
    $containers->shouldReceive('apply')->once()
        ->withArgs(fn (Application $app, string $root) => $app->is($this->application) && $root === $this->application->documentRoot());
    $this->app->instance(ContainerSupervisor::class, $containers);

    // Never `compose restart`/a process restart: both keep the values the container was created with.
    $processes = Mockery::mock(ProcessSupervisor::class)->makePartial();
    $processes->shouldNotReceive('restart');
    $this->app->instance(ProcessSupervisor::class, $processes);

    $response = $this->actingAs($this->admin)
        ->putJson(containerEnvUrl(), ['raw' => "COMPANY=globex\n", 'restart' => true])
        ->assertOk();

    expect($response->json('restarted'))->toBeTrue()
        ->and($this->written->getArrayCopy())->toHaveKey($this->envPath)
        ->and($this->written[$this->envPath])->toBe("COMPANY=globex\n");
});

it('saves without recreating when the user did not ask for it', function () {
    fakeContainerEnvBox();

    $containers = Mockery::mock(ContainerSupervisor::class);
    $containers->shouldNotReceive('apply');
    $this->app->instance(ContainerSupervisor::class, $containers);

    $this->actingAs($this->admin)
        ->putJson(containerEnvUrl(), ['raw' => "COMPANY=globex\n", 'restart' => false])
        ->assertOk()
        ->assertJsonPath('restarted', false);
});

it('reports a container that did not come back, with the file still saved', function () {
    fakeContainerEnvBox();

    $containers = Mockery::mock(ContainerSupervisor::class);
    $containers->shouldReceive('apply')->once()
        ->andThrow(new ProvisioningFailedException('container_start', 'ref'));
    $this->app->instance(ContainerSupervisor::class, $containers);

    $this->actingAs($this->admin)
        ->putJson(containerEnvUrl(), ['raw' => "COMPANY=globex\n", 'restart' => true])
        ->assertOk()
        ->assertJsonPath('restarted', false);

    expect($this->written[$this->envPath])->toBe("COMPANY=globex\n");
});

it('refuses a save while a pull and redeploy is running', function () {
    fakeContainerEnvBox();

    ApplicationRun::forceCreate([
        'application_id' => $this->application->id,
        'kind' => ApplicationRun::CONTAINER_REDEPLOY,
        'status' => ApplicationRun::IN_FLIGHT[0],
    ]);

    $this->actingAs($this->admin)
        ->putJson(containerEnvUrl(), ['raw' => "COMPANY=globex\n", 'restart' => true])
        ->assertStatus(409);

    expect($this->written->getArrayCopy())->toBe([]);
});
