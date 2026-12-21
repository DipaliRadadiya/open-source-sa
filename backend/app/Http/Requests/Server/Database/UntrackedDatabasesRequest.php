<?php

namespace App\Http\Requests\Server\Database;

use App\Services\Server\Databases\DatabaseManager;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/** `engine` is optional here: without it, every running engine is asked in one request. */
class UntrackedDatabasesRequest extends FormRequest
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
            // Sent but empty is still refused: only leaving it out means "all of them".
            'engine' => ['sometimes', 'required', 'string', Rule::in(app(DatabaseManager::class)->engineNames())],
        ];
    }

    public function engine(): ?string
    {
        return $this->validated('engine');
    }
}
