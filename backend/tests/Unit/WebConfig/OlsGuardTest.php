<?php

use App\Contracts\WebServerDriver;
use App\Models\Application;
use App\Models\SystemUser;
use App\Services\Server\WebConfig\DirectiveGuard;
use App\Services\Server\WebServers\WebServerManager;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

uses(TestCase::class, RefreshDatabase::class);

/*
 * OpenLiteSpeed's own words: `certChain` is a 0/1 switch, not a path (found live, 2026-12-03),
 * while `path` / `cmd` and paths outside the site are still refused.
 */
function olsGuard(string $line): array
{
    $driver = Mockery::mock(WebServerDriver::class);
    $driver->shouldReceive('name')->andReturn('openlitespeed');
    $driver->shouldReceive('logPaths')->andReturn(['access' => '/home/olsu/site/logs/access.log']);
    $manager = Mockery::mock(WebServerManager::class);
    $manager->shouldReceive('driver')->andReturn($driver);

    $user = SystemUser::create(['username' => 'olsu', 'home_path' => '/home/olsu']);
    $application = Application::forceCreate(['system_user_id' => $user->id, 'name' => 'S', 'slug' => 's', 'domain' => 's.test',
        'site_type' => 'php', 'serving_profile' => 'php', 'web_root' => '/', 'status' => 'active']);

    return array_column((new DirectiveGuard($manager))->refusals($application, ['/v' => $line."\n"], []), 'reason');
}

it('lets certChain be switched', fn () => expect(olsGuard('  certChain               1'))->toBe([]));
it('refuses a processor binary', fn () => expect(olsGuard('  path                    /tmp/evil'))->toBe(['directive']));
it('refuses a vhRoot outside the home', fn () => expect(olsGuard('vhRoot /etc/'))->toBe(['outside_home']));
it('allows a vhRoot inside the home', fn () => expect(olsGuard('vhRoot /home/olsu/site/'))->toBe([]));
it('refuses a key outside the certificate folders', fn () => expect(olsGuard('  keyFile /root/.ssh/id_rsa'))->toBe(['certificate_path']));
