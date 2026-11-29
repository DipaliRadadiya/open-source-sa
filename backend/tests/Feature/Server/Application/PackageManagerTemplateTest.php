<?php

use Symfony\Component\Process\Process;

/*
 * The yarn and pnpm templates ended in `grep -q '"build"' package.json && yarn build`. The deploy
 * runs under `set -e`, so for a project with no build script that last line's failed grep was the
 * script's exit status: `yarn install` succeeded, and the deploy failed with nothing to say why.
 * Found on a fresh server with a real yarn project. Run here in a real shell.
 */
function runTemplate(string $manager, array $scripts, bool $buildFails = false): array
{
    $dir = sys_get_temp_dir().'/pm-template-'.uniqid();
    mkdir("{$dir}/bin", 0777, true);
    file_put_contents("{$dir}/package.json", json_encode(['name' => 'x', 'scripts' => (object) $scripts]));
    $exit = $buildFails ? 'if [ "$1" = build ]; then exit 3; fi' : '';
    file_put_contents("{$dir}/bin/{$manager}", "#!/bin/sh\necho \"\$@\" >> {$dir}/calls\n{$exit}\n");
    chmod("{$dir}/bin/{$manager}", 0755);

    $template = (string) config("server.deployments.package_manager_scripts.{$manager}");
    $process = new Process(['sh', '-c', "set -e\nexport PATH={$dir}/bin:\$PATH\ncd {$dir}\n{$template}"]);
    $process->run();

    return [$process->getExitCode(), is_file("{$dir}/calls") ? trim((string) file_get_contents("{$dir}/calls")) : ''];
}

it('installs and succeeds for a project with no build script', function (string $manager) {
    [$exit, $calls] = runTemplate($manager, ['start' => 'node index.js']);

    expect($exit)->toBe(0)->and($calls)->toBe('install --frozen-lockfile');
})->with(['yarn', 'pnpm']);

it('builds a project that has a build script', function (string $manager) {
    [$exit, $calls] = runTemplate($manager, ['build' => 'vite build']);

    expect($exit)->toBe(0)->and($calls)->toBe("install --frozen-lockfile\nbuild");
})->with(['yarn', 'pnpm']);

it('still fails the deploy when the build itself fails', function (string $manager) {
    [$exit] = runTemplate($manager, ['build' => 'vite build'], buildFails: true);

    expect($exit)->not->toBe(0);
})->with(['yarn', 'pnpm']);
