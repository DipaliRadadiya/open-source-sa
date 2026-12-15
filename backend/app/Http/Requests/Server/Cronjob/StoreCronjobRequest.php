<?php

namespace App\Http\Requests\Server\Cronjob;

use App\Http\Requests\Server\Cronjob\Concerns\ConfinesRunAs;
use App\Rules\NoShellComment;
use App\Rules\NotReservedCronFile;
use App\Rules\SingleLine;
use App\Rules\ValidCronExpression;
use Illuminate\Contracts\Validation\Validator as ValidatorContract;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Facades\Validator as ValidatorFactory;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

class StoreCronjobRequest extends FormRequest
{
    use ConfinesRunAs;

    public function authorize(): bool
    {
        return $this->user()?->canManage('cronjob') ?? false;
    }

    /**
     * These rules, run on a body that is not a request's own: a site migration recreating the
     * source's cron jobs checks each one exactly as the Cron Jobs screen would. No user, so only a
     * System User may be the account. No `authorize()`: the caller decided who may save.
     *
     * @param  array<string, mixed>  $data
     */
    public static function check(array $data): ValidatorContract
    {
        $request = static::create('/', 'POST', $data);
        $request->setContainer(app());

        $validator = ValidatorFactory::make($data, $request->rules(), $request->messages());
        $request->withValidator($validator);

        return $validator;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:255', new SingleLine, new NotReservedCronFile, Rule::unique('cronjobs', 'name')],
            // Either target a panel System User, or a raw OS username (default/
            // unmanaged account). At least one must be present.
            'system_user_id' => ['nullable', 'exists:system_users,id'],
            'username' => ['required_without:system_user_id', 'nullable', 'string', 'regex:/^[a-z_][a-z0-9_-]{0,31}$/'],
            // The site this job belongs to, when it was created from an
            // application's own Cronjobs screen. Null is a server-level job.
            // The column, the relation and `filter[application_id]` all existed
            // before this rule did, so that filter could only ever answer with
            // an empty list.
            'application_id' => ['sometimes', 'nullable', 'exists:applications,id'],
            'command' => ['required', 'string', 'max:1000', new SingleLine, new NoShellComment, 'not_regex:/\{(path|php)\}/'],
            'expression' => ['required', 'string', new ValidCronExpression],
            'active' => ['sometimes', 'boolean'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            'command.not_regex' => __('errors/cronjob.unresolved_placeholder'),
        ];
    }

    public function withValidator(Validator $validator): void
    {
        $validator->after(fn (Validator $validator) => $this->confineRunAs($validator));
    }
}
