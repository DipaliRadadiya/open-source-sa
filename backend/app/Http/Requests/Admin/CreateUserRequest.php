<?php

namespace App\Http\Requests\Admin;

use App\Rules\MaxBytes;
use App\Support\PasswordPolicy;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rules\Password;

class CreateUserRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user()?->isAdmin() ?? false;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:255'],
            'username' => ['required', 'string', 'alpha_dash:ascii', 'max:255', 'unique:users,username'],
            'password' => ['required', 'confirmed', Password::defaults(), new MaxBytes(PasswordPolicy::MAX_BYTES)],
            'is_admin' => ['required', 'boolean'],
            // Every user must have at least one role.
            'role_ids' => ['required', 'array', 'min:1'],
            'role_ids.*' => ['integer', 'exists:roles,id'],
        ];
    }
}
