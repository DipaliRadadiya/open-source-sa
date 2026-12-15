<?php

namespace App\Exceptions\Server;

use App\Services\Server\Migrations\MigrationNotes;
use App\Services\Server\Migrations\Problem;
use Exception;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The site cannot be moved to this server yet.
 *
 * **422** — Laravel's own `message` + `errors` shape, which Central already handles on every
 * other endpoint, plus two extension members keyed by the same fields: `codes` (stable,
 * untranslated, one per field, for Central and the frontend to branch on) and `suggestions` (a
 * free value to offer instead). One shape, not a second error format beside it.
 *
 * **409** `busy` — another copy is already creating this name or domain. Nothing about the request
 * is wrong; the server is in a state that has to change first.
 */
class MigrationPreflightFailed extends Exception
{
    /**
     * @param  list<Problem>  $problems
     * @param  list<array{code: string, group: string, message: string}>  $notes  {@see MigrationNotes}
     */
    public function __construct(
        public readonly array $problems = [],
        private readonly ?string $busyName = null,
        public readonly array $notes = [],
    ) {
        parent::__construct('Site migration preflight failed.');
    }

    public static function busy(string $name): self
    {
        return new self([], $name);
    }

    /** A refusal the user acts on, not a fault: nothing to log. */
    public function report(): void {}

    public function render(Request $request): JsonResponse
    {
        if ($this->busyName !== null) {
            return response()->json([
                'message' => __('errors/migration.busy', ['name' => $this->busyName]),
                'code' => 'busy',
            ], 409);
        }

        $errors = [];
        $codes = [];
        $suggestions = [];

        foreach ($this->problems as $problem) {
            $errors[$problem->field][] = $problem->message;
            // The first problem on a field names it; a second message still shows in `errors`.
            $codes[$problem->field] ??= $problem->code;

            if ($problem->suggestion !== null) {
                $suggestions[$problem->field] ??= $problem->suggestion;
            }
        }

        return response()->json([
            'message' => trans_choice('errors/migration.summary', count($errors), ['count' => count($errors)]),
            'errors' => $errors,
            'codes' => $codes,
            // An object even when empty, so the client reads one type.
            'suggestions' => (object) $suggestions,
            // What the user should know before starting, also when something must be fixed first.
            'notes' => $this->notes,
        ], 422);
    }
}
