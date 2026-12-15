<?php

return [

    // Where one deploy got to. Shown as a badge on every row.
    'status' => [
        'queued' => 'En cola',
        'running' => 'En curso',
        'succeeded' => 'Correcto',
        'failed' => 'Fallido',
    ],

    // What started it. "Push" rather than "Webhook" because the user
    // thinks in terms of what they did, not how it reached us.
    'trigger' => [
        'manual' => 'Manual',
        'webhook' => 'Push',
        'redeploy' => 'Reejecución',
        'initial' => 'Primer despliegue',
    ],

    'script_php_missing' => 'Tu script de despliegue usa :variables, pero PHP :versions no está instalado en este servidor. Instálalo en la pantalla de PHP o usa {php} para la versión de la propia aplicación.',

    'laravel_migrate_skipped' => 'No se ejecutaron las migraciones en este primer despliegue: el .env se acaba de crear a partir de .env.example. Configura tu base de datos en la pantalla Entorno y vuelve a desplegar para ejecutarlas.',

    'verify_counted_up' => 'El sitio respondió HTTP :code. Aun así cuenta como funcionando: solo un error del servidor (5xx) hace fallar un despliegue. Compruebe que es lo que espera en /.',

];
