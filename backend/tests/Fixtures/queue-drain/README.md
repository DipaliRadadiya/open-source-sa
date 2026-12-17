# Queue stop proof boundaries

## Automated local proof

`QueueWorkerDrainTest` uses a real installed Laravel worker/CallQueuedHandler,
a private SQLite queue, and synchronous **unprivileged** PHP child/grandchild.
The harness verifies a private process group before addressing any PID. It
models the documented initial signal target (main versus process group) and
final group KILL. It is **not systemd, a cgroup, sudo or live acceptance**.

Observed assertions include: old implicit control-group target interrupts the
child; candidate lets the accepted job complete once; TERM/QUIT/INT set Laravel's
shouldQuit; the worker exits before reserving the next job; normal completion;
forced modelled deadline cleanup leaves no running child/grandchild. The test
also checks finite deadline/final-group policy, fresh/update parity, pcntl
capability gating, custom-setting preservation, idempotence and fail-closed
unsupported/overriding configurations.

Laravel's own job timeout is unchanged. Fresh TimeoutStopSec stays 1800 seconds;
existing positive finite single-value bounds are preserved. Effective loaded
policy/deadline is verified after reload and on the idempotent path. Pending
NeedDaemonReload is refused before mutation; loaded discovery alone can be stale.
Currently running main workers must have all three Laravel drain signals caught
in Linux SigCgt (TERM/QUIT/INT); missing/uninspectable handlers are refused before
the unsafe first restart. This checks the actual worker, not the updater's PHP
ini. The same-interpreter ExecStartPre protects subsequently started workers.
Jobs exceeding that
stop bound can still be interrupted. This is not a promise of unlimited drain
or exactly-once processing following a forced kill. A deadline-interrupted
reservation is left intact; queue retry/dead-letter policy is not changed here.

## Not covered by the automated tests: real systemd

The tests above model the stop signals; they do not run systemd, a cgroup or sudo.
Before relying on a change to the queue worker's stop policy, prove it by hand on a
disposable Ubuntu 24.04 or 26.04 server, never on a real panel queue:

1. Run an isolated worker unit with its own SQLite queue and a fixture job whose
   child is started through `sudo -n`, and capture `systemctl show` (KillMode,
   KillSignal, TimeoutStopSec, MainPID, ControlGroup) before stopping it.
2. Stop or restart the unit while the child runs. The old policy interrupts the
   child; the reconciled unit lets the job complete once, exits, and only then
   restarts, with no second reservation by the draining worker.
3. Repeat with a deliberately stuck child: after the deadline the final KILL must
   remove the whole cgroup, including sudo/root descendants.
4. Check that a missing or disabled `pcntl` prevents the worker from accepting a job,
   that custom unrelated directives stay byte-identical, and that a second update
   changes and reloads nothing.
5. Remove the unit, the test user and any temporary sudo grant afterwards.

## Updater and explicit layout-migration callers

A command refusal is not permission to restart the old unit. In-place updates
now reconcile before maintenance/source/schema changes, drain after entering
maintenance but before the DB snapshot, and hold queued work until health
verification succeeds. Rollback drains before reverting source/dependencies or
copying the snapshot; failed reconciliation/initial stop grants no further
queue actions. A failed initial stop leaves maintenance in place for explicit
manual recovery instead of retrying or cancelling an unknown active job.
Before final queue resumption, the in-place runner commits to manual recovery:
a failing delayed ExecStartPost may already have completed queued side effects,
so it must not rewind code or restore the old job ledger afterward. A missing
primary file is FAILURE (a vendor/removed-but-loaded service may still exist),
never permission for a caller to stop an unverified unit.

Release-directory updates keep the build-only safe region, then reconcile and
drain before migration/swap. Rollback drains before flipping/removing code and
only restarts the old queue after a supported successful drain. Release rollback
still does not restore schema (the existing migrated warning is unchanged).
Manual layout migration's dry-run plan validates/drains before backup/path
moves, with its existing stop-at-first-failure/manual-recovery contract.

`QueueWorkerUpdateDrainTest` executes rendered Bash using closed fixture
commands ONLY. No real sudo/systemctl/git/php/composer/npm/curl/chown/rm/ln/mv/
tar action, host checkout or DB restore occurs. It proves caller control flow,
not systemd or live behavior. The separate privileged/cgroup proof is required.
Previously generated/running old updater scripts are not retroactively patched:
the first upgrade to a release that contains this change still runs the old
updater, so check the loaded policy afterwards.

## Supported existing configuration

The updater inspects systemd's loaded FragmentPath/DropInPaths, not just an
assumed `/etc/<unit>.d`. Unrelated overrides are retained. It refuses lifecycle
or ExecStartPre overrides, uninspectable metadata, symlinked primary unit,
non-direct PHP/wrappers, --once, non-simple/exec main process, custom stops,
infinite/zero/unsupported stop times, missing group cleanup/delegation and
conflicting/continued directives, TimeoutSec shorthand, watchdogs and command
quoting/escapes/environment/specifier expansion that can hide --once. No unit
writes/restarts on initial refusal. These cases need
manual review, not a silently overridden custom policy.

An exclusive same-directory temporary file preserves ordinary uid/gid and
permission bits, not ACLs/xattrs; special permission bits are refused. Failed
daemon-reload or effective-policy verification returns failure and attempts
restoration/reload only if the file still contains this command's desired bytes.
A concurrent edit is retained. No restart is invoked.
Inspect the actual loaded policy, not the rewritten source file. Reconciliation itself does not prove live drain.
