<?php

namespace App\Http\Requests\Server\StorageDestination;

use App\Enums\StorageProvider;
use App\Models\StorageDestination;
use App\Rules\SingleLine;
use Illuminate\Validation\Rule;

/**
 * Details for a destination that is not saved yet, to test before adding it
 * (`POST /integrations/storage/destinations/test`). The same provider and `config.*` rules as
 * creating one, so details that pass here pass there.
 *
 * - `name` is optional and not checked for uniqueness: nothing is stored.
 * - Never answers with an existing record: a test always probes the details as sent.
 * - Not for "This server" (its folder is made only when it is added) or Google Drive with a
 *   Google sign-in (it has no credentials until the sign-in after adding it).
 */
class TestStorageDestinationRequest extends StoreStorageDestinationRequest
{
    public const NOT_TESTABLE = [StorageProvider::Local, StorageProvider::GoogleDriveOauth];

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return array_merge([
            'name' => ['sometimes', 'nullable', 'string', 'max:100', new SingleLine],
            'provider' => [
                'required',
                Rule::enum(StorageProvider::class)->except(self::NOT_TESTABLE),
            ],
            'prefix' => ['nullable', 'string', 'max:255', 'regex:#^[A-Za-z0-9._/-]*$#', 'not_regex:#(^|/)\.\.(/|$)#'],
        ], $this->providerRules());
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            'provider.enum' => __('storage.test_unsaved_not_available'),
        ];
    }

    public function existingRecord(): ?StorageDestination
    {
        return null;
    }

    /** An in-memory destination built from the details; never saved. */
    public function destination(): StorageDestination
    {
        $data = $this->validated();

        return new StorageDestination([
            'name' => $data['name'] ?? '',
            'provider' => $data['provider'],
            'prefix' => $data['prefix'] ?? null,
            'config' => $data['config'] ?? [],
        ]);
    }
}
