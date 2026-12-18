<?php

use App\Enums\PanelUpdateStatus;
use App\Models\PanelUpdate;
use App\Services\Panel\UpdateScript;
use Illuminate\Support\Facades\File;

/*
 * What a failed in-place update leaves behind once it has rolled back: the interface that was
 * running, the old code's caches, and room on the disk for the database restore. Pieces of the
 * rendered script are cut out and run under bash against a scratch frontend directory, because
 * what matters is what the shell does to the files, not that a line is present.
 */

beforeEach(function () {
    $this->script = app(UpdateScript::class)->render(
        PanelUpdate::create(['status' => PanelUpdateStatus::Pending, 'from_commit' => str_repeat('a', 40), 'to_version' => '99.0.0']),
        '99.0.0',
    );

    $this->scratch = sys_get_temp_dir().'/update-rollback-'.bin2hex(random_bytes(4));
    File::ensureDirectoryExists($this->scratch.'/frontend');
});

afterEach(function () {
    File::deleteDirectory($this->scratch);
});

/** The lines of the rendered script from the one containing $from to the one containing $to. */
function scriptPiece(string $script, string $from, string $to): string
{
    $start = strpos($script, $from);
    expect($start)->not->toBeFalse("'{$from}' not in the script");
    $start = strrpos(substr($script, 0, $start), "\n") + 1;
    $end = strpos($script, $to, $start);
    expect($end)->not->toBeFalse("'{$to}' not after '{$from}'");
    $end = strpos($script, "\n", $end + strlen($to) - 1);

    return substr($script, $start, $end - $start)."\n";
}

/** Run $bash with the panel's frontend pointed at the scratch directory and no sudo. */
function runPiece(string $bash): string
{
    $frontend = dirname(base_path()).'/frontend';
    $bash = str_replace([$frontend, 'sudo -u '.config('panel_update.app_user').' -H '], [test()->scratch.'/frontend', ''], $bash);

    exec('bash -c '.escapeshellarg("set -uo pipefail\n".$bash).' 2>&1', $out);

    return implode("\n", $out);
}

/** The interface directory the panel serves, with a marker saying which build it is. */
function placeInterface(string $dir, string $build): void
{
    File::ensureDirectoryExists($dir.'/standalone');
    file_put_contents($dir.'/standalone/server.js', $build);
}

function servedBuild(): ?string
{
    $file = test()->scratch.'/frontend/.next/standalone/server.js';

    return is_file($file) ? file_get_contents($file) : null;
}

function keepAside(): string
{
    return scriptPiece(test()->script, '# Keep the running interface', 'NEXT_MOVED=1'."\n".'fi');
}

function rollbackRecovery(): string
{
    return scriptPiece(test()->script, 'if [ "$NEXT_MOVED" = 1 ]', 'esac');
}

