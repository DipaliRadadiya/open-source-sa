<?php

/*
 * Human labels for the login shells a system user can be given. The stored
 * value is the binary path `usermod -s` needs; these are what the panel shows
 * instead, because "/usr/sbin/nologin" does not tell a non-sysadmin that they
 * are turning login off.
 */

return [
    'bash' => [
        'title' => 'Full shell access (bash)',
        'description' => 'Can log in and upload files. Best for most users.',
    ],
    'sh' => [
        'title' => 'Basic shell (sh)',
        'description' => 'Can log in and upload files, but typing commands is less comfortable. Use bash instead.',
    ],
    'zsh' => [
        'title' => 'Full shell access (zsh)',
        'description' => 'Works like bash. Choose only if you prefer zsh.',
    ],
    'nologin' => [
        'title' => 'No login',
        'description' => 'Cannot log in or upload files. The website keeps working. Safest choice.',
    ],
    'false' => [
        'title' => 'No login (legacy)',
        'description' => 'Works like No login. Kept for older servers.',
    ],
];
