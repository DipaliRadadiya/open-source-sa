<?php

namespace App\Http\Requests\Server\Docker;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Removing a containerised database, and optionally what outlives its container: the data volume
 * and the image.
 *
 * Both flags default to false: the volume is somebody's data, and the image may be shared. Each is
 * validated, so `remove_image=maybe` is a 422, not a silent "keep".
 */
class DestroyDockerDatabaseRequest extends FormRequest
{
    /** The route requires `docker` manage, which covers the volume and the image as well. */
    public function authorize(): bool
    {
        return true;
    }

    /**
     * The flags may arrive as query parameters (`?remove_image=true`), which Laravel's `boolean` rule
     * rejects as `"true"`. Anything `filter_var` cannot read stays untouched and fails `boolean`.
     */
    protected function prepareForValidation(): void
    {
        foreach (['remove_data', 'remove_image'] as $flag) {
            if (! $this->has($flag)) {
                continue;
            }

            $value = filter_var($this->input($flag), FILTER_VALIDATE_BOOL, FILTER_NULL_ON_FAILURE);

            if ($value !== null) {
                $this->merge([$flag => $value]);
            }
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'remove_data' => ['sometimes', 'boolean'],
            'remove_image' => ['sometimes', 'boolean'],
        ];
    }

    public function removeData(): bool
    {
        return (bool) $this->validated('remove_data', false);
    }

    public function removeImage(): bool
    {
        return (bool) $this->validated('remove_image', false);
    }
}
