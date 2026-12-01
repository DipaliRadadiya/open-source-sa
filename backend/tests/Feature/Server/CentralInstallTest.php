<?php

use App\Console\Commands\PanelCreateAdmin;
use App\Models\User;
use App\Services\AdministratorRole;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Symfony\Component\Console\Application as ConsoleApplication;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;

uses(RefreshDatabase::class);

/*
 * A server Central builds: the first administrator created during the install, progress reported
 * to Central, a details file left on the box.
 *
 * The first matters most: a fresh panel is open for registration and its first account becomes
 * the administrator, so whoever registers before the owner arrives would own the panel.
 */

/** @return array{0: int, 1: string} */
function runCreateAdmin(string $username, string $stdin): array
{
    $stream = fopen('php://memory', 'r+');
    fwrite($stream, $stdin);
    rewind($stream);

    $input = new ArrayInput(['--username' => $username]);
    $input->setStream($stream);

    $command = app(PanelCreateAdmin::class);
    $command->setLaravel(app());
    $command->setApplication(new ConsoleApplication);

    $output = new BufferedOutput;
    $status = $command->run($input, $output);

    return [$status, $output->fetch()];
}

describe('artisan panel:create-admin', function () {
    it('creates the administrator with every permission, and closes registration', function () {
        [$status, $out] = runCreateAdmin('central-admin', "Random-Strong-Pass-42\n");

        expect($status)->toBe(0);

        $user = User::where('username', 'central-admin')->first();
        expect($user)->not->toBeNull()
            ->and($user->is_admin)->toBeTrue()
            ->and(Hash::check('Random-Strong-Pass-42', $user->password))->toBeTrue()
            ->and($user->roles()->where('slug', AdministratorRole::SLUG)->exists())->toBeTrue()
            ->and($out)->not->toContain('Random-Strong-Pass-42');

        // The door the attacker would have used.
        $this->postJson('/api/auth/register', [
            'name' => 'Intruder', 'username' => 'intruder', 'password' => 'Intruder-Pass-123', 'password_confirmation' => 'Intruder-Pass-123',
        ])->assertForbidden();
    });

    it('keeps spaces in the password and drops only the herestring\'s line ending', function () {
        runCreateAdmin('spaced', "  pass with spaces  \n");

        expect(Hash::check('  pass with spaces  ', User::where('username', 'spaced')->value('password')))->toBeTrue();
    });

    it('refuses a bad username or password without creating anything, and never echoes the password', function (string $username, string $password) {
        [$status, $out] = runCreateAdmin($username, $password."\n");

        expect($status)->toBe(1)->and(User::count())->toBe(0);

        if (trim($password) !== '') {
            expect($out)->not->toContain(trim($password));
        }
    })->with([
        'short password' => ['admin', 'short-pw'],
        'control character' => ['admin', "has\ttab-in-it-0"],
        'username with a space' => ['bad name', 'Long-Enough-Pass-1'],
        'username too short' => ['ab', 'Long-Enough-Pass-1'],
        'no password' => ['admin', ''],
    ]);

    it('is safe to run again: the same administrator is left exactly as it is', function () {
        runCreateAdmin('central-admin', "First-Password-111\n");
        [$status, $out] = runCreateAdmin('central-admin', "Other-Password-222\n");

        expect($status)->toBe(0)
            ->and($out)->toContain('already exists')
            ->and(User::count())->toBe(1)
            ->and(Hash::check('First-Password-111', User::first()->password))->toBeTrue();
    });

    it('never adds a second administrator to a panel that already has one', function () {
        runCreateAdmin('first', "First-Password-111\n");
        [$status, $out] = runCreateAdmin('second', "Second-Password-222\n");

        expect($status)->toBe(0)
            ->and($out)->toContain('An administrator already exists')
            ->and(User::pluck('username')->all())->toBe(['first']);
    });
});

