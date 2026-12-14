<?php

namespace App\Exceptions\Server;

use Exception;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * A site-migration step that could not be done, with a stable code Central can act on and a
 * message the user understands (`errors/migration.step.<code>`).
 *
 * Thrown synchronously (authorize, connect: rendered as 422 or 409) and inside the queued steps,
 * where the job stores `code` and `reference` on the migration for the status endpoint.
 * `reference` points at the server-ops log line holding the real stderr; it is never shown as the
 * message itself.
 */
class MigrationFailed extends Exception
{
    /**
     * @param  array<string, string|int>  $params
     */
    public function __construct(
        public readonly string $failure,
        public readonly array $params = [],
        public readonly ?string $reference = null,
        public readonly int $status = 422,
    ) {
        parent::__construct("Site migration failed: {$failure}");
    }

    public static function conflict(string $failure, array $params = []): self
    {
        return new self($failure, $params, null, 409);
    }

    public static function message(string $code, array $params = []): string
    {
        return __("errors/migration.step.{$code}", $params);
    }

    public function report(): void {}

    public function render(Request $request): JsonResponse
    {
        return response()->json(array_filter([
            'message' => self::message($this->failure, $this->params),
            'code' => $this->failure,
            'reference' => $this->reference,
        ], fn ($value) => $value !== null), $this->status);
    }
}
