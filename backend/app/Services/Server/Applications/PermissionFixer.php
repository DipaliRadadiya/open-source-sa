<?php

namespace App\Services\Server\Applications;

use App\Exceptions\Server\Application\FileRefusedException;
use App\Exceptions\Server\Application\FixPermissionsFailedException;
use App\Models\Application;
use App\Services\Server\Php\PoolManager;
use App\Services\Server\Php\RuntimeOwnership;
use App\Services\Server\ServerOps;

/**
 * Resets a site's ownership and modes back to the panel's defaults.
 *
 * The whole application folder (`public_html`, {@see ApplicationProvisioner::applicationRoot()}),
 * not only what is served: a Laravel site is served from `public_html/public`, and resetting only
 * that left `storage/`, `bootstrap/cache`, `artisan` and `vendor/` broken while reporting success.
 * Not `codePath()` either: for a custom PHP site with a web root it *is* the served folder.
 * `.panel`, `logs` and `conf` are siblings of `public_html`, so the panel's own files stay out.
 *
 * Directories 0755 / files 0644, not tighter: nginx serves static assets as its own user (see
 * the vhost templates' `try_files`) and is not in the site's group, so 0750/0640 would make
 * them unreadable. Ownership is the isolation boundary, not read access. A file its owner can
 * execute gets 0755 instead: scripts run by cron, `vendor/bin/*`, `.git/hooks/*` keep working,
 * and a 0777 one still loses its group and world write.
 *
 * No writable-folder rule: where PHP runs as the web server's account (a site without its own
 * pool, {@see RuntimeOwnership::runsAsOwnUser()}), `storage/` or `wp-content/uploads` end 0755
 * and owned by the site user, so that account cannot write them. Only secret files get the
 * group handed to it ({@see SecretFilePrivacy}); the panel has no list of writable folders.
 */
class PermissionFixer
{
    /**
     * Profiles the reset is safe for. Node and container trees are refused: the reset hands
     * every file to the site user, and a container's volumes belong to the uids inside it.
     *
     * Read from `serving_profile`, not `site_type` (see `ServingProfile::resolve()`). An
     * allowlist: a profile added later is refused until someone decides the reset is safe for it.
     */
    private const RESETTABLE_PROFILES = ['php', 'static'];

    /**
     * For the passes over the whole tree: `vendor/` or `node_modules` can hold a few hundred
     * thousand files. Same ceiling as the restore's whole-tree copies (`RollbackCopies`).
     */
    private const TREE_TIMEOUT = 600;

    public function __construct(
        private ServerOps $serverOps,
        private ApplicationProvisioner $provisioner,
        private SecretFilePrivacy $secrets,
        private PoolManager $pool,
        private RuntimeOwnership $ownership,
    ) {}

    public function fix(Application $application): void
    {
        // First, before anything touches the server: refusing after the chown would be too late.
        if (! in_array($application->serving_profile, self::RESETTABLE_PROFILES, true)) {
            throw FileRefusedException::because('application', 'unsupported_runtime', 'errors/application.permissions_fix_unsupported_runtime');
        }

        // The whole application folder where PHP runs as the site's own user (every new site):
        // `storage/`, `bootstrap/cache`, `artisan` live beside a `/public` web root. Where PHP
        // runs as the web server's shared account, only the served root, as before: the reset
        // hands every folder to the site user 0755, and the panel keeps no list of the folders
        // that account must write (`storage/` would stop being writable for PHP).
        $root = $this->ownership->runsAsOwnUser($application)
            ? $this->provisioner->applicationRoot($application)
            : $this->provisioner->documentRoot($application);
        $user = $application->systemUser->username;

        // The chown stays root's (the user cannot do it) and is safe: `chown -R` without -H/-L
        // follows no link below the top, `-h` makes that explicit for `public_html` itself, and
        // its parent is the site root, immutable once locked (SiteRootLock), so it cannot be
        // swapped for a link. The modes run as the user, so a link swapped in between `find`
        // and `chmod` reaches nothing the user could not already change.
        $this->run(['chown', '-R', '-h', "{$user}:{$user}", $root], $application, 'chown', self::TREE_TIMEOUT);
        // Open the folders the user cannot enter first (a `chmod 000 storage/`, the usual breakage),
        // one at a time with `-exec \;`: `find` runs it on a folder BEFORE reading the folder, so
        // a closed folder inside a closed folder opens in the same walk. With `+` the chmod waits
        // for a batch, `find` fails to read the folder, exits 1, and every later step is skipped
        // (live, 2026-12-15). Only the closed ones, so a big tree does not cost a process per folder.
        $this->run($this->asUser($application, ['find', $root, '-type', 'd', '!', '-perm', '-u=rx', '-exec', 'chmod', '0755', '{}', ';']), $application, 'open_dirs', self::TREE_TIMEOUT);
        $this->run($this->asUser($application, ['find', $root, '-type', 'd', '-exec', 'chmod', '0755', '{}', '+']), $application, 'chmod_dirs', self::TREE_TIMEOUT);
        // One walk, two outcomes: owner-executable files 0755, every other file 0644. `-exec +`
        // is always true, so a file the first branch took never reaches the second.
        $this->run($this->asUser($application, [
            'find', $root,
            '-type', 'f', '-perm', '-u+x', '-exec', 'chmod', '0755', '{}', '+',
            '-o', '-type', 'f', '-exec', 'chmod', '0644', '{}', '+',
        ]), $application, 'chmod_files', self::TREE_TIMEOUT);

        // Re-tighten what the bulk pass just loosened. SecretFilePrivacy owns the mode and group
        // per site and covers every secret file (a flat 0600 here broke `.env` for sites whose PHP
        // runs as the web server's account). Never chmod these as root: GNU chmod follows a link
        // named on its command line, so a user-planted link would get root to chmod its target.
        $failure = $this->secrets->reset($application);

        if ($failure !== null) {
            throw new FixPermissionsFailedException($failure->reference, busy: $failure->busy, staleLock: $failure->staleLock, denied: $failure->denied, timedOut: $failure->timedOut);
        }

        // Every site that runs as its own user has its own session directory, pool or not (do not
        // key this on `isolated_at`: it skips OpenLiteSpeed sites). Only where it exists: a static
        // or Node site has no PHP sessions, and chmod on the missing path would fail the reset.
        $sessions = $this->pool->sessionPath($application);

        if ($this->ownership->runsAsOwnUser($application) && $this->isDirectory($application, $sessions)) {
            $this->run($this->asUser($application, ['chmod', '-R', '0700', $sessions]), $application, 'chmod_sessions');
        }
    }

    /**
     * @param  array<int, string>  $command
     * @return array<int, string>
     */
    private function asUser(Application $application, array $command): array
    {
        return ['runuser', '-u', $application->systemUser->username, '--', ...$command];
    }

    /** Asked as the site user, like the chmod it guards. */
    private function isDirectory(Application $application, string $path): bool
    {
        return $this->serverOps->probe(
            $this->asUser($application, ['test', '-d', $path]),
            ['feature' => 'application', 'op' => 'sessions_exist', 'application' => $application->id],
        )->ok;
    }

    /**
     * @param  array<int, string>  $command
     */
    private function run(array $command, Application $application, string $op, int $timeout = 120): void
    {
        $result = $this->serverOps->run(
            $command,
            ['feature' => 'application', 'op' => $op, 'application' => $application->id],
            timeout: $timeout,
        );

        if ($result->failed()) {
            throw new FixPermissionsFailedException($result->reference, busy: $result->busy, staleLock: $result->staleLock, denied: $result->denied, timedOut: $result->timedOut);
        }
    }
}