describe('install.sh', function () {
    it('takes the password from the environment only, never a flag', function () {
        $code = installerCode();

        expect($code)->not->toContain('--admin-password')
            ->and($code)->toContain('PANEL_ADMIN_PASSWORD="${PANEL_ADMIN_PASSWORD:-}"');
    });

    it('hands the password to artisan on standard input, and nowhere else', function () {
        $uses = array_values(array_filter(
            preg_split('/\R/', installerCode()) ?: [],
            fn (string $line): bool => str_contains($line, '$PANEL_ADMIN_PASSWORD') || str_contains($line, '${PANEL_ADMIN_PASSWORD'),
        ));

        // Allowed: the default, the validation, the one herestring, and the secrets list that
        // failure log lines are cleaned of. Anything else (argument, log line, progress field) leaks.
        foreach ($uses as $line) {
            expect(
                str_contains($line, 'PANEL_ADMIN_PASSWORD="${PANEL_ADMIN_PASSWORD:-}"')
                || str_contains($line, '<<<"$PANEL_ADMIN_PASSWORD"')
                || str_contains($line, 'for secret in "${PANEL_ADMIN_PASSWORD:-}"')
                || preg_match('/^\s*(if|\[\[|\(\()/', $line) === 1
            )->toBeTrue("unexpected use of the password: {$line}");
        }

        expect(implode("\n", $uses))->toContain('<<<"$PANEL_ADMIN_PASSWORD"');
        expect(installerFn('redact_log'))->toContain('text="${text//"$secret"/[redacted]}"')
            ->and(installerFn('report_log_tail'))->toContain('| redact_log)')
            ->and(installerFn('log_tail'))->toContain('| redact_log |');
        expect(installerFn('send_progress'))->not->toContain('PANEL_ADMIN_PASSWORD')
            ->and(installerFn('write_details_file'))->not->toContain('PANEL_ADMIN_PASSWORD');
    });

    it('creates the administrator right after the migration, before the panel can be reached', function () {
        $backend = installerFn('setup_backend');

        expect(strpos($backend, 'artisan panel:create-admin'))->toBeGreaterThan(strpos($backend, 'artisan migrate --force'))
            ->and(strpos($backend, 'artisan panel:create-admin'))->toBeLessThan(strpos($backend, 'artisan db:seed'));

        // And setup_backend runs before the frontend is built and the services start.
        $main = installerFn('main');
        expect(strpos($main, 'setup_backend'))->toBeLessThan(strpos($main, 'build_frontend'))
            ->and(strpos($main, 'setup_backend'))->toBeLessThan(strpos($main, 'install_services'));
    });

    it('signs progress with the token from a header file, never the command line', function () {
        $fn = installerFn('send_progress');

        expect($fn)->toContain('-H @"${dir}/header"')
            ->and($fn)->toContain('umask 077')
            ->and(preg_match('/curl[^\n]*Authorization/', $fn))->toBe(0);
    });

    it('keeps needrestart from restarting the install halfway through', function () {
        // Without it needrestart restarts the install's own unit after apt upgrades libraries and
        // each restart begins again at step one. Top-level export, so every apt inherits it.
        $top = substr(installerCode(), 0, (int) strpos(installerCode(), 'main() {'));

        expect($top)->toMatch('/^export NEEDRESTART_SUSPEND=1$/m');
    });

    it('gives every report from one run the same started_at, from the first one on', function () {
        $code = installerCode();

        expect($code)->toMatch('/^INSTALL_STARTED="\$\(date \+%s\)"$/m')
            ->and(substr_count($code, 'INSTALL_STARTED='))->toBe(1);
    });

    it('sends seq in milliseconds on every Ubuntu, not with %3N', function () {
        // uutils `date` (Ubuntu 26.04) ignores the width in %3N and prints all nine digits, which
        // a JavaScript client cannot hold exactly.
        $code = implode("\n", array_filter(explode("\n", installerFn('send_progress')), fn ($l) => ! str_starts_with(ltrim($l), '#')));

        expect($code)->not->toContain('%3N')
            ->and($code)->toContain('$(( $(date +%s%N) / 1000000 ))');
    });
});

/*
 * The shell itself, run for real: the reporting function against a receiver on
 * this machine, and the input checks against the cases a caller can get wrong.
 */

