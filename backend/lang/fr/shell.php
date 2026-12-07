<?php

/*
 * Human labels for the login shells a system user can be given. The stored
 * value is the binary path `usermod -s` needs; these are what the panel shows
 * instead, because "/usr/sbin/nologin" does not tell a non-sysadmin that they
 * are turning login off.
 */

return [
    'bash' => [
        'title' => 'Accès shell complet (bash)',
        'description' => 'Peut se connecter et envoyer des fichiers. Le meilleur choix pour la plupart.',
    ],
    'sh' => [
        'title' => 'Shell basique (sh)',
        'description' => 'Peut se connecter et envoyer des fichiers, mais taper des commandes est moins pratique. Préférez bash.',
    ],
    'zsh' => [
        'title' => 'Accès shell complet (zsh)',
        'description' => 'Fonctionne comme bash. À choisir seulement si vous préférez zsh.',
    ],
    'nologin' => [
        'title' => 'Pas de connexion',
        'description' => 'Ne peut ni se connecter ni envoyer de fichiers. Le site continue de fonctionner. Le choix le plus sûr.',
    ],
    'false' => [
        'title' => 'Pas de connexion (ancien)',
        'description' => 'Fonctionne comme « Pas de connexion ». Conservé pour les anciens serveurs.',
    ],
];
