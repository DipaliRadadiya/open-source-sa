<?php

namespace App\Http\Requests\Server\Central;

use Illuminate\Foundation\Http\FormRequest;

/**
 * How the TARGET reaches the source: what the source panel's authorize call returned, passed on
 * by Central unchanged, plus the source's address.
 */
class ConnectMigrationRequest extends FormRequest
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
        // Every value ends up in an ssh/rsync argument: plain characters only.
        $path = ['required', 'string', 'max:255', 'regex:#^[A-Za-z0-9._/-]+$#', 'not_regex:#(^|/)\.\.(/|$)#', 'not_regex:#^/#'];

        return [
            'host' => ['required', 'string', 'ip'],
            'ssh_port' => ['required', 'integer', 'between:1,65535'],
            'ssh_user' => ['required', 'string', 'regex:/^[a-z_][a-z0-9_-]{0,31}$/'],
            'host_keys' => ['required', 'array', 'min:1', 'max:5'],
            'host_keys.*' => ['required', 'string', 'max:2000', 'regex:#^(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|ssh-rsa) [A-Za-z0-9+/=]+$#'],
            'files_path' => $path,
            'dump_path' => $path,
            'meta_path' => $path,
        ];
    }
}