it('reports each step to Central as JSON, signed, with the escaping a title needs', function () {
    $dir = sys_get_temp_dir().'/central-progress-'.bin2hex(random_bytes(4));
    mkdir($dir);
    file_put_contents($dir.'/router.php', '<?php file_put_contents(__DIR__."/got.jsonl", json_encode(["auth" => $_SERVER["HTTP_AUTHORIZATION"] ?? null, "body" => json_decode(file_get_contents("php://input"), true)])."\n", FILE_APPEND); http_response_code(204);');
    ['port' => $port, 'process' => $server] = startReportServer($dir.'/router.php');

    $script = installerFunctions('json_str', 'one_line', 'send_progress').'
        PROGRESS_READY=1; DRY_RUN=0; CENTRAL_TOKEN="tok-xyz"; PROGRESS_URL="http://127.0.0.1:'.$port.'/p"
        STEP_NO=4; STEP_TOTAL=18; CURRENT_STEP=$\'Installing "nginx" \\\\ redis\'; INSTALL_STARTED=1700000000; LOG_FILE=/var/log/install.log
        branding_name() { echo Panel; }; installed_version() { echo 1.2.3; }
        SCHEME=https; PANEL_HOST=p.test; API_HOST=a.test; STACK=lemp; WEB_SERVER=nginx; PANEL_ADMIN_USERNAME=boss
        PANEL_ADMIN_PASSWORD=never-sent-anywhere
        send_progress installing; sleep 1
        send_progress installed';
    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
    proc_terminate($server);

    $got = array_map(fn ($line) => json_decode($line, true), file($dir.'/got.jsonl', FILE_IGNORE_NEW_LINES) ?: []);
    $raw = (string) file_get_contents($dir.'/got.jsonl');
    exec('rm -rf '.escapeshellarg($dir));

    expect($code)->toBe(0)
        ->and($got)->toHaveCount(2)
        ->and($got[0]['auth'])->toBe('Bearer tok-xyz')
        ->and($got[0]['body'])->toMatchArray(['state' => 'installing', 'step' => 4, 'total' => 18, 'title' => 'Installing "nginx" \\ redis'])
        ->and($got[1]['body'])->toMatchArray(['state' => 'installed', 'panel_url' => 'https://p.test', 'api_url' => 'https://a.test', 'stack' => 'lemp', 'admin_username' => 'boss'])
        ->and($raw)->not->toContain('never-sent-anywhere');
});

/**
 * The `failed` report send_progress POSTs when the install log holds $log
 * (null: no log yet), as Central receives it.
 *
 * @return array{body: array<string, mixed>|null, raw: string}
 */
function failedProgressReport(?string $log): array
{
    $dir = sys_get_temp_dir().'/central-progress-'.bin2hex(random_bytes(4));
    mkdir($dir);
    file_put_contents($dir.'/router.php', '<?php file_put_contents(__DIR__."/got.raw", file_get_contents("php://input")); http_response_code(204);');
    if ($log !== null) {
        file_put_contents($dir.'/install.log', $log);
    }
    ['port' => $port, 'process' => $server] = startReportServer($dir.'/router.php');

    $script = installerFunctions('json_str', 'json_text', 'one_line', 'redact_log', 'report_log_tail', 'send_progress').'
        PROGRESS_READY=1; DRY_RUN=0; PROGRESS_URL="http://127.0.0.1:'.$port.'/p"; LOG_FILE='.escapeshellarg($dir.'/install.log').'
        STEP_NO=14; STEP_TOTAL=20; CURRENT_STEP="Setting up the API"; INSTALL_STARTED=1700000000
        CENTRAL_TOKEN="central-tok-SECRET"; PANEL_ADMIN_PASSWORD="admin-pw-SECRET"; REDIS_PASSWORD="redis-pw-SECRET"
        REDACT=("stale-redis-SECRET" "redis-pw-SECRET")
        send_progress failed "Could not create the administrator"';
    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
    proc_terminate($server);

    $raw = (string) @file_get_contents($dir.'/got.raw');
    exec('rm -rf '.escapeshellarg($dir));

    expect($code)->toBe(0);

    return ['body' => json_decode($raw, true), 'raw' => $raw];
}

