<?php

namespace App\Http\Requests\Server\Central;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Maintenance mode on the SOURCE site for the cutover window, and off again.
 */
class MigrationMaintenanceRequest extends FormRequest
{
    /** The route is `central.only`: only Central's token reaches this. */
    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return ['enabled' => ['required', 'boolean']];
    }
}
