<?php

namespace App\Http\Resources;

use App\Services\Server\Migrations\CheckResult;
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
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'ok' => true,
            'checks' => array_map(fn (CheckResult $check) => $check->toArray(), $this->resource),
        ];
    }
}
