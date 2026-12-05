<?php

use App\Models\ActivityLog;
use App\Models\SshKey;
use App\Models\SystemUser;
use App\Models\User;
use App\Services\Server\SshKeyManager;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Illuminate\Testing\TestResponse;
use phpseclib3\Crypt\Common\PrivateKey;
use phpseclib3\Crypt\PublicKeyLoader;
use phpseclib3\Exception\NoKeyLoadedException;

/*
| POST /ssh-keys/generate (2026-12-05): a new key pair, the public half installed on system users
| through the same path as a pasted key, the private half returned once and kept nowhere.
*/

/**
 * authorized_keys reads and writes go to disk under a temp home; `tee` fails for any user
 * named in `$failFor`.
 */
function fakeGenerateServer(array $failFor = []): void
{
    Process::fake(function ($process) use ($failFor) {
        $cmd = $process->command;
        $user = ($cmd[0] ?? '') === 'runuser' ? $cmd[2] : null;

        if ($user !== null) {
            $cmd = array_slice($cmd, 4);
        }

        return match ($cmd[0] ?? '') {
            'mkdir' => tap(Process::result(), fn () => File::ensureDirectoryExists(end($cmd), 0700)),
            'cat' => File::exists($cmd[1])
                ? Process::result(output: File::get($cmd[1]))
                : Process::result(exitCode: 1, errorOutput: "cat: {$cmd[1]}: No such file or directory"),
            'tee' => in_array($user, $failFor, true)
                ? Process::result(exitCode: 1, errorOutput: 'tee: Permission denied')
                : tap(Process::result(), fn () => File::put($cmd[1], (string) $process->input)),
            'ufw' => Process::result(output: "Status: inactive\n"),
            default => Process::result(),
        };
    });
}

function generatedKeysFile(SystemUser $user): string
{
    $file = $user->home_path.'/.ssh/authorized_keys';

    return File::exists($file) ? File::get($file) : '';
}

function generateKey(array $body): TestResponse
{
    return test()->actingAs(test()->admin)->postJson('/api/ssh-keys/generate', $body);
}

beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->home = storage_path('framework/testing/generate-keys');
    $this->admin = User::factory()->admin()->create();
    $this->alice = SystemUser::create(['username' => 'alice', 'home_path' => $this->home.'/alice', 'shell' => '/bin/bash', 'ssh_access' => true]);
    $this->bob = SystemUser::create(['username' => 'bob', 'home_path' => $this->home.'/bob', 'shell' => '/bin/bash', 'ssh_access' => true]);
    fakeGenerateServer();
});

afterEach(fn () => File::deleteDirectory($this->home));

it('makes an Ed25519 pair, installs the public half on every user, and returns the private half', function () {
    $response = generateKey(['name' => 'Dipali laptop', 'system_user_ids' => [$this->alice->id, $this->bob->id]])
        ->assertCreated()
        ->assertJsonPath('type', 'ed25519')
        ->assertJsonPath('results.0.status', 'added')
        ->assertJsonPath('results.1.status', 'added');

    $public = $response->json('public_key');
    $private = PublicKeyLoader::load($response->json('private_key'));

    expect($private)->toBeInstanceOf(PrivateKey::class)
        // The private key opens exactly the key that was installed.
        ->and($private->getPublicKey()->toString('OpenSSH', ['comment' => 'Dipali laptop']))->toBe($public)
        ->and($public)->toStartWith('ssh-ed25519 ')->toEndWith(' Dipali laptop')
        ->and($response->json('private_key'))->toStartWith('-----BEGIN OPENSSH PRIVATE KEY-----')->toEndWith("-----\n")
        ->and($response->json('fingerprint'))->toBe(app(SshKeyManager::class)->fingerprint($public))
        ->and(generatedKeysFile($this->alice))->toContain($public)
        ->and(generatedKeysFile($this->bob))->toContain($public);

    // A private key must not sit in a browser or proxy cache.
    expect($response->headers->get('Cache-Control'))->toContain('no-store');
});

it('makes an RSA 4096 key on request', function () {
    $response = generateKey(['name' => 'old client', 'type' => 'rsa', 'system_user_ids' => [$this->alice->id]])->assertCreated();

    $private = PublicKeyLoader::load($response->json('private_key'));

    expect($response->json('public_key'))->toStartWith('ssh-rsa ')
        ->and($private->getLength())->toBe(4096)
        ->and(generatedKeysFile($this->alice))->toContain($response->json('public_key'));
});

