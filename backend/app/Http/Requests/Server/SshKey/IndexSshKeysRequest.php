<?php

namespace App\Http\Requests\Server\SshKey;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/**
 * Filters and paging for the server-wide SSH key list.
 *
 * Paging is opt-in: with `page` or `per_page` the list is one item per key (fingerprint) with the
 * users that have it, paged like /system-users. Without either, the old shape (one row per user
 * per key, all at once) is kept, so a frontend or Central build that does not page yet keeps working.
 */
class IndexSshKeysRequest extends FormRequest
{
    public const PER_PAGE = 10;

    public const PAGE_SIZES = [10, 20, 50, 100];

    public function authorize(): bool
    {
        return $this->user()?->canView('system_user') ?? false;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'fingerprint' => ['sometimes', 'nullable', 'string', 'max:255'],
            'system_user_id' => ['sometimes', 'nullable', 'integer', 'min:1'],
            'page' => ['sometimes', 'integer', 'min:1'],
            'per_page' => ['sometimes', 'integer', Rule::in(self::PAGE_SIZES)],
        ];
    }

    public function paged(): bool
    {
        return $this->has('page') || $this->has('per_page');
    }
}
