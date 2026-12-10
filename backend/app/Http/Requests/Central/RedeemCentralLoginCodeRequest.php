<?php

namespace App\Http\Requests\Central;

use Illuminate\Foundation\Http\FormRequest;

class RedeemCentralLoginCodeRequest extends FormRequest
{
    /** Anyone may try a code: the code is the credential, and the route is throttled. */
    public function authorize(): bool
    {
        return true;
    }

    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'code' => ['required', 'string', 'max:128'],
        ];
    }
}
