<?php

// Web Configuration: an application's own vhost, edited by hand, with every version kept.
return [
    'errors' => [
        'test_failed' => 'Der Konfigurationstest des Webservers hat diese Änderung abgelehnt, daher wurde nichts gespeichert. Seine Meldung steht unten.',
        'revision_files_gone' => 'Die Dateien dieser Version gehören nicht mehr zur Website (zum Beispiel weil sich das Zertifikat geändert hat), daher kann sie nicht wiederhergestellt werden.',
        'unreadable' => 'Der aktuelle vhost der Website konnte nicht gelesen werden, daher wurde nichts geändert.',
        'unknown_file' => 'Hier können nur die eigenen vhost-Dateien dieser Anwendung bearbeitet werden.',
        'empty_file' => ':file darf nicht leer sein.',
        'busy' => 'Eine andere vhost-Änderung läuft gerade. Versuche es gleich noch einmal.',
        'current_revision' => 'Die aktuelle Version kann nicht gelöscht werden.',
        'no_vhost' => 'Diese Anwendung hat auf diesem Server noch keinen vhost.',
    ],
    'refused' => [
        'load_module' => ':file Zeile :line: Webserver-Module zu laden ist hier nicht erlaubt (:text).',
        'include' => ':file Zeile :line: andere Dateien einzubinden ist hier nicht erlaubt (:text).',
        'scripting' => ':file Zeile :line: eingebettete Skripte sind hier nicht erlaubt (:text).',
        'piped_log' => ':file Zeile :line: ein Log, das einen Befehl ausführt, ist nicht erlaubt (:text).',
        'log_path' => ':file Zeile :line: Logs dürfen nur in den Log-Ordner dieser Website geschrieben werden (:text).',
        'outside_home' => ':file Zeile :line: dieser Pfad liegt außerhalb des Home-Ordners der Website (:text).',
        'temp_path' => ':file Zeile :line: die temporären Ordner des Webservers zu ändern ist nicht erlaubt (:text).',
        'socket' => ':file Zeile :line: nur der eigene Socket des Panels für diese Website darf verwendet werden (:text).',
        'php_value' => ':file Zeile :line: PHP-Einstellungen gehören auf die Seite PHP-Einstellungen (:text).',
        'certificate_path' => ':file Zeile :line: Zertifikate müssen aus /etc/letsencrypt oder /etc/ssl kommen (:text).',
        'directive' => ':file Zeile :line: diese Einstellung kann hier nicht geändert werden (:text).',
    ],
    'sources' => [
        'user' => 'Gespeichert',
        'restore' => 'Wiederhergestellt',
        'reset' => 'Auf Standard zurückgesetzt',
        'panel' => 'Vom Panel geändert',
        'outside' => 'Außerhalb des Panels geändert',
        'initial' => 'Erste Version',
    ],
    'files' => [
        'main' => 'Haupt',
        'https' => 'HTTPS',
    ],
];