it('encrypts the private key with the passphrase', function () {
    $key = generateKey(['name' => 'k', 'passphrase' => 'correct horse', 'system_user_ids' => [$this->alice->id]])
        ->assertCreated()
        ->json('private_key');

    expect(fn () => PublicKeyLoader::load($key))->toThrow(NoKeyLoadedException::class)
        ->and(PublicKeyLoader::load($key, 'correct horse'))->toBeInstanceOf(PrivateKey::class);
});

it('keeps the private key nowhere: not in a row, not in the activity log', function () {
    $private = generateKey(['name' => 'k', 'passphrase' => 'correct horse', 'system_user_ids' => [$this->alice->id]])
        ->assertCreated()
        ->json('private_key');

    // The base64 body, which is what any copy would contain.
    $body = explode("\n", $private)[1];

    expect(SshKey::query()->get()->toJson())->not->toContain($body)->not->toContain('PRIVATE KEY')
        ->and(ActivityLog::query()->get()->toJson())->not->toContain($body)->not->toContain('PRIVATE KEY')->not->toContain('correct horse')
        // Activity names the key the way a pasted one is named.
        ->and(ActivityLog::query()->where('type', 'system_user')->where('action', 'ssh_key_added')->count())->toBe(1);
});

it('reports a user it could not reach and still hands the key out for the others', function () {
    fakeGenerateServer(failFor: ['bob']);

    $response = generateKey(['name' => 'k', 'system_user_ids' => [$this->alice->id, $this->bob->id]])
        ->assertCreated()
        ->assertJsonPath('results.0.status', 'added')
        ->assertJsonPath('results.1.status', 'failed');

    expect($response->json('private_key'))->toStartWith('-----BEGIN OPENSSH PRIVATE KEY-----')
        ->and($response->json('results.1.reference'))->not->toBeEmpty();
});

it('hands out no private key when it could be installed nowhere', function () {
    fakeGenerateServer(failFor: ['alice', 'bob']);

    $response = generateKey(['name' => 'k', 'system_user_ids' => [$this->alice->id, $this->bob->id]])
        ->assertStatus(500)
        ->assertJsonPath('private_key', null)
        ->assertJsonPath('message', __('errors/system-user.ssh_key_generate_failed'))
        ->assertJsonPath('results.0.status', 'failed');

    expect($response->headers->get('Cache-Control'))->toContain('no-store')
        ->and(SshKey::query()->count())->toBe(0);
});

it('makes a new key on every call', function () {
    $first = generateKey(['name' => 'k', 'system_user_ids' => [$this->alice->id]])->json('public_key');
    $second = generateKey(['name' => 'k', 'system_user_ids' => [$this->alice->id]])->json('public_key');

    expect($first)->not->toBe($second)
        ->and($this->alice->sshKeys()->count())->toBe(2);
});

it('lets only someone who may manage system users generate a key', function () {
    $viewer = User::factory()->create();
    grantPermission($viewer, 'system_user');

    $this->actingAs($viewer)
        ->postJson('/api/ssh-keys/generate', ['name' => 'k', 'system_user_ids' => [$this->alice->id]])
        ->assertForbidden();

    // The guard remembers the user above; forget it to ask as nobody.
    auth()->forgetGuards();
    $this->postJson('/api/ssh-keys/generate', ['name' => 'k', 'system_user_ids' => [$this->alice->id]])->assertUnauthorized();

    expect(SshKey::query()->count())->toBe(0);
});

it('refuses bad input', function (array $body, string $field) {
    generateKey($body + ['name' => 'k', 'system_user_ids' => [$this->alice->id]])
        ->assertUnprocessable()
        ->assertJsonValidationErrors($field);

    expect(SshKey::query()->count())->toBe(0);
})->with([
    'no label' => [['name' => ''], 'name'],
    'label on two lines' => [['name' => "a\nssh-ed25519 AAAA evil"], 'name'],
    'unknown type' => [['type' => 'dsa'], 'type'],
    'short passphrase' => [['passphrase' => 'short'], 'passphrase'],
    'no users' => [['system_user_ids' => []], 'system_user_ids'],
    'unknown user' => [['system_user_ids' => [999]], 'system_user_ids.0'],
]);
