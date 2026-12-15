<?php

namespace App\Http\Requests\Auth;

use App\Rules\MaxBytes;
use App\Support\PasswordPolicy;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rules\Password;

class UpdatePasswordRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'current_password' => ['required', 'current_password'],
            // The same password was accepted as a "change".
            'password' => ['required', 'confirmed', 'different:current_password', Password::defaults(), new MaxBytes(PasswordPolicy::MAX_BYTES)],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            'password.different' => __('auth.password_unchanged'),
        ];
    }
}
