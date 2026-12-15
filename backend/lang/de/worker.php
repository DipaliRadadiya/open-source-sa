<?php

return [
    'kinds' => [
        'queue' => 'Queue-Worker',
        'horizon' => 'Horizon',
        'custom' => 'Benutzerdefiniert',
    ],

    'states' => [
        'running' => 'Läuft',
        'degraded' => 'Teilweise aktiv',
        'stopped' => 'Gestoppt',
        'starting' => 'Wird gestartet',
    ],

    'presets' => [
        'queue' => [
            'title' => 'Queue-Worker',
            'description' => 'Verarbeitet Jobs aus der Warteschlange. Die übliche Wahl.',
        ],
        'horizon' => [
            'title' => 'Horizon',
            'description' => 'Überwacht eigene Queue-Worker, mit Dashboard. Statt eines Queue-Workers verwenden, nicht zusätzlich.',
        ],
        'custom' => [
            'title' => 'Eigener Befehl',
            'description' => 'Ein beliebiger Dauerprozess, am Leben gehalten.',
        ],
    ],

    'checks' => [
        'cache_driver_array' => [
            'title' => 'Worker können nicht automatisch neu gestartet werden',
            'detail' => 'Diese Anwendung nutzt den Cache-Treiber "array", der nicht zwischen Prozessen erhalten bleibt. Laravel startet Worker über eine Markierung im Cache neu — der Befehl meldet Erfolg und es passiert nichts, sodass Ihre Worker nach einem Deploy weiter alten Code ausführen. Verwenden Sie redis, database oder file.',
        ],
    ],

    'errors' => [
        'queue_conflict' => 'Diese Anwendung hat bereits die andere Art von Queue-Worker. Horizon überwacht eigene Worker, sodass bei beidem jeder Job doppelt verarbeitet wird.',
        'extra_config_user' => 'Legen Sie das Konto unter „Ausführen als“ fest, nicht in der Zusatzkonfiguration.',
        'extra_config_environment' => 'Das Panel legt die Umgebung dieses Workers bereits fest. Entfernen Sie die Zeile environment= aus der Zusatzkonfiguration.',
        'extra_config_indented' => 'Zeilen der Zusatzkonfiguration dürfen nicht mit einem Leerzeichen oder Tabulator beginnen: Der Worker würde sie als Teil der Zeile darüber lesen.',
        'extra_config_encoding' => 'Die Zusatzkonfiguration muss reiner UTF-8-Text sein.',
        'command_no_shell' => 'Dieser Befehl wird ohne Shell ausgeführt, daher sind diese Zeichen nicht erlaubt: ; | & ` $ < > ( ) und Zeilenumbrüche. Legen Sie den Befehl in ein Skript und tragen Sie hier den Pfad des Skripts ein.',
        'did_not_start' => 'Der Worker lief nicht weiter und wurde daher nicht hinzugefügt. Prüfen Sie den Befehl. Referenz: :reference',
        'did_not_start_said' => 'Der Worker lief nicht weiter und wurde daher nicht hinzugefügt. Ausgabe: „:output“ (Referenz :reference)',
        'edit_did_not_start' => 'Der Worker lief mit den neuen Einstellungen nicht weiter, daher wurde die Änderung nicht gespeichert und er behält seinen bisherigen Befehl. Prüfen Sie den Befehl. Referenz: :reference',
        'edit_did_not_start_said' => 'Der Worker lief mit den neuen Einstellungen nicht weiter, daher wurde die Änderung nicht gespeichert und er behält seinen bisherigen Befehl. Ausgabe: „:output“ (Referenz :reference)',
        'did_not_start_field' => 'Dieser Befehl beendet sich sofort, statt weiterzulaufen.',
        'user_not_allowed' => 'Worker können nur mit dem Konto der Website (:user) laufen. Nur der Panel-Administrator kann ein anderes Konto wählen.',
        'directory_outside_home' => 'Das Verzeichnis muss im Home-Ordner der Website liegen (:home).',
        'log_outside_logs' => 'Die Logdatei muss im Log-Ordner der Website liegen (:path).',
        'extra_config_key' => 'Die Zusatzkonfiguration darf „:key“ nicht setzen. Nur der Panel-Administrator kann das ändern.',
    ],
];
