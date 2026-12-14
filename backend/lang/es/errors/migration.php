<?php

return [
    'summary' => '{1} Este sitio aún no se puede mover a este servidor. Corrige el problema de abajo.|[2,*] Este sitio aún no se puede mover a este servidor. Corrige los :count problemas de abajo.',
    'busy' => 'Ya hay otra migración o copia en curso para «:name». Espera a que termine y vuelve a comprobarlo.',

    'name_taken' => 'Ya existe un sitio llamado «:name» en este servidor.',
    'name_taken_on_disk' => 'El nombre «:name» lo usa un archivo de este servidor que no creó el panel (:what).',
    'name_invalid' => '«:name» no se puede usar como nombre de sitio.',
    'name_folder_exists' => 'La carpeta :path ya existe en este servidor. Elige otro nombre de sitio.',
    'file_pool' => 'pool de PHP :file',
    'file_vhost' => 'configuración del servidor web :file',

    'domain_taken' => ':domain ya lo usa el sitio «:site» en este servidor.',
    'domain_taken_on_disk' => ':domain aparece en una configuración del servidor web de este servidor que no creó el panel (:file).',

    'system_user_taken' => 'Ya existe un usuario del sistema «:user» en este servidor. Elige otro nombre o selecciona a propósito ese usuario como propietario del sitio.',
    'system_user_reserved' => '«:user» está reservado en este servidor y no puede ser propietario de un sitio.',
    'system_user_missing' => 'No existe ningún usuario del sistema «:user» en este servidor.',

    'db_taken' => 'Ya existe una base de datos «:db» en este servidor.',
    'db_taken_on_engine' => 'Ya existe una base de datos «:db» en :engine en este servidor (no la creó el panel).',
    'db_user_taken' => 'Ya existe un usuario de base de datos «:user» en este servidor.',
    'db_user_taken_on_engine' => 'Ya existe un usuario de base de datos «:user» en :engine en este servidor (no lo creó el panel).',
    'db_engine_missing' => ':engine no está instalado en este servidor. Instálalo primero desde Configuración.',
    'db_version_older' => 'Este servidor tiene :engine :target, una versión anterior a la :source del origen. No se admite mover a una versión anterior.',

    'php_missing' => 'PHP :version no está instalado en este servidor. Instálalo primero desde Ajustes de PHP.',
    'web_server_different' => 'Este servidor usa :target y el origen usa :source. Todavía no se admite mover entre servidores web distintos.',
    'site_type_unsupported' => 'Los sitios de tipo :type todavía no se pueden mover.',

    'disk_space' => 'No hay suficiente espacio libre en disco: se necesitan :needed y hay :free libres.',
    'disk_detail' => ':free libres, :needed necesarios',

    'check_failed' => 'No se pudo comprobar :what en este servidor: :reason.',
    'what_name' => 'el nombre del sitio',
    'what_domain' => 'los dominios',
    'what_system_user' => 'el usuario del sistema',
    'what_database' => 'la base de datos',
    'what_runtime' => 'la versión de PHP y el servidor web',
    'what_php' => 'las versiones de PHP',
    'what_web_server' => 'el servidor web',
    'what_disk' => 'el espacio libre en disco',
    'reason_no_answer' => 'el servidor no respondió',
    'reason_engine_down' => ':engine está instalado pero no responde',
    'reason_web_server_unknown' => 'el panel no puede saber qué servidor web se ejecuta aquí',
    'reason_php_unreadable' => 'no se pudieron leer las versiones de PHP instaladas',
    'reason_disk_unmeasured' => 'no se pudo medir :path',
];
