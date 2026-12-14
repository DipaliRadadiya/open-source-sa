<?php

return [
    'summary' => '{1} This site can\'t be moved to this server yet. Fix the problem below.|[2,*] This site can\'t be moved to this server yet. Fix the :count problems below.',
    'busy' => 'Another migration or copy is already running for “:name”. Wait for it to finish, then check again.',

    'name_taken' => 'A site named “:name” already exists on this server.',
    'name_taken_on_disk' => 'The name “:name” is used by a file on this server the panel didn\'t create (:what).',
    'name_invalid' => '“:name” can\'t be used as a site name.',
    'name_folder_exists' => 'The folder :path already exists on this server. Choose another site name.',
    'file_pool' => 'PHP pool :file',
    'file_vhost' => 'web server config :file',

    'domain_taken' => ':domain is already used by the site “:site” on this server.',
    'domain_taken_on_disk' => ':domain is in a web server config on this server that the panel didn\'t create (:file).',

    'system_user_taken' => 'A system user “:user” already exists on this server. Choose another name, or pick that user as the site owner on purpose.',
    'system_user_reserved' => '“:user” is reserved on this server and can\'t own a site.',
    'system_user_missing' => 'There is no system user “:user” on this server.',

    'db_taken' => 'A database “:db” already exists on this server.',
    'db_taken_on_engine' => 'A database “:db” already exists in :engine on this server (not created by the panel).',
    'db_user_taken' => 'A database user “:user” already exists on this server.',
    'db_user_taken_on_engine' => 'A database user “:user” already exists in :engine on this server (not created by the panel).',
    'db_engine_missing' => ':engine isn\'t installed on this server. Install it from Setup first.',
    'db_version_older' => 'This server has :engine :target, older than the source\'s :source. Moving to an older version isn\'t supported.',

    'php_missing' => 'PHP :version isn\'t installed on this server. Install it from PHP Settings first.',
    'web_server_different' => 'This server runs :target; the source runs :source. Moving between different web servers isn\'t supported yet.',
    'site_type_unsupported' => ':type sites can\'t be moved yet.',

    'disk_space' => 'Not enough free disk space: :needed needed, :free free.',
    'disk_detail' => ':free free, :needed needed',

    'check_failed' => 'Couldn\'t check :what on this server: :reason.',
    'what_name' => 'the site name',
    'what_domain' => 'the domains',
    'what_system_user' => 'the system user',
    'what_database' => 'the database',
    'what_runtime' => 'the PHP version and web server',
    'what_php' => 'the PHP versions',
    'what_web_server' => 'the web server',
    'what_disk' => 'the free disk space',
    'reason_no_answer' => 'the server didn\'t answer',
    'reason_engine_down' => ':engine is installed but not answering',
    'reason_web_server_unknown' => 'the panel can\'t tell which web server runs here',
    'reason_php_unreadable' => 'the installed PHP versions couldn\'t be read',
    'reason_disk_unmeasured' => ':path couldn\'t be measured',
];
