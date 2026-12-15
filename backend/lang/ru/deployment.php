<?php

return [

    // Where one deploy got to. Shown as a badge on every row.
    'status' => [
        'queued' => 'В очереди',
        'running' => 'Выполняется',
        'succeeded' => 'Успешно',
        'failed' => 'Ошибка',
    ],

    // What started it. "Push" rather than "Webhook" because the user
    // thinks in terms of what they did, not how it reached us.
    'trigger' => [
        'manual' => 'Вручную',
        'webhook' => 'Push',
        'redeploy' => 'Повтор',
        'initial' => 'Первое развёртывание',
    ],

    'script_php_missing' => 'Скрипт деплоя использует :variables, но PHP :versions не установлен на этом сервере. Установите его на экране PHP или используйте {php} для версии самого приложения.',

    'laravel_migrate_skipped' => 'Миграции не запускались при этом первом развёртывании: файл .env только что создан из .env.example. Укажите базу данных на экране «Окружение» и разверните снова, чтобы их выполнить.',

    'verify_counted_up' => 'Сайт ответил HTTP :code. Это всё равно считается рабочим состоянием: развёртывание завершается ошибкой только при ошибке сервера (5xx). Проверьте, что это ожидаемый ответ для /.',

];
