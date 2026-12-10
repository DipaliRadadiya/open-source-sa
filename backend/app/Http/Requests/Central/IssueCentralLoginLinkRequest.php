<?php

namespace App\Http\Requests\Central;

use Illuminate\Foundation\Http\FormRequest;

class IssueCentralLoginLinkRequest extends FormRequest
{
    /** The route is `central.only`: only Central's token reaches this. */
    public function authorize(): bool
    {
        return true;
    }

    /**
     * `redirect` is a path inside the panel: one leading slash, no scheme, no `//` or `\`
     * (browsers read `/\evil.com` as another host), no control characters.
     *
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'redirect' => ['nullable', 'string', 'max:255', 'regex:#\A/(?![/\\\\])[^\\\\\s\p{Cc}]*\z#u'],
        ];
    }

    /** @return array<string, string> */
    public function messages(): array
    {
        return ['redirect.regex' => __('auth.magic_link_redirect')];
    }
}