it('sends the end of the log with a failed report: 40 lines, colourless, secrets redacted', function () {
    $lines = [];
    for ($i = 1; $i <= 100; $i++) {
        $lines[] = "\e[32m✓\e[0m line {$i}: \"quoted\" back\\slash\ttab";
    }
    $lines[] = 'Could not create the administrator: ERR AUTH redis-pw-SECRET failed (admin-pw-SECRET, central-tok-SECRET, stale-redis-SECRET)';
    $report = failedProgressReport(implode("\n", $lines)."\n");

    $tail = $report['body']['log_tail'] ?? null;
    $got = explode("\n", (string) $tail);

    expect($report['body'])->toMatchArray(['state' => 'failed', 'reason' => 'Could not create the administrator'])
        ->and($report['body']['log_file'] ?? null)->toEndWith('/install.log')
        ->and($tail)->toBeString()
        ->and($got)->toHaveCount(40)
        ->and($got[0])->toBe("✓ line 62: \"quoted\" back\\slash\ttab")
        ->and($got[39])->toBe('Could not create the administrator: ERR AUTH [redacted] failed ([redacted], [redacted], [redacted])')
        ->and($tail)->not->toContain("\e")
        ->and($report['raw'])->not->toContain('SECRET');
});

it('caps the log in a failed report at 8 KB, keeping the end, in whole characters', function () {
    // Two-byte characters, so the 8 KB cut lands inside one.
    $lines = array_map(fn (int $i) => str_repeat('é', 500).$i, range(1, 40));
    $report = failedProgressReport(implode("\n", $lines)."\n");

    $tail = (string) ($report['body']['log_tail'] ?? '');

    expect($report['body'])->not->toBeNull()
        ->and(strlen($tail))->toBeLessThanOrEqual(8192)->toBeGreaterThan(8000)
        ->and(mb_check_encoding($tail, 'UTF-8'))->toBeTrue()
        ->and($tail)->toEndWith('é40');
});

it('sends an empty log_tail when the install stopped before the log existed', function () {
    $report = failedProgressReport(null);

    expect($report['body'])->toMatchArray(['state' => 'failed', 'log_tail' => ''])
        // No log to point at: the key is left out, not a path to nothing.
        ->and($report['body'])->not->toHaveKey('log_file');
});

it('checks Central\'s inputs before anything happens', function (array $env, ?string $error) {
    $assign = implode('; ', array_map(fn ($k, $v) => $k.'='.escapeshellarg($v), array_keys($env), $env));
    $script = installerFunctions('validate_central_inputs').'
        die() { echo "DIE: $*"; exit 3; }
        PANEL_ADMIN_USERNAME=""; PANEL_ADMIN_PASSWORD=""; PROGRESS_URL=""; CENTRAL_TOKEN=""; PROGRESS_READY=0
        '.$assign.'
        validate_central_inputs; echo "OK ready=$PROGRESS_READY"';
    exec('bash -c '.escapeshellarg($script).' 2>&1', $out);
    $said = implode("\n", $out);

    if ($error === null) {
        expect($said)->toStartWith('OK');
    } else {
        expect($said)->toContain('DIE: ')->toContain($error);
    }
})->with([
    'nothing set: as today' => [[], null],
    'admin pair' => [['PANEL_ADMIN_USERNAME' => 'boss', 'PANEL_ADMIN_PASSWORD' => 'Long-Enough-Pass-1'], null],
    'username alone' => [['PANEL_ADMIN_USERNAME' => 'boss'], 'set both'],
    'password alone' => [['PANEL_ADMIN_PASSWORD' => 'Long-Enough-Pass-1'], 'set both'],
    'bad username' => [['PANEL_ADMIN_USERNAME' => 'b o s s', 'PANEL_ADMIN_PASSWORD' => 'Long-Enough-Pass-1'], 'username'],
    'short password' => [['PANEL_ADMIN_USERNAME' => 'boss', 'PANEL_ADMIN_PASSWORD' => 'short'], '12-128'],
    'password with a newline' => [['PANEL_ADMIN_USERNAME' => 'boss', 'PANEL_ADMIN_PASSWORD' => "Long-Enough\nPass-1"], 'control'],
    'https progress with token' => [['PROGRESS_URL' => 'https://central.test/p', 'CENTRAL_TOKEN' => 't'], null],
    'progress to this machine over http' => [['PROGRESS_URL' => 'http://127.0.0.1:9000/p', 'CENTRAL_TOKEN' => 't'], null],
    'plain http elsewhere' => [['PROGRESS_URL' => 'http://central.test/p', 'CENTRAL_TOKEN' => 't'], 'https'],
    'progress without a token' => [['PROGRESS_URL' => 'https://central.test/p'], 'CENTRAL_TOKEN'],
]);

