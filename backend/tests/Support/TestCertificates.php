<?php

namespace Tests\Support;

/**
 * Real self-signed certificate/key pairs, so matching, expiry and coverage are checked by OpenSSL
 * rather than against a fixture that only looks right. Shared by the site-migration tests of both
 * ends (a function in one Pest file would be redeclared by the other).
 */
final class TestCertificates
{
    /**
     * @return array{certificate: string, private_key: string}
     */
    public static function pair(string $commonName, int $days = 90): array
    {
        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $csr = openssl_csr_new(['commonName' => $commonName], $key, ['digest_alg' => 'sha256']);
        $cert = openssl_csr_sign($csr, null, $key, $days, ['digest_alg' => 'sha256'], random_int(1, PHP_INT_MAX));

        openssl_x509_export($cert, $pem);
        openssl_pkey_export($key, $privateKey);

        return ['certificate' => $pem, 'private_key' => $privateKey];
    }
}
