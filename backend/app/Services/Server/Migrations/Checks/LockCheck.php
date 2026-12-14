<?php

namespace App\Services\Server\Migrations\Checks;

use App\Enums\CloneStatus;
use App\Enums\RestoreStatus;
use App\Models\Application;
use App\Models\Restore;
use App\Models\SiteClone;
use App\Models\StagingRun;
use Illuminate\Support\Str;

/**
 * Is a copy already running for this name or one of these domains?
 *
 * A clone still being made has no application row yet, so its name and domain pass every other
 * check and would be taken twice. A restore or staging run on a site holding the name rewrites
 * that site's files while we look at them. Either way the answer is "wait" (409), not "fix your
 * request" (422).
 */
class LockCheck
{
    public function key(): string
    {
        return 'lock';
    }

    /**
     * @param  array<string, mixed>  $input
     */
    public function busy(array $input): bool
    {
        $slug = Str::slug((string) $input['name']);
        $domains = DomainCheck::requested($input);

        $active = [CloneStatus::Pending->value, CloneStatus::Running->value];

        $clones = SiteClone::query()->whereIn('status', $active)->get(['name', 'domain']);

        foreach ($clones as $clone) {
            // The clone's slug is derived from its name the same way, so compare slugs: `Shop` and
            // `shop` would be one folder.
            if (($slug !== '' && Str::slug((string) $clone->name) === $slug)
                || in_array(strtolower((string) $clone->domain), $domains, true)) {
                return true;
            }
        }

        $holders = Application::query()
            ->where(fn ($query) => $query
                ->when($slug !== '', fn ($q) => $q->where('slug', $slug))
                ->orWhereHas('domains', fn ($q) => $q->whereIn('domain', $domains)))
            ->pluck('id');

        if ($holders->isEmpty()) {
            return false;
        }

        return Restore::query()
            ->whereIn('status', [RestoreStatus::Pending->value, RestoreStatus::Running->value])
            ->whereIn('application_id', $holders)
            ->exists()
            || StagingRun::query()
                ->whereIn('status', [StagingRun::QUEUED, StagingRun::RUNNING])
                ->where(fn ($query) => $query
                    ->whereIn('application_id', $holders)
                    ->orWhereIn('staging_application_id', $holders))
                ->exists();
    }
}
