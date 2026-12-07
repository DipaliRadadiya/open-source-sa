<?php

/*
 * Human labels for the login shells a system user can be given. The stored
 * value is the binary path `usermod -s` needs; these are what the panel shows
 * instead, because "/usr/sbin/nologin" does not tell a non-sysadmin that they
 * are turning login off.
 */

return [
    'bash' => [
        'title' => 'Voller Shell-Zugriff (bash)',
        'description' => 'Kann sich anmelden und Dateien hochladen. Für die meisten die beste Wahl.',
    ],
    'sh' => [
        'title' => 'Einfache Shell (sh)',
        'description' => 'Kann sich anmelden und Dateien hochladen, aber Befehle tippen ist weniger bequem. Besser bash nutzen.',
    ],
    'zsh' => [
        'title' => 'Voller Shell-Zugriff (zsh)',
        'description' => 'Funktioniert wie bash. Nur wählen, wenn Sie zsh bevorzugen.',
    ],
    'nologin' => [
        'title' => 'Keine Anmeldung',
        'description' => 'Kann sich weder anmelden noch Dateien hochladen. Die Website läuft weiter. Die sicherste Wahl.',
    ],
    'false' => [
        'title' => 'Keine Anmeldung (veraltet)',
        'description' => 'Funktioniert wie „Keine Anmeldung“. Für ältere Server beibehalten.',
    ],
];