it('keeps needrestart away from the install\'s own service, and only from it', function () {
    // unattended-upgrades runs its own apt and calls needrestart, which could restart the install's
    // unit; NEEDRESTART_SUSPEND cannot reach another process's apt.
    $dir = sys_get_temp_dir().'/nr-'.bin2hex(random_bytes(4));
    mkdir($dir.'/confd', 0777, true);
    file_put_contents($dir.'/cgroup', "0::/system.slice/run-u42.service\n");

    $script = installerFunctions('protect_from_needrestart', 'release_needrestart').'
        ok() { :; }; PANEL_SLUG=panel; NEEDRESTART_GUARD=""
        protect_from_needrestart '.escapeshellarg($dir.'/cgroup').' '.escapeshellarg($dir.'/confd').'
        perl -e \'our %nrconf; do $ARGV[0]; die $@ if $@; my ($re) = keys %{$nrconf{override_rc}}; print join(",", map { $_ =~ $re ? 1 : 0 } qw(run-u42.service nginx.service run-u42.service-old)), "\n"\' "$NEEDRESTART_GUARD"
        release_needrestart; ls '.escapeshellarg($dir.'/confd').' | wc -l';
    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
    exec('rm -rf '.escapeshellarg($dir));

    // Its own unit only; then gone.
    expect($code)->toBe(0)->and($out)->toBe(['1,0,0', '0']);
});

it('asks nothing of needrestart from a terminal, where there is no service to protect', function () {
    $dir = sys_get_temp_dir().'/nr-'.bin2hex(random_bytes(4));
    mkdir($dir.'/confd', 0777, true);
    file_put_contents($dir.'/cgroup', "0::/user.slice/user-1000.slice/session-7.scope\n");

    $script = installerFunctions('protect_from_needrestart').'
        ok() { :; }; PANEL_SLUG=panel; NEEDRESTART_GUARD=""
        protect_from_needrestart '.escapeshellarg($dir.'/cgroup').' '.escapeshellarg($dir.'/confd').'
        echo "guard=[$NEEDRESTART_GUARD]"; ls '.escapeshellarg($dir.'/confd').' | wc -l';
    exec('bash -c '.escapeshellarg($script).' 2>&1', $out);
    exec('rm -rf '.escapeshellarg($dir));

    expect($out)->toBe(['guard=[]', '0']);
});

it('sets the guard before the first apt run and lifts it once installed', function () {
    $main = installerFn('main');
    $finish = installerFn('finish');

    // Checked first: a missing call is `false`, and false < any position.
    expect(strpos($main, 'protect_from_needrestart'))->toBeInt()
        ->and(strpos($finish, 'release_needrestart'))->toBeInt();

    expect(strpos($main, 'protect_from_needrestart'))->toBeLessThan(strpos($main, 'install_packages'))
        ->and(strpos($finish, 'release_needrestart'))->toBeGreaterThan(strpos($finish, 'save_install_state installed'));
});

/*
 * A customer watching an install in Central saw about 20 steps. Central is now sent 8 phases; the
 * terminal and the log keep every step.
 */