describe('the interface across a failed build', function () {
    it('puts the interface that was running back when the build fails part way', function (string $failedStep) {
        $frontend = $this->scratch.'/frontend';
        placeInterface($frontend.'/.next', 'old');
        File::ensureDirectoryExists($frontend.'/node_modules/next');

        $out = runPiece('NEXT_MOVED=0
            '.keepAside().'
            # The build empties .next and dies half way.
            mkdir -p '.$frontend.'/.next/cache
            failed_step='.$failedStep.'
            '.rollbackRecovery());

        expect(servedBuild())->toBe('old', $out)
            ->and(is_dir($frontend.'/.next.panel-previous'))->toBeFalse()
            ->and(is_dir($frontend.'/.next/cache'))->toBeFalse()
            // Half installed and not used by the running interface: removed for the room.
            ->and(is_dir($frontend.'/node_modules'))->toBeFalse();
    })->with(['frontend_build', 'frontend_build_out_of_memory']);

    it('also puts the old interface back when the new one fails its health check', function () {
        $frontend = $this->scratch.'/frontend';
        placeInterface($frontend.'/.next', 'old');
        File::ensureDirectoryExists($frontend.'/node_modules/next');

        runPiece('NEXT_MOVED=0
            '.keepAside().'
            mkdir -p '.$frontend.'/.next/standalone && echo -n new > '.$frontend.'/.next/standalone/server.js
            failed_step=health_check
            '.rollbackRecovery());

        // The code goes back to the old release, so the interface does too. node_modules
        // installed fine and is left alone.
        expect(servedBuild())->toBe('old')
            ->and(is_dir($frontend.'/node_modules/next'))->toBeTrue();
    });

    it('serves the new interface and drops the old one once the update worked', function () {
        $frontend = $this->scratch.'/frontend';
        placeInterface($frontend.'/.next', 'old');

        runPiece('NEXT_MOVED=0
            '.keepAside().'
            mkdir -p '.$frontend.'/.next/standalone && echo -n new > '.$frontend.'/.next/standalone/server.js
            '.scriptPiece($this->script, 'The new interface answered the health check', 'rm -rf'));

        expect(servedBuild())->toBe('new')
            ->and(is_dir($frontend.'/.next.panel-previous'))->toBeFalse();
    });

    it('does not touch the interface or node_modules when the update failed before the build', function () {
        $frontend = $this->scratch.'/frontend';
        placeInterface($frontend.'/.next', 'current');
        // Left by an update that died long ago: not this run's to restore.
        placeInterface($frontend.'/.next.panel-previous', 'stale');
        File::ensureDirectoryExists($frontend.'/node_modules/next');

        runPiece('NEXT_MOVED=0
            failed_step=migrate
            '.rollbackRecovery());

        expect(servedBuild())->toBe('current')
            ->and(is_dir($frontend.'/node_modules/next'))->toBeTrue();
    });

    it('keeps the copy a dead run left when there is no interface to replace it with', function () {
        $frontend = $this->scratch.'/frontend';
        placeInterface($frontend.'/.next.panel-previous', 'only-one');

        runPiece('NEXT_MOVED=0
            '.keepAside().'
            mkdir -p '.$frontend.'/.next/cache
            failed_step=frontend_build
            '.rollbackRecovery());

        expect(servedBuild())->toBe('only-one');
    });
});

describe('the rollback order', function () {
    it('makes room before composer and the database restore, and clears the caches before the restarts', function () {
        $rollback = scriptPiece($this->script, 'rollback() {', 'finish failed "$failed_step$DB_SUFFIX" true');

        $at = fn (string $needle): int => tap(strpos($rollback, $needle), fn ($p) => expect($p)->not->toBeFalse("'{$needle}' not in the rollback"));

        expect($at('mv '.dirname(base_path()).'/frontend/.next.panel-previous'))->toBeLessThan($at('checkout --force'))
            ->and($at('frontend/node_modules'))->toBeLessThan($at('install --no-dev'))
            ->and($at('frontend/node_modules'))->toBeLessThan($at('DB_TOUCHED'))
            // After the old code and its packages are back, so the cache is the old code's.
            ->and($at('artisan optimize:clear'))->toBeGreaterThan($at('install --no-dev'))
            ->and($at('artisan optimize:clear'))->toBeGreaterThan($at('DB_TOUCHED'))
            ->and($at('artisan optimize ||'))->toBeGreaterThan($at('artisan optimize:clear'))
            ->and($at('artisan optimize ||'))->toBeLessThan($at('systemctl restart'));
    });

    it('is still valid bash', function () {
        $file = tempnam(sys_get_temp_dir(), 'upd');
        file_put_contents($file, $this->script);
        exec('bash -n '.escapeshellarg($file).' 2>&1', $out, $code);
        unlink($file);

        expect($code)->toBe(0, implode("\n", $out));
    });
});

describe('free disk space before the database changes', function () {
    /** The migrate step's disk check, with df answering $df. Returns the step it failed on, or PASSED. */
    function diskCheck(string $df): string
    {
        $piece = scriptPiece(test()->script, '# The preflight measured free space', 'DB_TOUCHED=1');

        $out = runPiece('df() { '.$df.'; }
            STEP=migrate
            DB_TOUCHED=0
            trap '.escapeshellarg('echo "REASON=$STEP DB_TOUCHED=$DB_TOUCHED"; exit 1').' ERR
            set -e
            '.$piece.'
            echo "PASSED DB_TOUCHED=$DB_TOUCHED"');

        return trim($out);
    }

    it('stops before the database is touched when the disk filled up after the preflight', function () {
        expect(diskCheck('printf "Filesystem 1M-blocks Used Available Capacity Mounted\n/dev/sda1 40000 39900 100 99%% /\n"'))
            ->toBe('REASON=disk_low DB_TOUCHED=0');
    });

    it('carries on with room to spare', function () {
        expect(diskCheck('printf "Filesystem 1M-blocks Used Available Capacity Mounted\n/dev/sda1 40000 20000 20000 50%% /\n"'))
            ->toBe('PASSED DB_TOUCHED=1');
    });

    it('carries on when df cannot answer, since the preflight already passed', function () {
        expect(diskCheck('return 1'))->toBe('PASSED DB_TOUCHED=1');
    });

    it('asks for the same floor as the preflight', function () {
        config()->set('panel_update.preflight.min_free_disk_mb', 4096);
        $script = app(UpdateScript::class)->render(PanelUpdate::create(['status' => PanelUpdateStatus::Pending, 'to_version' => '99.0.0']), '99.0.0');

        expect($script)->toContain('-lt 4096 ]');
    });

    it('has a sentence for the reason in every language', function () {
        foreach (glob(lang_path('*'), GLOB_ONLYDIR) ?: [] as $dir) {
            expect(Lang::has('panel_update.reasons.disk_low', basename($dir), false))
                ->toBeTrue('lang/'.basename($dir).' has no reasons.disk_low');
        }
    });
});
