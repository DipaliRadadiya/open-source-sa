<?php

namespace App\Rules;

use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/**
 * Refuses a string longer than `$max` bytes (not characters).
 *
 * For a value hashed with bcrypt, which reads only the first 72 bytes: a longer password is
 * silently cut, so any other password with the same first 72 bytes is accepted too. Bytes, not
 * characters, because a multibyte character counts as several.
 */
class MaxBytes implements ValidationRule
{
    public function __construct(private int $max) {}

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (is_string($value) && strlen($value) > $this->max) {
            $fail('validation.max_bytes')->translate(['max' => $this->max]);
        }
    }
}
