<?php

namespace App\Services\Server\Migrations\Checks;

use App\Contracts\MigrationCheck;
use App\Services\Server\Migrations\CheckResult;
use App\Services\Server\Migrations\MigrationPhpSettings;
use Throwable;

/**
 * Which PHP settings the move carries over (`php_settings` from the source's facts). Never a
 * problem: each value is checked against this server's rules when it is applied, and one it
 * refuses is skipped with a warning, not a failed move. The target reads the values from the
 * source's facts file then, not from this body.
 */
class PhpSettingsCheck implements MigrationCheck
{
    public function key(): string
    {
        return 'php_settings';
    }

    public function field(): string
    {
        return 'php_settings';
    }

    public function run(array $input): CheckResult
    {
        if (! array_key_exists('php_settings', $input)) {
            return new CheckResult($this->key(), skipped: true);
        }

        try {
            $values = array_intersect_key((array) $input['php_settings'], array_flip(MigrationPhpSettings::KEYS));

            if ($values === []) {
                return new CheckResult($this->key(), detail: __('errors/migration.php_settings_defaults'));
            }

            $listed = implode(', ', array_map(
                fn (string $key) => $key.' '.(is_bool($values[$key]) ? ($values[$key] ? 'on' : 'off') : mb_strimwidth((string) $values[$key], 0, 40, '…')),
                array_keys($values),
            ));

            return new CheckResult($this->key(), detail: __('errors/migration.php_settings_detail', ['settings' => $listed]));
        } catch (Throwable $e) {
            // Informational only: a hiccup here must not read as a blocker.
            report($e);

            return new CheckResult($this->key(), skipped: true);
        }
    }
}
