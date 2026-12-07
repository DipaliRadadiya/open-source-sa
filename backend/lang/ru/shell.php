<?php

/*
 * Human labels for the login shells a system user can be given. The stored
 * value is the binary path `usermod -s` needs; these are what the panel shows
 * instead, because "/usr/sbin/nologin" does not tell a non-sysadmin that they
 * are turning login off.
 */

return [
    'bash' => [
        'title' => 'Полный доступ к оболочке (bash)',
        'description' => 'Может входить и загружать файлы. Лучший выбор для большинства.',
    ],
    'sh' => [
        'title' => 'Базовая оболочка (sh)',
        'description' => 'Может входить и загружать файлы, но вводить команды менее удобно. Лучше bash.',
    ],
    'zsh' => [
        'title' => 'Полный доступ к оболочке (zsh)',
        'description' => 'Работает как bash. Выбирайте, только если предпочитаете zsh.',
    ],
    'nologin' => [
        'title' => 'Без входа',
        'description' => 'Не может ни входить, ни загружать файлы. Сайт продолжает работать. Самый безопасный вариант.',
    ],
    'false' => [
        'title' => 'Без входа (устаревший)',
        'description' => 'Работает как «Без входа». Оставлен для старых серверов.',
    ],
];
