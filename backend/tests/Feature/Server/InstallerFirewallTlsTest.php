<?php

/*
 * On a server whose ufw is already on (Vultr's Ubuntu images) the installer asked Let's Encrypt for
 * a certificate before it had opened port 80, so the request timed out and the panel fell back to
 * a self-signed certificate; the interface's own server then refused that certificate calling the
 * API (DEPTH_ZERO_SELF_SIGNED_CERT) and every page answered 500.
 */

function firewallTlsBash(string $script): array
{
    $script = 'set -Eeuo pipefail
        ok() { echo "ok: $*"; }; skip() { echo "skip: $*"; }; warn() { echo "warn: $*"; }; say() { echo "$*"; }
        '.$script;
    exec('bash -c '.escapeshellarg($script).' 2>&1', $out, $code);

    return ['code' => $code, 'out' => implode("\n", $out)];
}

it('opens SSH, 80 and 443 before it asks for the certificate', function () {
    $main = installerFn('main');

    expect($main)->toContain('open_web_ports')
        ->and(strpos($main, 'open_web_ports'))->toBeLessThan(strpos($main, 'configure_tls'))
        // Before anything that bakes the scheme in, as configure_tls must be.
        ->and(strpos($main, 'configure_tls'))->toBeLessThan(strpos($main, 'setup_backend'));
});

it('adds the rules without ever switching ufw on', function () {
    $run = firewallTlsBash(installerFunctions('open_web_ports').'
        find_ssh_port() { echo 2222; }
        run() { echo "RUN $*"; }
        ufw() { :; }
        open_web_ports');

    expect($run['code'])->toBe(0, $run['out'])
        ->and($run['out'])->toContain('RUN ufw allow 2222/tcp')
        ->and($run['out'])->toContain('RUN ufw allow 80/tcp')
        ->and($run['out'])->toContain('RUN ufw allow 443/tcp')
        ->and($run['out'])->not->toContain('enable');
});

it('does nothing on a server without ufw', function () {
    $run = firewallTlsBash(installerFunctions('open_web_ports').'
        command() { [ "$2" = ufw ] && return 1; builtin command "$@"; }
        run() { echo "RUN $*"; }
        open_web_ports; echo DONE');

    expect($run['code'])->toBe(0, $run['out'])
        ->and($run['out'])->toContain('DONE')
        ->and($run['out'])->not->toContain('RUN');
});

it('makes the self-signed certificate for the panel and the API names', function () {
    $dir = sys_get_temp_dir().'/selfsigned-'.uniqid();
    mkdir($dir);

    // The installer's own function, with /etc/ssl/<slug> redirected to a scratch directory.
    $run = firewallTlsBash(installerFunctions('self_signed_names', 'make_self_signed_certificate').'
        run() { "$@"; }
        mkdir() { :; }
        openssl() { local a=(); for x in "$@"; do a+=("${x//\/etc\/ssl\/x/'.$dir.'}"); done; command openssl "${a[@]}" 2>/dev/null; }
        PANEL_SLUG=x; PANEL_HOST=panel.203-0-113-5.nip.io; API_HOST=api.203-0-113-5.nip.io; SINGLE_HOST=0
        make_self_signed_certificate
        command openssl x509 -in '.escapeshellarg($dir.'/cert.pem').' -noout -ext subjectAltName');

    exec('rm -rf '.escapeshellarg($dir));

    expect($run['code'])->toBe(0, $run['out'])
        ->and($run['out'])->toContain('DNS:panel.203-0-113-5.nip.io')
        ->and($run['out'])->toContain('DNS:api.203-0-113-5.nip.io');
});

it('names one host when the panel and the API share it', function () {
    $run = firewallTlsBash(installerFunctions('self_signed_names').'
        PANEL_HOST=panel.example.com; API_HOST=panel.example.com; SINGLE_HOST=1
        self_signed_names');

    expect($run['out'])->toBe('DNS:panel.example.com');
});

it('makes the interface trust the self-signed certificate, and only that one', function (string $state, bool $trusts) {
    $run = firewallTlsBash(installerFunctions('frontend_extra_ca_line').'
        PANEL_SLUG=panel; TLS_STATE='.$state.'
        frontend_extra_ca_line');

    if ($trusts) {
        expect($run['out'])->toBe('Environment=NODE_EXTRA_CA_CERTS=/etc/ssl/panel/cert.pem');
    } else {
        expect($run['out'])->not->toContain('Environment=');
    }

    // The unit the installer writes carries the line.
    expect(installerFn('install_services'))->toContain('extra_ca_line="$(frontend_extra_ca_line)"')
        ->and(installerFn('install_services'))->toContain("Environment=NODE_ENV=production\n\${extra_ca_line}\n");
})->with([
    'self-signed' => ['self-signed', true],
    'Let\'s Encrypt' => ['letsencrypt', false],
    'plain HTTP' => ['none', false],
]);
