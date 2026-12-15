<?php

namespace App\Support;

use App\Rules\MaxBytes;
use Illuminate\Validation\Rules\Password;

/**
 * What the panel requires of a password, in one place and in two forms.
 *
 * `rule()` is what validation enforces. `describe()` is the same numbers as data, so a client
 * can show the requirements instead of hardcoding them and drifting when the rule changes.
 *
 * Deliberately not `uncompromised()`: it queries haveibeenpwned on every submission, and a
 * self-hosted panel without outbound access must not fail a registration because of it.
 */
class PasswordPolicy
{
    public const MIN_LENGTH = 10;

    /**
     * Panel passwords are hashed with bcrypt, which reads only the first 72 bytes: a longer one is
     * cut silently, so another password with the same first 72 bytes would sign in too. Applied
     * with {@see MaxBytes} on the panel-user forms only, not in `rule()`, which also
     * guards Linux account passwords (hashed differently, no such limit).
     */
    public const MAX_BYTES = 72;

    public static function rule(): Password
    {
        return Password::min(self::MIN_LENGTH)->mixedCase()->numbers();
    }

    /**
     * The policy as data, for a client that wants to state it up front.
     *
     * Booleans rather than a sentence: the wording belongs to the client, in its own locale.
     *
     * @return array<string, int|bool>
     */
    public static function describe(): array
    {
        return [
            'min_length' => self::MIN_LENGTH,
            'max_bytes' => self::MAX_BYTES,
            'requires_mixed_case' => true,
            'requires_number' => true,
            'requires_symbol' => false,
        ];
    }
}
