<?php

// Web Configuration: an application's own vhost, edited by hand, with every version kept.
return [
    'errors' => [
        'test_failed' => 'Le test de configuration du serveur web a refusé cette modification, rien n’a donc été enregistré. Son message figure ci-dessous.',
        'revision_files_gone' => 'Les fichiers de cette version ne font plus partie du site (par exemple, son certificat a changé), elle ne peut donc pas être restaurée.',
        'unreadable' => 'Le vhost actuel du site n’a pas pu être lu, rien n’a donc été modifié.',
        'unknown_file' => 'Seuls les fichiers vhost propres à cette application peuvent être modifiés ici.',
        'empty_file' => ':file ne peut pas être vide.',
        'busy' => 'Une autre modification de vhost est en cours. Réessayez dans un instant.',
        'current_revision' => 'La version actuelle ne peut pas être supprimée.',
        'no_vhost' => 'Cette application n’a pas encore de vhost sur ce serveur.',
    ],
    'refused' => [
        'load_module' => ':file ligne :line : charger des modules du serveur web n’est pas autorisé ici (:text).',
        'include' => ':file ligne :line : inclure d’autres fichiers n’est pas autorisé ici (:text).',
        'scripting' => ':file ligne :line : les scripts intégrés ne sont pas autorisés ici (:text).',
        'piped_log' => ':file ligne :line : un journal qui exécute une commande n’est pas autorisé (:text).',
        'log_path' => ':file ligne :line : les journaux ne peuvent être écrits que dans le dossier de journaux de ce site (:text).',
        'outside_home' => ':file ligne :line : ce chemin est en dehors du dossier du site (:text).',
        'temp_path' => ':file ligne :line : modifier les dossiers temporaires du serveur web n’est pas autorisé (:text).',
        'socket' => ':file ligne :line : seul le socket du panneau pour ce site peut être utilisé (:text).',
        'php_value' => ':file ligne :line : les réglages PHP se font sur la page Réglages PHP (:text).',
        'certificate_path' => ':file ligne :line : les certificats doivent provenir de /etc/letsencrypt ou /etc/ssl (:text).',
        'directive' => ':file ligne :line : ce réglage ne peut pas être modifié ici (:text).',
    ],
    'sources' => [
        'user' => 'Enregistré',
        'restore' => 'Restauré',
        'reset' => 'Réinitialisé par défaut',
        'panel' => 'Modifié par le panneau',
        'outside' => 'Modifié hors du panneau',
        'initial' => 'Première version',
    ],
    'files' => [
        'main' => 'Principal',
        'https' => 'HTTPS',
    ],
];
