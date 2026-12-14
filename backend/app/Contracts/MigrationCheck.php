<?php

namespace App\Contracts;

use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\MigrationPreflight;

/**
 * One question the target server answers before a site is moved onto it (strategy).
 *
 * Every check runs on every preflight, whatever the others found, so the user sees all of the
 * problems in one answer ({@see MigrationPreflight}). A check must be READ-ONLY: nothing is
 * created on any server until the preflight is clean.
 *
 * "Could not find out" is never "free": a check that cannot ask reports `check_failed` for its
 * field, since a move onto an unasked name is how v7 overwrote other people's files.
 */
interface MigrationCheck
{
    /** Stable machine key, shown in the `checks` list and used for the `what_<key>` message. */
    public function key(): string;

    /** The request field an unexpected failure of this check is reported on. */
    public function field(): string;

    /**
     * @param  array<string, mixed>  $input  the validated preflight request
     */
    public function run(array $input): CheckResult;
}
