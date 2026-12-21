<?php

namespace App\Http\Requests\Server\Database;

use Illuminate\Foundation\Http\FormRequest;

/** `include=remote_access` adds each engine's remote access state; left out, it costs nothing. */
class IndexEnginesRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user()?->canView('database') ?? false;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'include' => ['sometimes', 'nullable', 'string', 'in:remote_access'],
        ];
    }

    public function wantsRemoteAccess(): bool
    {
        return $this->validated('include') === 'remote_access';
    }
}
