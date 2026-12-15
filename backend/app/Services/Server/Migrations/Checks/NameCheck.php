<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Models\Application;
use App\Models\SystemUser;
use App\Services\Server\Applications\SlugConflict;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\Problem;
use App\Services\Server\ServerOps;
use Illuminate\Support\Str;

/**
 * Is the site name free on this server — in the panel's table AND on the disk?
 *
 * The name becomes the slug, and the slug is a filename (PHP pool, vhost, OLS vhost directory) and
 * a folder under the owner's home. v7 only asked Central's database, so a vhost or folder made by
 * hand was written over. The disk half is {@see SlugConflict::strictFor()}, the same lookup create
 * and rename use, except that an unreadable directory is reported instead of passed.
 *
 * A taken name is refused with a free one to offer (`shop-2`); the name is never changed silently.
 */
class NameCheck implements MigrationCheck
{
    /** Enough to step over a few copies; more means the lookups cannot answer. */
    private const SUGGESTION_ATTEMPTS = 20;

    public function __construct(
        private SlugConflict $conflicts,
        private ServerOps $serverOps,
    ) {}

    public function key(): string
    {
        return 'name';
    }

    public function field(): string
    {
        return 'name';
    }

    public function run(array $input): CheckResult
    {
        $name = (string) $input['name'];
        $slug = Str::slug($name);

        // Nothing usable survived the slug (emoji, an untransliterable script). Create falls back to
        // `application`; a move must keep the name the user chose, so it is refused instead.
        if ($slug === '') {
            return new CheckResult($this->key(), [
                new Problem('name', 'name_invalid', __('errors/migration.name_invalid', ['name' => $name])),
            ]);
        }

        $home = $this->existingOwnerHome($input);
        $problem = $this->problem($name, $slug, $home);

        if ($problem === null) {
            return new CheckResult($this->key());
        }

        if (in_array($problem->code, ['name_taken', 'name_taken_on_disk', 'name_folder_exists'], true)) {
            $problem = new Problem($problem->field, $problem->code, $problem->message, $this->suggest($slug, $home));
        }

        return new CheckResult($this->key(), [$problem]);
    }

    /**
     * What is wrong with this name here, or null when it is free.
     */
    private function problem(string $name, string $slug, ?string $home): ?Problem
    {
        // Both columns: `name` is unique, and so is the slug a different name can share (`Shop!`).
        if (Application::query()->where('name', $name)->orWhere('slug', $slug)->exists()) {
            return new Problem('name', 'name_taken', __('errors/migration.name_taken', ['name' => $name]));
        }

        $conflict = $this->conflicts->strictFor($slug);

        if ($conflict === 'unknown') {
            return Problem::checkFailed('name', 'name', 'no_answer');
        }

        if ($conflict === 'vhost_order') {
            // Apache would answer every unknown domain with this site; the existing message says why.
            return new Problem('name', 'name_invalid', __('validation.site_name_taken_vhost_order', ['name' => $slug]));
        }

        if ($conflict !== null) {
            return new Problem('name', 'name_taken_on_disk', __('errors/migration.name_taken_on_disk', [
                'name' => $name,
                // A pool is `<slug>.conf`; a vhost is that file on nginx/Apache and a directory on OLS.
                'what' => __("errors/migration.file_{$conflict}", ['file' => $conflict === 'pool' ? "{$slug}.conf" : $slug]),
            ]));
        }

        return $home === null ? null : $this->folderProblem($home, $slug);
    }

    /**
     * The site's folder, `{home}/{slug}`, already on disk under the chosen existing owner.
     *
     * A new owner has no home yet (its name is checked against the OS), so only an existing one
     * can already hold the folder. A move never writes into a folder it did not create.
     */
    private function folderProblem(string $home, string $slug): ?Problem
    {
        // `find`, not `test -e`: allowlisted under sudo, and a home is often 0750.
        $result = $this->serverOps->probe(
            ['find', '-H', $home, '-mindepth', '1', '-maxdepth', '1', '-name', $slug, '-printf', '%f\n'],
            ['feature' => 'migration', 'op' => 'preflight_folder'],
            timeout: 15,
        );

        if (! $result->answered || ! $result->ok) {
            // A home that is not there holds no folder (find's own message about that very path,
            // not e.g. sudo failing to find `find`); anything else could not be read.
            return preg_match('#^find: \\S{0,3}'.preg_quote(rtrim($home, '/'), '#').'/?\\S{0,3}: No such file or directory$#', trim($result->errorOutput())) === 1
                ? null
                : Problem::checkFailed('name', 'name', 'no_answer');
        }

        if (trim($result->output()) === '') {
            return null;
        }

        return new Problem('name', 'name_folder_exists', __('errors/migration.name_folder_exists', [
            'path' => rtrim($home, '/').'/'.$slug,
        ]));
    }

    /**
     * The next `<slug>-N` free in the table, on disk and under the owner's home; null when none
     * answered free in a few tries (or a lookup could not answer — never suggest a name we could
     * not check).
     */
    private function suggest(string $slug, ?string $home): ?string
    {
        $base = rtrim(Str::limit($slug, Application::MAX_NAME_LENGTH - 4, ''), '-');

        for ($suffix = 2; $suffix < self::SUGGESTION_ATTEMPTS + 2; $suffix++) {
            $candidate = "{$base}-{$suffix}";
            $problem = $this->problem($candidate, $candidate, $home);

            if ($problem === null) {
                return $candidate;
            }

            if ($problem->code === 'check_failed') {
                return null;
            }
        }

        return null;
    }

    /**
     * The home of the existing system user chosen as owner, when there is one.
     *
     * @param  array<string, mixed>  $input
     */
    private function existingOwnerHome(array $input): ?string
    {
        if (($input['system_user']['mode'] ?? null) !== 'existing') {
            return null;
        }

        $home = SystemUser::query()->where('username', (string) $input['system_user']['username'])->value('home_path');

        return filled($home) ? (string) $home : null;
    }
}
