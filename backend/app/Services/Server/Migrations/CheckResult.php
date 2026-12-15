<?php

namespace App\Services\Server\Migrations;

/**
 * What one check found: nothing (ok), nothing to ask (skipped, e.g. a site without a database),
 * something the user must confirm before the move starts (needs_confirmation), or one or more
 * problems.
 */
final readonly class CheckResult
{
    /**
     * @param  list<Problem>  $problems
     * @param  string|null  $detail  translated, for the all-clear list ("12.4 GB free, 0.7 GB needed")
     */
    public function __construct(
        public string $check,
        public array $problems = [],
        public ?string $detail = null,
        public bool $skipped = false,
        public bool $needsConfirmation = false,
    ) {}

    public function status(): string
    {
        return match (true) {
            $this->problems !== [] => 'conflict',
            $this->needsConfirmation => 'needs_confirmation',
            $this->skipped => 'skipped',
            default => 'ok',
        };
    }

    /**
     * @return array{check: string, status: string, detail: string|null}
     */
    public function toArray(): array
    {
        return ['check' => $this->check, 'status' => $this->status(), 'detail' => $this->detail];
    }
}
