<?php

return [

    // Where one deploy got to. Shown as a badge on every row.
    'status' => [
        'queued' => 'In Warteschlange',
        'running' => 'Läuft',
        'succeeded' => 'Erfolgreich',
        'failed' => 'Fehlgeschlagen',
    ],

    // What started it. "Push" rather than "Webhook" because the user
    // thinks in terms of what they did, not how it reached us.
    'trigger' => [
        'manual' => 'Manuell',
        'webhook' => 'Push',
        'redeploy' => 'Erneut ausgeführt',
        'initial' => 'Erstes Deployment',
    ],

    'script_php_missing' => 'Ihr Deploy-Skript verwendet :variables, aber PHP :versions ist auf diesem Server nicht installiert. Installieren Sie es auf der PHP-Seite oder verwenden Sie {php} für die eigene Version der Website.',

    'laravel_migrate_skipped' => 'Migrationen wurden bei diesem ersten Deployment nicht ausgeführt: Die .env wurde gerade aus .env.example erstellt. Lege deine Datenbank auf der Seite Umgebung fest und deploye erneut, um sie auszuführen.',

    'verify_counted_up' => 'Die Website hat mit HTTP :code geantwortet. Das gilt trotzdem als funktionierend: Nur ein Serverfehler (5xx) lässt ein Deployment fehlschlagen. Prüfen Sie, ob Sie das unter / erwarten.',

];
