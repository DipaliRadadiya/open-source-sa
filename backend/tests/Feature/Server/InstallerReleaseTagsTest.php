<?php

/*
 * A fresh install is a one-commit clone of a branch with no tags, so the panel could not name its
 * release and showed the VERSION file instead (1.0.14 for months, while releases were at v8.2).
 * fetch_release_tags() brings the tags and the history back to the newest one, so
 * `git describe --tags` answers. It must never stop an install.
 */

/** @return array{dir: string, origin: string} a scratch dir with an empty `origin` repo */
function releaseTagsScratch(): array
{
    $dir = sys_get_temp_dir().'/sv-oss-tags-'.getmypid().'-'.bin2hex(random_bytes(3));
    @mkdir($dir, 0700, true);
    $origin = $dir.'/origin';
    releaseTagsGit("init -q -b main {$origin}");

    return ['dir' => $dir, 'origin' => $origin];
}

function releaseTagsGit(string $args): string
{
    exec('git -c user.name=t -c user.email=t@example.com -c init.defaultBranch=main '.$args.' 2>&1', $out, $code);
    expect($code)->toBe(0, implode("\n", $out));

    return implode("\n", $out);
}

/** Empty commits on origin's main; `$tag` tags the first of them. */
function releaseTagsCommits(string $origin, int $count, ?string $tag = null): void
{
    for ($i = 0; $i < $count; $i++) {
        releaseTagsGit("-C {$origin} commit -q --allow-empty -m c{$i}");

        if ($i === 0 && $tag !== null) {
            releaseTagsGit("-C {$origin} tag -a {$tag} -m {$tag}");
        }
    }
}

/** Clone origin the way install.sh does, run fetch_release_tags on it. */
function runReleaseTags(array $scratch, ?string $url = null): array
{
    $app = $scratch['dir'].'/panel';
    releaseTagsGit('clone -q --depth 1 --branch main file://'.$scratch['origin'].' '.$app);

    if ($url !== null) {
        releaseTagsGit("-C {$app} remote set-url origin {$url}");
    }

    $script = 'set -Eeuo pipefail
        '.installerFunctions('fetch_release_tags').'
        ok() { echo "ok: $*"; }; warn() { echo "warn: $*"; }
        sudo() { shift 3; "$@"; }
        DRY_RUN=0; APP_USER=panel; REPO_BRANCH=main
        APP_DIR='.escapeshellarg($app).'; LOG_FILE='.escapeshellarg($scratch['dir'].'/install.log').'
        fetch_release_tags';

    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
    exec('git -C '.escapeshellarg($app).' describe --tags 2>&1', $describe);

    return ['code' => $code, 'out' => implode("\n", $out), 'describe' => implode("\n", $describe)];
}

afterEach(function () {
    foreach (glob(sys_get_temp_dir().'/sv-oss-tags-'.getmypid().'-*') ?: [] as $dir) {
        exec('rm -rf '.escapeshellarg($dir));
    }
});

it('names the release on a clone of main that is far ahead of it', function () {
    $scratch = releaseTagsScratch();
    // 120 commits after the tag: more than one 50-commit round, so the loop has to deepen.
    releaseTagsCommits($scratch['origin'], 121, 'v8.2.2');

    $run = runReleaseTags($scratch);

    expect($run['code'])->toBe(0)
        ->and($run['out'])->toContain('ok: panel release v8.2.2')
        ->and($run['describe'])->toStartWith('v8.2.2-120-g');
});

it('names the release when main is exactly on it', function () {
    $scratch = releaseTagsScratch();
    releaseTagsCommits($scratch['origin'], 3);
    releaseTagsGit("-C {$scratch['origin']} tag -a v8.3 -m v8.3");

    $run = runReleaseTags($scratch);

    expect($run['code'])->toBe(0)
        ->and($run['out'])->toContain('ok: panel release v8.3')
        ->and($run['describe'])->toBe('v8.3');
});

it('warns and carries on when the repository has no release at all', function () {
    $scratch = releaseTagsScratch();
    releaseTagsCommits($scratch['origin'], 5);

    $run = runReleaseTags($scratch);

    expect($run['code'])->toBe(0)
        ->and($run['out'])->toContain('warn: no release found near this code');
});

it('warns and carries on when the repository cannot be reached', function () {
    $scratch = releaseTagsScratch();
    releaseTagsCommits($scratch['origin'], 2, 'v8.2.2');

    $run = runReleaseTags($scratch, 'file://'.$scratch['dir'].'/gone');

    expect($run['code'])->toBe(0)
        ->and($run['out'])->toContain('warn: could not download the release tags');
});

it('runs from fetch_source_body, after the checkout is handed to the panel user', function () {
    $body = installerFn('fetch_source_body');

    expect(preg_match('/^\s+fetch_release_tags$/m', $body, $call, PREG_OFFSET_CAPTURE))->toBe(1)
        ->and($call[0][1])->toBeGreaterThan(strpos($body, 'config core.fileMode false'));
});
