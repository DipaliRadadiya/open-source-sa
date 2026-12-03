<?php

namespace App\Http\Requests\Server\Application;

use App\Models\Application;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Reset, restore or delete a version (Web Configuration). Manage permission, no body.
 */
class WebConfigActionRequest extends FormRequest
{
    public function authorize(): bool
    {
        $application = $this->route('application');

        abort_unless($application instanceof Application && $application->supports('app_web_config'), 404);

        return $this->user()?->canManage('app_web_config') ?? false;
    }

    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [];
    }
}
