<?php

namespace App\Http\Requests\Server\Application;

use App\Models\Application;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Test or save an application's own vhost (Web Configuration).
 *
 * The paths are only compared against the files the driver says are this site's
 * (WebConfigPublisher), never used to build one.
 */
class WebConfigFilesRequest extends FormRequest
{
    public function authorize(): bool
    {
        $application = $this->route('application');

        abort_unless($application instanceof Application && $application->supports('app_web_config'), 404);

        return $this->user()?->canManage('app_web_config') ?? false;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            // A vhost is two files at most on nginx and Apache, one on OpenLiteSpeed.
            'files' => ['required', 'array', 'min:1', 'max:4'],
            'files.*.path' => ['required', 'string', 'max:512', 'distinct'],
            // 1 MB per file: a vhost is a few KB; this only stops a paste of something else.
            'files.*.contents' => ['required', 'string', 'max:1048576'],
        ];
    }

    /** @return array<string, string> */
    public function vhostFiles(): array
    {
        return collect($this->validated('files'))
            ->mapWithKeys(fn (array $file) => [(string) $file['path'] => (string) $file['contents']])
            ->all();
    }
}
