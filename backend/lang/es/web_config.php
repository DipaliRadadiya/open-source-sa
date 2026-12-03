<?php

// Web Configuration: an application's own vhost, edited by hand, with every version kept.
return [
    'errors' => [
        'test_failed' => 'La prueba de configuración del servidor web rechazó este cambio, así que no se guardó nada. Su mensaje está abajo.',
        'revision_files_gone' => 'Los archivos de esta versión ya no forman parte del sitio (por ejemplo, cambió su certificado), así que no se puede restaurar.',
        'unreadable' => 'No se pudo leer el vhost actual del sitio, así que no se cambió nada.',
        'unknown_file' => 'Aquí solo se pueden editar los archivos vhost propios de esta aplicación.',
        'empty_file' => ':file no puede estar vacío.',
        'busy' => 'Hay otro cambio de vhost en curso. Inténtalo de nuevo en un momento.',
        'current_revision' => 'La versión actual no se puede eliminar.',
        'no_vhost' => 'Esta aplicación todavía no tiene vhost en este servidor.',
    ],
    'refused' => [
        'load_module' => ':file línea :line: aquí no se permite cargar módulos del servidor web (:text).',
        'include' => ':file línea :line: aquí no se permite incluir otros archivos (:text).',
        'scripting' => ':file línea :line: aquí no se permiten scripts incrustados (:text).',
        'piped_log' => ':file línea :line: no se permite un log que ejecute un comando (:text).',
        'log_path' => ':file línea :line: los logs solo pueden escribirse en la carpeta de logs de este sitio (:text).',
        'outside_home' => ':file línea :line: esta ruta está fuera de la carpeta del sitio (:text).',
        'temp_path' => ':file línea :line: no se permite cambiar las carpetas temporales del servidor web (:text).',
        'socket' => ':file línea :line: solo se puede usar el socket del panel para este sitio (:text).',
        'php_value' => ':file línea :line: los ajustes de PHP van en la página Ajustes de PHP (:text).',
        'certificate_path' => ':file línea :line: los certificados deben estar en /etc/letsencrypt o /etc/ssl (:text).',
        'directive' => ':file línea :line: este ajuste no se puede cambiar aquí (:text).',
    ],
    'sources' => [
        'user' => 'Guardado',
        'restore' => 'Restaurado',
        'reset' => 'Restablecido al predeterminado',
        'panel' => 'Cambiado por el panel',
        'outside' => 'Cambiado fuera del panel',
        'initial' => 'Primera versión',
    ],
    'files' => [
        'main' => 'Principal',
        'https' => 'HTTPS',
    ],
];
