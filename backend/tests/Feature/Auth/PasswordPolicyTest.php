<?php

use App\Models\User;
use App\Support\PasswordPolicy;
use Database\Seeders\PermissionSeeder;

/**
 * The password policy the API advertises is the one it enforces.
 */
beforeEach(fn () => $this->seed(PermissionSeeder::class));

it('enforces exactly the policy it advertises', function () {
    // The two must not be able to drift: a described policy that validation
    // does not apply is worse than no description.
    $described = PasswordPolicy::describe();

    $this->postJson('/api/auth/register', [
        'name' => 'Ada', 'username' => 'ada',
        // One short of the advertised minimum, and otherwise valid.
        'password' => str_repeat('Aa1', 3), 'password_confirmation' => str_repeat('Aa1', 3),
    ])->assertStatus(422)->assertJsonValidationErrors('password');

    expect(strlen(str_repeat('Aa1', 3)))->toBeLessThan($described['min_length']);
});

it('refuses a password longer than the 72 bytes bcrypt reads, and accepts exactly 72', function () {
    // bcrypt cuts at 72 bytes: any password sharing the first 72 would sign in too.
    $long = 'Aa1'.str_repeat('x', 70); // 73 bytes, otherwise valid
    $this->postJson('/api/auth/register', [
        'name' => 'Ada', 'username' => 'ada', 'password' => $long, 'password_confirmation' => $long,
    ])->assertStatus(422)->assertJsonValidationErrors('password');

    // 39 characters, 74 bytes: a character limit would let it through.
    $multibyte = 'Aa1'.str_repeat('é', 35).'x';
    expect(strlen($multibyte))->toBeGreaterThan(PasswordPolicy::MAX_BYTES);
    $this->postJson('/api/auth/register', [
        'name' => 'Ada', 'username' => 'ada', 'password' => $multibyte, 'password_confirmation' => $multibyte,
    ])->assertStatus(422)->assertJsonValidationErrors('password');

    $exact = 'Aa1'.str_repeat('x', 69);
    $this->postJson('/api/auth/register', [
        'name' => 'Ada', 'username' => 'ada', 'password' => $exact, 'password_confirmation' => $exact,
    ])->assertSuccessful();
});

it('refuses a changed password longer than 72 bytes', function () {
    $user = User::factory()->create(['password' => 'OldPassword123']);
    $long = 'Aa1'.str_repeat('x', 70);

    $this->actingAs($user)->putJson('/api/auth/password', [
        'current_password' => 'OldPassword123', 'password' => $long, 'password_confirmation' => $long,
    ])->assertStatus(422)->assertJsonValidationErrors('password');
});
