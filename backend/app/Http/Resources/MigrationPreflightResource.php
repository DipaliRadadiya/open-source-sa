<?php

namespace App\Http\Resources;

use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\MigrationNotes;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * A clean preflight: every check that ran, so Central can show the user what was looked at.
 *
 * @property list<CheckResult> $resource
 */
class MigrationPreflightResource extends JsonResource
{
    /**
     * @param  list<CheckResult>  $resource
     * @param  list<array{code: string, group: string, message: string}>  $notes  {@see MigrationNotes}
     */
    public function __construct($resource, private array $notes = [])
    {
        parent::__construct($resource);
    }

    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'ok' => true,
            'checks' => array_map(fn (CheckResult $check) => $check->toArray(), $this->resource),
            // What the user should know before starting (Central shows it on the first screen).
            'notes' => $this->notes,
        ];
    }
}
