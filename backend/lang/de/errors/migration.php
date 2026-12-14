<?php

return [
    'summary' => '{1} Diese Website kann noch nicht auf diesen Server umgezogen werden. Beheben Sie das folgende Problem.|[2,*] Diese Website kann noch nicht auf diesen Server umgezogen werden. Beheben Sie die folgenden :count Probleme.',
    'busy' => 'Für „:name“ läuft bereits ein anderer Umzug oder eine Kopie. Warten Sie, bis er abgeschlossen ist, und prüfen Sie dann erneut.',

    'name_taken' => 'Auf diesem Server gibt es bereits eine Website namens „:name“.',
    'name_taken_on_disk' => 'Der Name „:name“ wird auf diesem Server von einer Datei verwendet, die nicht vom Panel stammt (:what).',
    'name_invalid' => '„:name“ kann nicht als Website-Name verwendet werden.',
    'name_folder_exists' => 'Der Ordner :path existiert auf diesem Server bereits. Wählen Sie einen anderen Website-Namen.',
    'file_pool' => 'PHP-Pool :file',
    'file_vhost' => 'Webserver-Konfiguration :file',

    'domain_taken' => ':domain wird auf diesem Server bereits von der Website „:site“ verwendet.',
    'domain_taken_on_disk' => ':domain steht in einer Webserver-Konfiguration auf diesem Server, die nicht vom Panel stammt (:file).',

    'system_user_taken' => 'Auf diesem Server gibt es bereits einen Systembenutzer „:user“. Wählen Sie einen anderen Namen oder wählen Sie diesen Benutzer bewusst als Eigentümer der Website.',
    'system_user_reserved' => '„:user“ ist auf diesem Server reserviert und kann keine Website besitzen.',
    'system_user_missing' => 'Auf diesem Server gibt es keinen Systembenutzer „:user“.',

    'db_taken' => 'Auf diesem Server gibt es bereits eine Datenbank „:db“.',
    'db_taken_on_engine' => 'In :engine auf diesem Server gibt es bereits eine Datenbank „:db“ (nicht vom Panel angelegt).',
    'db_user_taken' => 'Auf diesem Server gibt es bereits einen Datenbankbenutzer „:user“.',
    'db_user_taken_on_engine' => 'In :engine auf diesem Server gibt es bereits einen Datenbankbenutzer „:user“ (nicht vom Panel angelegt).',
    'db_engine_missing' => ':engine ist auf diesem Server nicht installiert. Installieren Sie es zuerst unter „Einrichtung“.',
    'db_version_older' => 'Dieser Server hat :engine :target, älter als :source auf der Quelle. Ein Umzug auf eine ältere Version wird nicht unterstützt.',

    'php_missing' => 'PHP :version ist auf diesem Server nicht installiert. Installieren Sie es zuerst unter „PHP-Einstellungen“.',
    'web_server_different' => 'Auf diesem Server läuft :target, auf der Quelle :source. Ein Umzug zwischen verschiedenen Webservern wird noch nicht unterstützt.',
    'site_type_unsupported' => 'Websites vom Typ :type können noch nicht umgezogen werden.',

    'disk_space' => 'Nicht genug freier Speicherplatz: :needed benötigt, :free frei.',
    'disk_detail' => ':free frei, :needed benötigt',

    'check_failed' => 'Prüfung auf diesem Server nicht möglich (:what): :reason.',
    'what_name' => 'Website-Name',
    'what_domain' => 'Domains',
    'what_system_user' => 'Systembenutzer',
    'what_database' => 'Datenbank',
    'what_runtime' => 'PHP-Version und Webserver',
    'what_php' => 'PHP-Versionen',
    'what_web_server' => 'Webserver',
    'what_disk' => 'freier Speicherplatz',
    'reason_no_answer' => 'der Server hat nicht geantwortet',
    'reason_engine_down' => ':engine ist installiert, antwortet aber nicht',
    'reason_web_server_unknown' => 'das Panel kann nicht erkennen, welcher Webserver hier läuft',
    'reason_php_unreadable' => 'die installierten PHP-Versionen konnten nicht gelesen werden',
    'reason_disk_unmeasured' => ':path konnte nicht gemessen werden',
];
