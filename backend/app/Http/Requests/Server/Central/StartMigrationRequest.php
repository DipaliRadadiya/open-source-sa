<?php

namespace App\Http\Requests\Server\Central;

use App\Rules\Hostname;

/**
 * Create a migration on the TARGET: the preflight body (checked again here, all problems at once)
 * plus where the site comes from. `source.host` is the source server's address (Central knows it);
 * `source.domain` is the site's address there, which WordPress URLs are rewritten from when the
 * copy uses another domain.
 */
class StartMigrationRequest extends PreflightMigrationRequest
{
    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return array_merge(parent::rules(), [
            'web_root' => ['sometimes', 'nullable', 'string', 'max:255', 'regex:#^/?[A-Za-z0-9._/-]*$#', 'not_regex:#(^|/)\.\.(/|$)#'],
            'source' => ['required', 'array'],
            'source.host' => ['required', 'string', 'max:255', 'ip'],
            // A host name: it becomes wp-cli's search term (a value starting `--` would be read as
            // an option) and the name the certificate is matched against.
            'source.domain' => ['required', 'string', 'max:253', new Hostname],
        ]);
    }
}
