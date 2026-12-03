<?php

use App\Models\Application;
use App\Models\ApplicationRun;
use App\Models\PanelUpdate;
use App\Models\RuntimeInstall;
use App\Models\SystemUser;
use App\Models\User;
use Database\Seeders\PermissionSeeder;
use Illuminate\Support\Carbon;

/*
 * One queue worker runs every job in turn, so a 6-minute n8n install made a phpMyAdmin install
 * sit as "waiting" with no reason given (junior QA, 2026-12-02). A waiting job now says where it
 * is in line and what the worker is busy with.
 */
beforeEach(function () {
    $this->seed(PermissionSeeder::class);
    $this->admin = User::factory()->admin()->create();
    $this->systemUser = SystemUser::create(['username' => 'line', 'home_path' => '/home/line']);
});

function lineSite(string $name): Application
{
    return Application::forceCreate([
        'system_user_id' => test()->systemUser->id,
        'name' => $name, 'slug' => strtolower($name), 'domain' => strtolower($name).'.test', 'site_type' => 'php',
        'serving_profile' => 'php', 'status' => 'pending', 'web_root' => '/',
    ]);
}

function lineInstall(Application $site, string $status, Carbon $at): ApplicationRun
{
    return ApplicationRun::forceCreate([
        'application_id' => $site->id, 'kind' => ApplicationRun::INSTALL, 'status' => $status,
        'started_at' => $status === ApplicationRun::RUNNING ? $at : null,
        'created_at' => $at, 'updated_at' => $at,
    ]);
}

/** @return array<string, array<string, mixed>> keyed by the subject's name */
function lineFeed(User $user): array
{
    return collect(test()->actingAs($user)->getJson('/api/operations?active=1')->assertOk()->json('operations'))
        ->keyBy(fn (array $row) => $row['subject']['name'] ?? $row['kind'])
        ->all();
}

it('gives each waiting job its place in line and names what the worker is on', function () {
    lineInstall(lineSite('n8n'), ApplicationRun::RUNNING, now()->subMinutes(6));
    lineInstall(lineSite('phpMyAdmin'), ApplicationRun::QUEUED, now()->subMinutes(5));
    lineInstall(lineSite('Laravel'), ApplicationRun::QUEUED, now()->subMinutes(4));

    $ops = lineFeed($this->admin);

    expect($ops['phpMyAdmin']['queue_position'])->toBe(1)
        ->and($ops['Laravel']['queue_position'])->toBe(2)
        ->and($ops['phpMyAdmin']['waiting_for']['kind'])->toBe('application_install')
        ->and($ops['phpMyAdmin']['waiting_for']['subject']['name'])->toBe('n8n')
        // The running job itself is not in line.
        ->and($ops['n8n']['queue_position'])->toBeNull()
        ->and($ops['n8n']['waiting_for'])->toBeNull();
});

it('counts jobs of every kind in the line, in the order they were asked for', function () {
    RuntimeInstall::forceCreate(['runtime' => 'php', 'version' => '8.2', 'status' => 'installing',
        'started_at' => now()->subMinutes(5), 'created_at' => now()->subMinutes(5), 'updated_at' => now()->subMinutes(5)]);
    lineInstall(lineSite('phpMyAdmin'), ApplicationRun::QUEUED, now()->subMinutes(3));

    $ops = lineFeed($this->admin);

    expect($ops['PHP 8.2']['queue_position'])->toBe(1)
        ->and($ops['phpMyAdmin']['queue_position'])->toBe(2)
        // Nothing the list knows of is running.
        ->and($ops['phpMyAdmin']['waiting_for'])->toBeNull()
        // Asked for and not picked up: waiting, not running (it said "running" before).
        ->and($ops['PHP 8.2']['state'])->toBe('waiting');
});

it('takes a PHP install the worker has picked up as running, not in line', function () {
    RuntimeInstall::forceCreate(['runtime' => 'php', 'version' => '8.2', 'status' => 'installing',
        'started_at' => now()->subMinutes(5), 'picked_up_at' => now()->subMinutes(4)]);
    lineInstall(lineSite('phpMyAdmin'), ApplicationRun::QUEUED, now()->subMinutes(3));

    $ops = lineFeed($this->admin);

    expect($ops['PHP 8.2']['state'])->toBe('running')
        ->and($ops['phpMyAdmin']['queue_position'])->toBe(1)
        ->and($ops['phpMyAdmin']['waiting_for']['subject']['name'])->toBe('PHP 8.2');
});

it('counts a job the user cannot see, but never names it', function () {
    lineInstall(lineSite('Secret'), ApplicationRun::RUNNING, now()->subMinutes(6));
    lineInstall(lineSite('Hidden'), ApplicationRun::QUEUED, now()->subMinutes(5));
    RuntimeInstall::forceCreate(['runtime' => 'php', 'version' => '8.2', 'status' => 'installing',
        'started_at' => now()->subMinutes(4), 'created_at' => now()->subMinutes(4), 'updated_at' => now()->subMinutes(4)]);

    $phpOnly = User::factory()->create();
    grantPermission($phpOnly, 'php');

    $ops = lineFeed($phpOnly);

    expect(array_keys($ops))->toBe(['PHP 8.2'])
        ->and($ops['PHP 8.2']['queue_position'])->toBe(2)
        ->and($ops['PHP 8.2']['waiting_for']['kind'])->toBe('application_install')
        ->and($ops['PHP 8.2']['waiting_for']['subject'])->toBeNull();
});

it('does not put the panel update in line: it does not run on the queue worker', function () {
    PanelUpdate::forceCreate(['status' => 'pending', 'created_at' => now()->subMinutes(5), 'updated_at' => now()->subMinutes(5)]);
    lineInstall(lineSite('phpMyAdmin'), ApplicationRun::QUEUED, now()->subMinutes(3));

    $ops = lineFeed($this->admin);

    expect($ops['panel_update']['queue_position'])->toBeNull()
        ->and($ops['phpMyAdmin']['queue_position'])->toBe(1);
});
