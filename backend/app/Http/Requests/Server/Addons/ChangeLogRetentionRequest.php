<?php

namespace App\Http\Requests\Server\Addons;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/** How many days of access logs Log Monitoring Suite keeps: one of the offered choices. */
class ChangeLogRetentionRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->attributes->get('central_authenticated') === true;
    }

    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'retention_days' => ['required', 'integer', Rule::in((array) config('server.addons.log_monitoring_suite.retention_days'))],
        ];
    }
}