describe('phases reported to Central', function () {
    /** Run $body after the installer's reporting functions; returns what Central received. */
    function phaseReports(string $body): array
    {
        $dir = sys_get_temp_dir().'/central-phase-'.bin2hex(random_bytes(4));
        mkdir($dir);
        file_put_contents($dir.'/router.php', '<?php file_put_contents(__DIR__."/got.jsonl", file_get_contents("php://input")."\n", FILE_APPEND); http_response_code(204);');
        ['port' => $port, 'process' => $server] = startReportServer($dir.'/router.php');

        $script = installerFunctions('json_str', 'json_text', 'one_line', 'redact_log', 'report_log_tail', 'send_progress').'
            PROGRESS_READY=1; DRY_RUN=0; CENTRAL_TOKEN="t"; PROGRESS_URL="http://127.0.0.1:'.$port.'/p"
            INSTALL_STARTED=1700000000; LOG_FILE=/nonexistent; STEP_NO=0; STEP_TOTAL=20; CURRENT_STEP="starting up"
            PHASE_NO=0; PHASE_TITLE=""; PHASE_TOTAL=8; PHASE_SENT=0
            phase() { PHASE_NO="$1"; PHASE_TITLE="$2"; }
            step() { STEP_NO=$((STEP_NO + 1)); CURRENT_STEP="$*"; send_progress installing; sleep 0.2; }
            '.$body.'
            sleep 1';
        exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);
        proc_terminate($server);

        // Reports go out in the background, so they can arrive out of order: sorted by `seq`, as
        // Central does.
        $got = array_values(array_filter(array_map(fn ($l) => json_decode($l, true), file($dir.'/got.jsonl', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [])));
        usort($got, fn ($a, $b) => $a['seq'] <=> $b['seq']);
        exec('rm -rf '.escapeshellarg($dir));
        expect($code)->toBe(0, implode("\n", $out));

        return $got;
    }

    it('sends one report per phase, numbered 1 to 8 of 8, for the twenty steps of a real run', function () {
        $got = phaseReports('
            phase 1 "Checking the server"; step "Checking this server"; step "Choosing the stack"; step "Working out the address"; step "Checking requirements"; step "Checking memory"
            phase 2 "Installing system packages"; step "Creating the panel account"; step "Installing packages"
            phase 3 "Installing Node.js"; step "Installing Node 26 (fnm)"
            phase 4 "Downloading the panel"; step "Fetching the panel"
            phase 5 "Setting up services"; step "Securing Redis"; step "Setting up local mail (Postfix)"; step "Configuring PHP-FPM"; step "Configuring nginx"
            phase 6 "Setting up HTTPS"; step "Setting up HTTPS"
            phase 7 "Setting up the panel"; step "Setting up the API"; step "Building the panel"; step "Installing services"
            phase 8 "Securing and checking"; step "Granting the panel its privileges"; step "Checking the firewall"; step "Finishing up"; step "Checking the installation"');

        expect(array_column($got, 'step'))->toBe([1, 2, 3, 4, 5, 6, 7, 8])
            ->and(array_unique(array_column($got, 'total')))->toBe([8])
            ->and(array_column($got, 'title'))->toBe(['Checking the server', 'Installing system packages', 'Installing Node.js', 'Downloading the panel', 'Setting up services', 'Setting up HTTPS', 'Setting up the panel', 'Securing and checking'])
            // The step that opened the phase travels with it.
            ->and($got[4]['detail'])->toBe('Securing Redis');
    });

    it('names the exact step that failed inside its phase', function () {
        $got = phaseReports('
            phase 5 "Setting up services"; step "Securing Redis"
            send_progress failed "Redis did not start"');

        expect(end($got))->toMatchArray(['state' => 'failed', 'step' => 5, 'total' => 8, 'title' => 'Setting up services: Securing Redis', 'reason' => 'Redis did not start']);
    });

    it('still sends the live line of a long command inside a phase', function () {
        $got = phaseReports('
            PROGRESS_ACTIVITY=1
            phase 2 "Installing system packages"; step "Installing packages"
            ACTIVITY_CODE=apt_install ACTIVITY_TEXT="downloading 40%" ACTIVITY_ELAPSED=12 send_progress installing');

        expect($got)->toHaveCount(2)
            ->and($got[1])->toMatchArray(['step' => 2, 'activity_code' => 'apt_install']);
    });
});

it('sets the 8 phases in main(), in order, around the steps they cover', function () {
    $main = installerFn('main');

    preg_match_all('/^\s*phase (\d) "([^"]+)"$/m', $main, $phases);

    expect(array_map('intval', $phases[1]))->toBe([1, 2, 3, 4, 5, 6, 7, 8])
        ->and(strpos($main, 'phase 1 '))->toBeLessThan(strpos($main, 'preflight'))
        ->and(strpos($main, 'phase 5 '))->toBeLessThan(strpos($main, 'configure_redis'))
        ->and(strpos($main, 'phase 8 '))->toBeLessThan(strpos($main, 'configure_sudoers'));
});
