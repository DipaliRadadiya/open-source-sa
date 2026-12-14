<?php

namespace App\Services\Server\Migrations;

/**
 * One thing stopping a site from being moved here: the request field it is about, a stable code
 * Central and the frontend branch on, a translated message, and a free value to offer instead
 * where there is one.
 */
final readonly class Problem
{
    public function __construct(
        public string $field,
        public string $code,
        public string $message,
        public ?string $suggestion = null,
    ) {}

    /**
     * The check could not be asked (engine down, sudo refused, a listing that went unanswered).
     * Its own error, never read as "free".
     *
     * @param  array<string, string>  $reasonParams
     */
    public static function checkFailed(string $field, string $what, string $reason, array $reasonParams = []): self
    {
        return new self($field, 'check_failed', __('errors/migration.check_failed', [
            'what' => __("errors/migration.what_{$what}"),
            'reason' => __("errors/migration.reason_{$reason}", $reasonParams),
        ]));
    }
}
