<?php

return [

    // Where one deploy got to. Shown as a badge on every row.
    'status' => [
        'queued' => 'En file',
        'running' => 'En cours',
        'succeeded' => 'Réussi',
        'failed' => 'Échoué',
    ],

    // What started it. "Push" rather than "Webhook" because the user
    // thinks in terms of what they did, not how it reached us.
    'trigger' => [
        'manual' => 'Manuel',
        'webhook' => 'Push',
        'redeploy' => 'Relance',
        'initial' => 'Premier déploiement',
    ],

    'script_php_missing' => 'Votre script de déploiement utilise :variables, mais PHP :versions n’est pas installé sur ce serveur. Installez-le depuis l’écran PHP, ou utilisez {php} pour la version propre à l’application.',

    'laravel_migrate_skipped' => 'Les migrations n’ont pas été lancées lors de ce premier déploiement : le .env vient d’être créé à partir de .env.example. Configurez votre base de données sur l’écran Environnement, puis redéployez pour les lancer.',

    'verify_counted_up' => 'Le site a répondu HTTP :code. Cela compte quand même comme fonctionnel : seule une erreur serveur (5xx) fait échouer un déploiement. Vérifiez que c\'est ce que vous attendez sur /.',

];
