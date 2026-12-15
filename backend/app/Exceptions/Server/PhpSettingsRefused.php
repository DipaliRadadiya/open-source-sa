<?php

namespace App\Exceptions\Server;

use RuntimeException;

/**
 * A site's PHP settings could not be put in force. `reason` is a `php_settings.errors.*` key, so
 * each caller words it for its own reader: the PHP Settings screen as a 422 on `settings`, a site
 * migration as a warning that names the setting.
 */
class PhpSettingsRefused extends RuntimeException
{
    public function __construct(public readonly string $reason, public readonly ?string $reference = null)
    {
        parent::__construct("PHP settings refused: {$reason}");
    }
}
