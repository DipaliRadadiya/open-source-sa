<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Models\Application;
use App\Models\ApplicationDomain;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\ForeignVhostDomains;
use App\Services\Server\Migrations\Problem;
use Illuminate\Support\Facades\DB;

/**
 * Are the primary domain and every alias free on this server?
 *
 * v7 checked only the primary, only in Central's records, and answered a duplicate with a 500.
 * Here: every site's domains and aliases (the domains table owns hostnames server-wide), then the
 * web server configs on disk the panel did not write. A taken domain names the site holding it,
 * like the domains screen does. The usual way round is a temporary domain for the move, with the
 * real one added at cutover. A clone still being made is the lock's business ({@see LockCheck}).
 */
class DomainCheck implements MigrationCheck
{
    public function __construct(private ForeignVhostDomains $vhosts) {}

    public function key(): string
    {
        return 'domain';
    }

    public function field(): string
    {
        return 'domain';
    }

    /**
     * The primary and the aliases, lowercase, keyed by the field each came from.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, string>
     */
    public static function byField(array $input): array
    {
        $fields = ['domain' => strtolower((string) $input['domain'])];

        foreach (array_values((array) ($input['aliases'] ?? [])) as $index => $alias) {
            $fields["aliases.{$index}"] = strtolower((string) $alias);
        }

        return $fields;
    }

    /**
     * @param  array<string, mixed>  $input
     * @return list<string>
     */
    public static function requested(array $input): array
    {
        return array_values(self::byField($input));
    }

    public function run(array $input): CheckResult
    {
        $fields = self::byField($input);
        $problems = [];

        // Panel records first: they can name the site, which a file on disk cannot.
        $holders = $this->panelHolders(array_values($fields));
        $unclaimed = [];

        foreach ($fields as $field => $domain) {
            if (isset($holders[$domain])) {
                $problems[] = new Problem($field, 'domain_taken', __('errors/migration.domain_taken', [
                    'domain' => $domain,
                    'site' => $holders[$domain],
                ]));

                continue;
            }

            $unclaimed[$field] = $domain;
        }

        if ($unclaimed === []) {
            return new CheckResult($this->key(), $problems);
        }

        $claims = $this->vhosts->map();

        if ($claims === null) {
            $problems[] = Problem::checkFailed(array_key_first($unclaimed), 'domain', 'no_answer');

            return new CheckResult($this->key(), $problems);
        }

        foreach ($unclaimed as $field => $domain) {
            if (isset($claims[$domain])) {
                $problems[] = new Problem($field, 'domain_taken_on_disk', __('errors/migration.domain_taken_on_disk', [
                    'domain' => $domain,
                    'file' => $claims[$domain],
                ]));
            }
        }

        return new CheckResult($this->key(), $problems);
    }

    /**
     * Domain => the name of the site holding it, from the domains table (primary, aliases and
     * redirects) and the applications' own primary column.
     *
     * No leak: only Central's token reaches this route, and Central lists this server's sites.
     *
     * @param  list<string>  $domains
     * @return array<string, string>
     */
    private function panelHolders(array $domains): array
    {
        $holders = [];

        // Case-insensitive on every database (SQLite compares case-sensitively): a row saved as
        // `SHOP.example.com` still holds `shop.example.com`.
        foreach (ApplicationDomain::query()->whereIn(DB::raw('LOWER(domain)'), $domains)->with('application')->get() as $row) {
            $holders[strtolower($row->domain)] = (string) ($row->application?->name ?? $row->domain);
        }

        foreach (Application::query()->whereIn(DB::raw('LOWER(domain)'), $domains)->get(['name', 'domain']) as $application) {
            $holders[strtolower((string) $application->domain)] ??= (string) $application->name;
        }

        return $holders;
    }
}
