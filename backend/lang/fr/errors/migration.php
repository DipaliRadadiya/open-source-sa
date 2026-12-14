<?php

return [
    'summary' => '{1} Ce site ne peut pas encore être déplacé sur ce serveur. Corrigez le problème ci-dessous.|[2,*] Ce site ne peut pas encore être déplacé sur ce serveur. Corrigez les :count problèmes ci-dessous.',
    'busy' => 'Une autre migration ou copie est déjà en cours pour « :name ». Attendez qu’elle se termine, puis vérifiez à nouveau.',

    'name_taken' => 'Un site nommé « :name » existe déjà sur ce serveur.',
    'name_taken_on_disk' => 'Le nom « :name » est utilisé par un fichier de ce serveur que le panneau n’a pas créé (:what).',
    'name_invalid' => '« :name » ne peut pas être utilisé comme nom de site.',
    'name_folder_exists' => 'Le dossier :path existe déjà sur ce serveur. Choisissez un autre nom de site.',
    'file_pool' => 'pool PHP :file',
    'file_vhost' => 'configuration du serveur web :file',

    'domain_taken' => ':domain est déjà utilisé par le site « :site » sur ce serveur.',
    'domain_taken_on_disk' => ':domain figure dans une configuration du serveur web de ce serveur que le panneau n’a pas créée (:file).',

    'system_user_taken' => 'Un utilisateur système « :user » existe déjà sur ce serveur. Choisissez un autre nom, ou choisissez délibérément cet utilisateur comme propriétaire du site.',
    'system_user_reserved' => '« :user » est réservé sur ce serveur et ne peut pas être propriétaire d’un site.',
    'system_user_missing' => 'Il n’y a pas d’utilisateur système « :user » sur ce serveur.',

    'db_taken' => 'Une base de données « :db » existe déjà sur ce serveur.',
    'db_taken_on_engine' => 'Une base de données « :db » existe déjà dans :engine sur ce serveur (non créée par le panneau).',
    'db_user_taken' => 'Un utilisateur de base de données « :user » existe déjà sur ce serveur.',
    'db_user_taken_on_engine' => 'Un utilisateur de base de données « :user » existe déjà dans :engine sur ce serveur (non créé par le panneau).',
    'db_engine_missing' => ':engine n’est pas installé sur ce serveur. Installez-le d’abord depuis Configuration.',
    'db_version_older' => 'Ce serveur a :engine :target, plus ancien que la version :source de la source. Le déplacement vers une version plus ancienne n’est pas pris en charge.',

    'php_missing' => 'PHP :version n’est pas installé sur ce serveur. Installez-le d’abord depuis Paramètres PHP.',
    'web_server_different' => 'Ce serveur utilise :target ; la source utilise :source. Le déplacement entre serveurs web différents n’est pas encore pris en charge.',
    'site_type_unsupported' => 'Les sites de type :type ne peuvent pas encore être déplacés.',

    'disk_space' => 'Espace disque libre insuffisant : :needed nécessaires, :free libres.',
    'disk_detail' => ':free libres, :needed nécessaires',

    'check_failed' => 'Impossible de vérifier :what sur ce serveur : :reason.',
    'what_name' => 'le nom du site',
    'what_domain' => 'les domaines',
    'what_system_user' => 'l’utilisateur système',
    'what_database' => 'la base de données',
    'what_runtime' => 'la version de PHP et le serveur web',
    'what_php' => 'les versions de PHP',
    'what_web_server' => 'le serveur web',
    'what_disk' => 'l’espace disque libre',
    'reason_no_answer' => 'le serveur n’a pas répondu',
    'reason_engine_down' => ':engine est installé mais ne répond pas',
    'reason_web_server_unknown' => 'le panneau ne peut pas déterminer quel serveur web tourne ici',
    'reason_php_unreadable' => 'les versions de PHP installées n’ont pas pu être lues',
    'reason_disk_unmeasured' => ':path n’a pas pu être mesuré',
];
