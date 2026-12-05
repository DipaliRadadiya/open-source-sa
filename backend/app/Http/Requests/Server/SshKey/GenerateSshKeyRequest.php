<?php

namespace App\Http\Requests\Server\SshKey;

use App\Rules\SingleLine;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class GenerateSshKeyRequest extends FormRequest
{
    public function authorize(): bool
    {
        // Route middleware `permission:system_user,manage` is the gate.
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            // Also the key's comment, so one line: authorized_keys is line-oriented.
            'name' => ['required', 'string', 'max:255', new SingleLine],
            'system_user_ids' => ['required', 'array', 'min:1', 'max:100'],
            'system_user_ids.*' => ['integer', 'distinct', 'exists:system_users,id'],
            'type' => ['sometimes', 'string', Rule::in(['ed25519', 'rsa'])],
            'passphrase' => ['sometimes', 'nullable', 'string', 'min:8', 'max:1024'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function attributes(): array
    {
        return ['name' => __('validation.attributes.label')];
    }
}
