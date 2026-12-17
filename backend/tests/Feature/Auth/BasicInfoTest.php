<?php

use App\Models\User;

it('reports registration open when no users exist', function () {
    $response = $this->getJson('/api/basic-info');

    $response->assertOk()
        ->assertJsonPath('basic_info.registration_open', true)
        ->assertJsonStructure(['basic_info' => ['registration_open', 'app_version', 'locales_available', 'cookie_auth_enabled']]);
});

it('reports registration closed once a user exists', function () {
    User::factory()->admin()->create();

    $response = $this->getJson('/api/basic-info');

    $response->assertOk()->assertJsonPath('basic_info.registration_open', false);
});

it('reports the same version as /health', function () {
    $health = $this->getJson('/api/health')->assertOk()->json('health.version');

    expect($this->getJson('/api/basic-info')->json('basic_info.app_version'))->toBe($health);
});

it('tells the sign-up form what a password has to be', function () {
    // The rule existed and no endpoint stated it, so a form wanting to say
    // "10 characters, mixed case, a number" had to hardcode that sentence —
    // and would keep promising the old policy after the rule changed.
    $policy = $this->getJson('/api/basic-info')
        ->assertOk()
        ->json('basic_info.password_policy');

    expect($policy)->toBe([
        'min_length' => 10,
        'max_bytes' => 72,
        'requires_mixed_case' => true,
        'requires_number' => true,
        'requires_symbol' => false,
    ]);
});

it('agrees with the register endpoint about whether registration is open', function () {
    // basic-info counted every user while registration is gated on non-system
    // ones, so a panel holding only machine accounts reported registration
    // closed while POST /auth/register would have accepted one — the sign-up
    // screen hidden on a panel with no administrator and no other way in.
    User::factory()->create(['is_system' => true]);

    $this->getJson('/api/basic-info')
        ->assertOk()
        ->assertJsonPath('basic_info.registration_open', true);
});

it('closes registration once a real user exists', function () {
    User::factory()->create(['is_system' => false]);

    $this->getJson('/api/basic-info')
        ->assertOk()
        ->assertJsonPath('basic_info.registration_open', false);
});
