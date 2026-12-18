<?php

return [
    // What a name attached to an application does. Shown as the badge
    // beside each domain, so it has to read as a noun, not a sentence.
    'domain_type' => [
        'primary' => 'Principal',
        'alias' => 'Alias',
        'redirect' => 'Redirection',
    ],

    'types' => [
        'docker' => ['title' => 'Conteneur Docker', 'tagline' => 'N\'importe quelle image, de n\'importe quel registre, servie via nginx.'],
        'wordpress' => ['title' => 'WordPress', 'tagline' => 'Créateur de blogs et de sites web'],
        'phpmyadmin' => ['title' => 'phpMyAdmin', 'tagline' => 'Gérez vos bases de données dans le navigateur'],
        'adminer' => ['title' => 'Adminer', 'tagline' => 'Gérez vos bases MySQL, MariaDB et PostgreSQL dans le navigateur'],
        'uptimekuma' => ['title' => 'Uptime Kuma', 'tagline' => 'Surveillance de disponibilité et pages de statut'],
        'n8n' => ['title' => 'n8n', 'tagline' => 'Automatisation de flux de travail (licence fair-code)'],
        'nodered' => ['title' => 'Node-RED', 'tagline' => 'Reliez appareils, API et services'],
        'nodebb' => ['title' => 'NodeBB', 'tagline' => 'Logiciel de forum — nécessite MongoDB ou PostgreSQL'],
        'nextcloud' => ['title' => 'Nextcloud', 'tagline' => 'Synchronisation et partage de fichiers privés'],
        'joomla' => ['title' => 'Joomla', 'tagline' => 'Système de gestion de contenu flexible'],
        'moodle' => ['title' => 'Moodle', 'tagline' => 'Cours et apprentissage en ligne'],
        'mautic' => ['title' => 'Mautic', 'tagline' => 'Automatisation marketing et campagnes'],
        'craftcms' => ['title' => 'Craft CMS', 'tagline' => 'Gestion de contenu pour développeurs'],
        'akaunting' => ['title' => 'Akaunting', 'tagline' => 'Comptabilité et facturation'],
        'statamic' => ['title' => 'Statamic', 'tagline' => 'CMS en fichiers plats — sans base de données'],
        'prestashop' => ['title' => 'PrestaShop', 'tagline' => 'Boutique en ligne et e-commerce'],
        'git' => ['title' => 'Depuis un dépôt Git', 'tagline' => 'Déployez votre propre code depuis GitHub, GitLab ou Bitbucket'],
        'php' => ['title' => 'Application PHP vide', 'tagline' => 'Une application vide — téléversez vos propres fichiers'],
        'static' => ['title' => 'Application statique', 'tagline' => 'HTML, CSS et JavaScript simples'],
    ],

    'status' => [
        'pending' => 'Pas encore déployé',
        'provisioning' => 'Configuration en cours…',
        'active' => 'En service',
        'failed' => 'Échec de la configuration',
    ],

    'unavailable' => [
        'deprecated' => 'Cette application en un clic a été retirée. Les sites existants continuent de fonctionner, mais il n’est plus possible d’en créer de nouveaux.',
        'stack' => 'Ce serveur n\'exécute que des conteneurs ; il n\'héberge donc pas ce type d\'application.',
        'stack_profile' => 'Ce serveur n\'est pas configuré pour héberger ce type d\'application.',
        'profile' => 'Ce serveur ne sert pas d’applications :profile ; ce type de rendu n\'est donc pas disponible ici. Choisissez-en un que ce serveur prend en charge.',
        'database' => 'Cette application nécessite :engines, absent de ce serveur.',
        'database_version' => ':type nécessite :engine :minimum ou plus récent, et ce serveur a :engine :version. Mettez-le à jour ou utilisez un serveur avec un :engine plus récent.',
        'php' => 'PHP n\'est pas installé sur ce serveur.',
        'php_version_install' => 'Ce serveur n\'a aucune version de PHP sur laquelle :type fonctionne (:range). Installez d\'abord PHP :version depuis l\'écran PHP.',
        'php_version_none' => 'Ce serveur n\'a aucune version de PHP sur laquelle :type fonctionne (:range), et aucune de ces versions ne peut être installée depuis le dépôt de paquets du serveur.',
        'node' => 'Node.js n\'est pas installé sur ce serveur.',
        'web_server' => 'Cette application n\'est pas encore disponible sur les serveurs :web_server.',
    ],

    'git_source' => [
        'account' => 'Depuis un compte connecté',
        'public_url' => 'Coller l\'URL d\'un dépôt public',
    ],

    'fields' => [
        'memory_limit' => 'Limite de mémoire',
        'cpu_limit' => 'Limite de CPU',
        'compose' => 'Fichier compose',
        'image' => 'Image',
        'registry_id' => 'Registre',
        'container_port' => 'Port du conteneur',
        'docker_network' => 'Réseau',
        'docker_mode' => 'Mode d\'exécution',
        'docker_network_new' => 'Nouveau réseau',
        'volume_new' => 'Nouveau volume',
        'volume_path' => 'Chemin du volume',
        'database_engine' => 'Moteur de base de données',
        'company_name' => 'Nom de la société',
        'company_email' => 'E-mail de la société',
        'locale' => 'Paramètres régionaux',
        'site_name' => 'Nom de l’application',
        'language' => 'Langue',
        'admin_name' => 'Nom de l’administrateur',
        'admin_first_name' => 'Prénom de l’administrateur',
        'admin_last_name' => 'Nom de l’administrateur',
        'short_name' => 'Nom court',
        'shop_name' => 'Nom de la boutique',
        'country' => 'Pays',
        'timezone' => 'Fuseau horaire',
        'rendering_type' => 'Type de rendu',
        'name' => 'Nom',
        'domain' => 'Domaine',
        'system_user_id' => 'Utilisateur système',
        'php_version' => 'Version de PHP',
        'node_version' => 'Version de Node.js',
        'app_port' => 'Port de l\'application',
        'web_root' => 'Racine web',
        'build_command' => 'Commande de build',
        'deploy_script' => 'Script de déploiement',
        'start_command' => 'Commande de démarrage',
        'package_manager' => 'Gestionnaire de paquets',
        'git_source' => 'Source',
        'git_account_id' => 'Compte Git',
        'repository' => 'Dépôt',
        'repository_url' => 'URL du dépôt',
        'branch' => 'Branche',
        'site_title' => 'Titre de l’application',
        'admin_user' => 'Identifiant administrateur',
        'admin_username' => 'Nom d\'utilisateur admin',
        'admin_email' => 'E-mail administrateur',
        'admin_password' => 'Mot de passe administrateur',
        'site_language' => 'Langue de l’application',
        'table_prefix' => 'Préfixe des tables',
        'mailer_name' => 'Nom de l\'expéditeur',
        'mailer_email' => 'Adresse de l\'expéditeur',
        'mailer_host' => 'Hôte SMTP',
        'mailer_port' => 'Port SMTP',
        'mailer_username' => 'Nom d\'utilisateur SMTP',
        'mailer_password' => 'Mot de passe SMTP',
    ],

    /*
    | Example values, shown as ghost text in an empty field.
    |
    | A placeholder is NOT a default: it is never submitted. Anything with a
    | correct value the panel can pick lives in the field's `default` instead,
    | which the form pre-fills and the request carries — a table prefix is a
    | default, an email address is a placeholder. Getting that backwards ships
    | a form that looks filled in and posts null.
    |
    | Keyed by field name, not by site type, so one entry serves every type
    | declaring that field — the same arrangement as `fields` and `help`.
    | Localized because these are read by a person: an example is only an
    | example if it is in a language they read.
    */
    'placeholders' => [
        'cpu_limit' => 'Aucune limite',
        'mailer_host' => 'smtp.exemple.fr',
        'mailer_port' => '587',
        'site_title' => 'Mon application',
        'site_name' => 'Mon application',
        'shop_name' => 'Ma boutique',
        'company_name' => 'Mon entreprise',
        'short_name' => 'monsite',
        'mailer_name' => 'Mon application',
        'admin_email' => 'vous@exemple.fr',
        'company_email' => 'vous@exemple.fr',
        'mailer_email' => 'no-reply@exemple.fr',
        'mailer_username' => 'no-reply@exemple.fr',
        'timezone' => 'Europe/Paris',
        'repository_url' => 'https://github.com/vous/repo.git',
        'build_command' => 'npm ci && npm run build',
        'start_command' => 'node server.js',
    ],

    'options' => [
        'docker_mode' => [
            'simple' => 'Simple — une image et un port',
            'compose' => 'Fichier compose — à vous de l\'écrire',
        ],
    ],

    'help' => [
        'memory_limit_app' => 'Facultatif. La mémoire maximale que le conteneur de cette application peut utiliser, par exemple 512m ou 2g. Un nombre seul signifie des octets pour Docker, pas des mégaoctets. Laissé vide, il reçoit :default. Toute base de données fournie avec l\'application a son propre plafond.',
        'memory_limit_app_floor' => 'Facultatif. La mémoire maximale que le conteneur de cette application peut utiliser. Laissé vide, il reçoit :default, la valeur mesurée dont cette application a besoin : en dessous, elle risque de ne pas démarrer, et l\'échec sera une 502 sans rien qui mentionne la mémoire. Toute base de données fournie avec l\'application a son propre plafond.',
        'cpu_limit_app' => 'Facultatif. Combien de cœurs CPU le conteneur de cette application peut utiliser — 1 pour un cœur entier, 0.5 pour la moitié. Ce serveur en a :cores, et Docker ne démarrera pas un conteneur qui en demande plus. Laissé vide, il n\'y a aucune limite de CPU. Dépasser cette limite ne tue rien : le conteneur attend, donc le symptôme est la lenteur et non une erreur. Toute base de données fournie avec l\'application n\'est pas limitée.',
        'memory_limit' => 'Facultatif. La mémoire maximale que ce conteneur peut utiliser, par exemple 512m ou 2g. Un nombre seul signifie des octets pour Docker, pas des mégaoctets. Laissé vide, il reçoit la valeur par défaut du serveur : :default. C\'est un plafond, pas une réservation — rien n\'est mis de côté — et le dépasser fait tuer puis redémarrer le conteneur.',
        'cpu_limit' => 'Facultatif. Combien de cœurs CPU ce conteneur peut utiliser — 1 pour un cœur entier, 0.5 pour la moitié. Ce serveur en a :cores, et Docker ne démarrera pas un conteneur qui en demande plus. Laissé vide, il n\'y a aucune limite de CPU. Dépasser celle-ci ne tue rien : le conteneur attend, donc le symptôme est la lenteur et non une erreur.',
        'compose' => 'Facultatif. Collez votre propre fichier compose et tout ce que Compose gère est géré : plusieurs services, volumes nommés, healthchecks. Laissez-le vide et le panel en écrira un à partir des champs ci-dessus. Les ports doivent être publiés sur 127.0.0.1 et les montages rester dans le répertoire de cette application ; tout le reste est refusé avec la raison.',
        'image' => 'L\'image à exécuter, avec une étiquette explicite : `nginx:1.27-alpine`. Un nom sans étiquette utilise `latest`, ce qui rend un déploiement non reproductible et un retour arrière vide de sens.',
        'registry_id' => 'Laissez vide pour une image publique — c’est le cas normal. Pour exécuter une image privée, ajoutez un identifiant dans Intégrations → Registres Docker, puis choisissez-le ici. Cela s’applique aussi à un fichier compose collé, car n’importe quelle image qu’il nomme peut être privée.',
        'container_port' => 'Le port sur lequel votre application écoute à l\'intérieur du conteneur. Le panel attribue le port sur le serveur lui-même et y dirige nginx.',
        'docker_network' => 'Rejoignez un réseau Docker pour que ce conteneur et les autres du même réseau puissent s\'atteindre par leur nom. Laissez vide pour le bridge par défaut de Docker, où ce n\'est pas possible. Les réseaux se créent sur la page Docker.',
        'docker_mode' => 'Simple demande une image et un port, et le panneau écrit le fichier compose. Fichier compose sert à tout le reste : vous l\'écrivez, et le panneau impose toujours la publication en loopback, une limite de mémoire et des logs bornés.',
        'docker_network_new' => 'Laissez le sélecteur ci-dessus vide et saisissez un nom ici pour créer un réseau et y rattacher cette application. Refusé si un réseau porte déjà ce nom — sélectionnez-le ci-dessus à la place.',
        'volume_new' => 'Crée un volume portant ce nom et le monte dans l’application, afin que ses données survivent à la reconstruction du conteneur. Refusé si un volume porte déjà ce nom.',
        'volume_path' => 'Où le volume apparaît dans le conteneur, par exemple /var/lib/ghost/content. Pas le répertoire propre de l’application — un volume ici masquerait ses fichiers.',
        'table_prefix_random' => 'Laissez vide et un préfixe aléatoire sera généré, ce qui sépare les tables si la base de données est un jour partagée.',
        'timezone' => 'Fuseau horaire de l’application, par ex. America/New_York ou Europe/Paris. Voir Réglages → Général → Fuseau horaire.',
        'table_prefix_optional' => 'Facultatif. Si vous le videz, les tables sont créées sans aucun préfixe.',
        'start_command' => 'Le fichier d\'entrée, par exemple « node server.js ». Pas « npm start » : un gestionnaire de paquets fork le vrai processus, donc les signaux d\'arrêt ne l\'atteignent jamais.',
        'app_port' => 'Laissé vide, le panneau en choisit un libre.',
        'rendering_type' => 'PHP exécute votre code avec le PHP du serveur. Le rendu côté serveur lance votre app comme un processus et lui sert de proxy. Le rendu côté client et le statique sont compilés en fichiers que le serveur web sert directement — plus rapide, et rien à maintenir en marche.',
        'repository_url' => 'Un dépôt public — aucun compte requis. Doit être une adresse https://.',
        'build_command' => 'Exécutée après la récupération du code, ex. composer install --no-dev',
        'deploy_script' => 'S’exécute après la récupération du code, en tant qu’utilisateur de l’application et avec la version de PHP de cette application. Laissez vide pour utiliser la commande de build.',
        'package_manager' => 'Ce qui installe et compile vos dépendances. Remplit la commande de build ci-dessous — modifiable librement ensuite.',
    ],

    'steps' => [
        'create_database' => 'Création de la base de données',
        'download' => 'Téléchargement de l\'application',
        'extract' => 'Décompression des fichiers',
        'configure' => 'Écriture de la configuration',
        'install_cli' => 'Installation de l\'outil d\'installation',
        'install_app' => 'Exécution de l\'installateur',
        'init' => 'Configuration du dépôt',
        'fetch' => 'Récupération du code le plus récent',
        'checkout' => 'Basculement sur la branche',
        'seed_env' => 'Préparation du fichier d’environnement',
        'build' => 'Exécution de la commande de build',
        'write_credential' => 'Préparation de l\'accès git',
        'ensure_account' => 'Création du compte système',
        'create_directory' => 'Création du répertoire',
        'set_ownership' => 'Attribution des droits',
        'placeholder' => 'Ajout d\'une page provisoire',
        'write_config' => 'Écriture de la configuration de l’application',
        'test_config' => 'Test de la configuration',
        'reload' => 'Rechargement du serveur web',
        'write_env' => 'Écriture des variables d\'environnement',
        'start_app' => 'Démarrage de l\'application',
        'write_unit' => 'Préparation du service',
        'restart_app' => 'Redémarrage de l\'application',
        'harden' => 'Application des réglages de sécurité',
        'trust_domain' => 'Autorisation du domaine',
        'set_password' => 'Définition du mot de passe administrateur',
        'script' => 'Exécution du script de déploiement',
        'dependencies' => 'Vérification des dépendances',
        'verify' => 'Vérification que l’application répond',
        'verify_serving' => 'Vérification que l’application répond',
        'create_admin' => 'Création du compte administrateur',
        'schedule_cron' => 'Planification des tâches en arrière-plan',
        'worker' => 'Le processus en arrière-plan s\'est arrêté',
        'queue' => 'Mise en file de l\'installation',
    ],
    /*
    | Why provisioning failed, keyed by the `failed_reason` code on the
    | application. Only set where the exit status genuinely identifies
    | the cause; most failures carry the step and reference instead.
    */
    'site_type_change' => [
        'git_cannot_change' => 'Cette application est déployée depuis un dépôt git, son type ne peut donc pas être modifié. Ses écrans Déploiements, Workers et fichier d\'environnement existent à cause de ce type, et les supprimer n\'arrêterait pas les workers en arrière-plan ni n\'empêcherait le webhook de déploiement d\'accepter des pushes : cela retirerait seulement les écrans qui les gèrent.',
        'git_not_a_target' => 'Une application ne peut pas être transformée en déploiement git. Cela nécessite un dépôt, une branche et un script de déploiement que le panneau gère, ce qui ne peut pas être créé à partir des fichiers déjà présents sur le serveur. Créez plutôt une application git.',
        'unchanged' => 'Cette application est déjà définie sur ce type.',
        'not_suggestable' => 'Cette application ne peut pas être changée vers ce type. Seuls les logiciels que le panneau peut reconnaître sur le disque peuvent être réétiquetés — tout le reste revendiquerait des fonctionnalités que l’application ne pourrait pas utiliser.',
        'only_from_generic' => 'Seule une application PHP personnalisée ou statique peut être réétiquetée vers un autre type. Cette application est déjà définie sur un type précis, et transformer un logiciel en un autre n’est pas quelque chose qu’une étiquette peut faire.',
        'no_evidence' => 'Rien sur cette application ne ressemble à :type. Téléversez d’abord ce logiciel, puis relancez Détecter : le panneau ne change le type d’une application que lorsqu’il voit ce logiciel dans le répertoire de l’application.',
    ],

    'failure_reason' => [
        'setup_not_queued' => 'L\'installation n\'a pas démarré : une exécution précédente de cette application occupait encore sa place dans la file d\'attente. Relancez l\'installation.',

        'git_repository_unreachable' => 'Le panneau n\'a pas pu récupérer le dépôt. Il n\'existe pas, ou il est privé et le compte git de ce site ne peut pas le lire (un site sur une URL publique n\'a pas de compte). Vérifiez l\'adresse du dépôt et le compte, puis déployez à nouveau.',
        'git_folder_not_writable' => 'L\'utilisateur du site n\'a pas pu écrire dans le dossier où le code est déployé, donc git n\'a pas pu démarrer. Relancez l\'installation ; si elle échoue encore, vérifiez que le dossier de l\'application appartient à son utilisateur système.',
        'npm_ci_no_lockfile' => 'Le dépôt n\'a pas de package-lock.json, donc npm ne peut pas l\'installer. Il a été préparé avec un autre gestionnaire de paquets : choisissez celui qui correspond à son fichier de verrouillage (pnpm-lock.yaml : pnpm, yarn.lock : yarn, bun.lock : bun) dans les réglages du déploiement, puis redéployez.',
        'package_manager_unavailable' => 'Le gestionnaire de paquets utilisé par le script de déploiement n\'a pas pu être installé sur ce serveur. Vérifiez l\'accès Internet du serveur, puis redéployez.',

        'git_branch_missing' => 'La branche que ce site déploie n\'existe pas dans le dépôt. Choisissez une branche existante dans les paramètres de déploiement, puis déployez à nouveau.',

        'download_unreachable' => 'Le téléchargement n’a pas eu lieu : le serveur n’a pas pu joindre l’hôte de téléchargement. Vérifiez l’accès à Internet et le DNS du serveur, puis réessayez.',
        'download_timeout' => 'Le téléchargement a dépassé le délai autorisé et a été interrompu. La connexion du serveur vers l’hôte est trop lente ou est coupée. Vérifiez l’accès à Internet du serveur, puis réessayez.',
        'download_http_error' => 'L’hôte a répondu au téléchargement par une erreur au lieu du fichier : il est peut-être en maintenance, ou le fichier a été déplacé. Réessayez dans quelques minutes ; si l’échec persiste, vérifiez depuis le serveur que l’adresse de téléchargement s’ouvre.',
        'download_tls' => 'Une connexion sécurisée avec l’hôte n’a pas pu être établie, donc rien n’a été téléchargé. Vérifiez la date et l’heure du serveur ainsi que l’installation de ses certificats d’autorité (ca-certificates), puis réessayez.',
        'download_interrupted' => 'La connexion a été coupée en cours de téléchargement, le fichier est donc incomplet. Réessayez ; si cela se reproduit, vérifiez la connexion réseau du serveur.',
        'archive_invalid' => 'Le fichier téléchargé n’a pas pu être décompressé : il est incomplet ou n’est pas l’archive attendue (un proxy ou un pare-feu peut le remplacer par une page d’erreur). Réessayez ; si l’échec persiste, vérifiez la configuration du proxy et du pare-feu du serveur.',

        'release_not_found' => 'La liste des versions a été atteinte mais ne contient aucune version installable sur ce serveur. Vérifiez la version de PHP ou réessayez plus tard.',

        'verify_http' => 'Après le déploiement, l’application a répondu par une erreur serveur (HTTP 5xx) au lieu d’une page. Consultez son journal — le journal du déploiement indique le statut exact.',
        'container_port_missing' => 'Ce site n\'a pas de port de conteneur : le panneau ne peut donc pas savoir vers quel port du conteneur rediriger. Indiquez dans Port du conteneur le port sur lequel l\'application écoute, puis enregistrez.',
        'attached_database_engine_mismatch' => 'Cette application a déjà une base de données associée, mais elle fonctionne sur un moteur que cette application ne peut pas utiliser. Détachez-la, ou associez-en une sur un moteur pris en charge, puis réessayez.',
        'serving_error' => 'L\'application a démarré mais répond à chaque requête par une erreur. Ses ressources n\'ont probablement pas été entièrement construites — voir le journal de l\'application.',
        'not_answering' => 'L\'application a démarré mais n\'a jamais répondu à une requête. Consultez le journal de l\'application pour savoir pourquoi elle n\'écoute pas.',
        'owner_not_created' => 'L\'application a démarré, mais son administrateur n\'a pas pu être confirmé. L’application n\'a pas été mise à disposition : tant qu\'aucun administrateur n\'existe, toute personne qui l\'ouvre peut en créer un. Réessayez ; si l\'échec persiste, consultez le journal de l\'application.',
        'claim_refused' => 'L\'application a démarré, mais elle a refusé l\'administrateur que le panneau a tenté de créer : l’application n\'a donc aucun propriétaire. La cause habituelle est l\'adresse e-mail — Chatwoot rejette les domaines jetables ou fictifs, dont test.com. Utilisez une vraie adresse. L\'application ne journalise pas la raison, son journal ne contient donc rien. Supprimez l’application et recréez-la avec une autre adresse.',
        'app_not_ready' => 'L\'application a démarré, mais n\'a pas fini son initialisation en 2 minutes, son administrateur n\'a donc pas pu être créé. Consultez le journal de l\'application, puis réessayez.',
        'out_of_memory' => 'Le serveur a manqué de mémoire pendant cette étape et le système l\'a arrêtée. Libérez de la mémoire, ou ajoutez du swap, puis réessayez.',
        'no_build_tools' => 'Cette étape devait compiler un module natif, et aucun compilateur n’est installé sur ce serveur. Installez les outils de compilation depuis l’écran de configuration, puis réessayez. Choisir une autre version de Node peut aussi aider, car certaines fournissent des binaires précompilés — mais chaque paquet décide lesquelles, ce n’est donc pas une solution fiable à elle seule.',
        'composer_platform' => 'Composer n’a pas pu installer les dépendances de cette application avec la version de PHP configurée pour cette application. La version de PHP de l’application, ou l’une des extensions dont elle a besoin, ne correspond pas à ce qu’exige le projet. Choisissez une version de PHP prise en charge par le projet, ou installez l’extension manquante, puis redéployez.',
        'registry_auth' => 'Docker n’a pas pu récupérer cette image, le registre l’a refusée. Soit le nom ou le tag de l’image est incorrect, soit l’image est privée — Docker signale les deux de la même façon, vérifiez donc d’abord la référence. Si l’image est privée, sachez que le panneau ne peut pas encore se connecter à un registre : il ne peut exécuter que des images accessibles publiquement.',
        'registry_credentials_rejected' => 'Le registre a refusé l’identifiant utilisé par cette application. Le jeton a très probablement expiré ou été révoqué — renouvelez-le sur la page Docker puis redéployez. La référence de l’image est correcte : le registre a répondu, il a simplement refusé ce nom d’utilisateur et ce jeton.',
        'container_restarting' => 'Le conteneur démarre puis s’arrête, encore et encore : l’application ne peut donc pas être servie. Consultez son journal — le plus souvent une commande ou un point d’entrée qui se termine immédiatement, une variable d’environnement manquante, ou un fichier de configuration illisible pour l’image.',
        'script_git_auth' => 'Votre script de déploiement exécute une commande git (généralement git pull) qui doit se connecter au dépôt, et le script n’a pas d’identifiants : elle échoue donc sur un dépôt privé. Elle est inutile : le panneau télécharge déjà le code le plus récent avec le compte connecté avant l’exécution de votre script. Supprimez cette ligne du script de déploiement et redéployez.',
        'script_php_missing' => 'Votre script de déploiement utilise une variable {PHPxx} pour une version de PHP qui n’est pas installée sur ce serveur. Installez cette version depuis l’écran PHP, ou utilisez {php} pour la version propre à l’application, puis redéployez.',
        'composer_dependencies_missing' => 'Ce projet nécessite des dépendances Composer et aucune n’a été installée : l’application n’a pas de vendor/autoload.php et toutes les requêtes échoueront. Ajoutez une étape composer install au script de déploiement, puis redéployez.',
        'process_exited' => 'L\'application a été démarrée, mais son processus s\'est arrêté aussitôt, elle ne tourne donc pas. Son journal en donne la raison : le plus souvent un paquet manquant (le déploiement n\'a pas installé les dépendances) ou une commande de démarrage qui n\'existe pas.',
        'container_exited' => 'Le conteneur s\'est arrêté juste après son démarrage, le site ne peut donc pas répondre. Son propre journal dit pourquoi.',
        'container_port_mismatch' => 'Rien ne répond sur le port du conteneur vers lequel ce site redirige, et l\'image écoute sur un autre. Réglez le port du conteneur sur celui que déclare l\'image et redéployez.',
        'container_not_answering' => 'Le conteneur tourne mais rien n\'a répondu sur son port. Vérifiez son journal, et que le port du conteneur est bien celui sur lequel l\'application écoute.',
        'container_unhealthy' => 'Le conteneur tourne, mais le contrôle de santé de l\'image elle-même indique qu\'il ne fonctionne pas. Son journal et la sortie du contrôle affichée ici expliquent pourquoi.',
        'compose_port_missing' => 'Ce fichier compose ne publie aucun port : le serveur web n\'a nulle part où envoyer les visiteurs. Ajoutez une entrée ports au service qui sert le site, par exemple 127.0.0.1:8080:80, puis redéployez.',
        'compose_port_ambiguous' => 'Ce fichier compose publie plusieurs ports : le panneau ne peut pas savoir lequel sert le site. Indiquez dans Port du conteneur le port interne qui doit recevoir les visiteurs, puis redéployez.',
        'compose_port_taken' => 'Ce fichier compose publie un port hôte qu\'une autre application de ce serveur utilise déjà : il ne peut donc pas démarrer ici. Publiez un autre port hôte dans le fichier compose, puis redéployez.',
        'container_port_in_use' => 'Le conteneur n\'a pas pu démarrer car un service de ce serveur utilise déjà l\'un des ports hôte qu\'il publie. Publiez un autre port hôte dans le fichier compose et redéployez.',
    ],

    // Why a container site's last deploy failed, with its values.
    'container_failure' => [
        'container_restarting' => 'Le conteneur redémarre sans cesse.',
        'container_exited' => 'Le conteneur s\'est arrêté juste après son démarrage.',
        'container_port_mismatch' => 'Rien ne répond sur le port du conteneur :port — l\'image écoute sur :image_ports. Réglez le port du conteneur sur :image_ports et redéployez.',
        'container_not_answering' => 'Rien n\'a répondu sur le port du conteneur :port en :seconds secondes.',
        // A pasted compose file has no single container port to name.
        'container_not_answering_no_port' => 'Rien n\'a répondu sur le port de ce site en :seconds secondes.',
        // The image's own HEALTHCHECK failed.
        'container_unhealthy' => 'Docker signale ce conteneur comme défaillant : le contrôle de santé de l\'image elle-même échoue.',
        'health_check' => 'Le contrôle de santé a répondu : :output',
        'last_line' => 'Dernière ligne du journal : :line',
    ],

    // Creating a site from a Docker image.
    'docker_create' => [
        'port_required' => 'Cette image n\'indique pas sur quel port elle écoute. Saisissez le port du conteneur — le port sur lequel l\'application écoute dans le conteneur.',
        'image_not_found' => 'Cette image est introuvable, son port ne peut donc pas être lu. Vérifiez le nom et le tag, ou saisissez vous-même le port du conteneur.',
        'image_unreadable' => 'Le registre n\'a pas pu être joint pour lire le port de cette image. Saisissez vous-même le port du conteneur.',
        'port_mismatch' => 'L\'image écoute sur :image_ports, pas sur :port. Le site ne répondra que si l\'application écoute vraiment sur :port.',
        'env_key_invalid' => 'Lettres, chiffres et tirets bas uniquement, sans commencer par un chiffre.',
        'env_key_duplicate' => 'La variable :key est définie deux fois.',
        'env_required' => 'Cette image ne démarre pas sans :keys. Renseignez une valeur pour chacune avant de créer le site.',
    ],

    'port_free' => 'Le port :port est libre.',

    'rendering' => [
        'php' => 'Application PHP (Laravel, Symfony, PHP simple)',
        'ssr' => 'Rendu côté serveur (exécute un processus)',
        'csr' => 'Rendu côté client (compilé en fichiers)',
        'static' => 'Application statique (compilée en fichiers)',
    ],

    'package_manager' => [
        'npm' => 'npm',
        'yarn' => 'Yarn',
        'pnpm' => 'pnpm',
        'bun' => 'Bun',
    ],

    'supervisor_installing' => 'Installation de supervisor, sous lequel tournent les workers. Cela prend un instant : recréez le worker une fois terminé.',

    'placeholder_page' => [
        'lede' => 'Cette application est prête et en ligne. Remplacez cette page par la vôtre — d\'ici là, chaque visiteur la voit.',
        'php_running' => 'PHP fonctionne sur cette application',
        'step_files_title' => 'Envoyez vos fichiers',
        'step_files_body' => 'Utilisez le gestionnaire de fichiers du panneau, ou connectez-vous en SFTP avec l\'utilisateur système de l’application.',
        'step_deploy_title' => 'Ou déployez depuis git',
        'step_deploy_body' => 'Reliez l’application à un dépôt et le panneau la récupérera et la construira à chaque push.',
        'foot' => 'Page provisoire créée par le panneau de contrôle.',
    ],

    'supervisor_mode' => [
        'systemd' => 'Unité systemd',
        'pm2' => 'PM2 (adopté)',
    ],

    'disabled_page' => [
        'title' => 'Application indisponible',
        'heading' => 'Cette application est temporairement indisponible',
        'lede' => 'Il a été mis hors ligne par son propriétaire. Merci de réessayer plus tard.',
        'foot' => 'Servi par le panneau de contrôle.',
    ],

    // A deploy that failed after its checkout left the new code live.
    // See Application::codeOnDisk().
    'code_on_disk' => [
        'incomplete' => 'Le dernier déploiement a échoué après la mise en place du nouveau code : l’application exécute donc le commit :commit, qui n\'est pas entièrement déployé. Corrigez le problème et redéployez.',
    ],

    // A delivery for a site whose deploy-on-push is switched off. See
    // ApplicationWebhookController::receive().
    'webhook_delivery' => [
        'disabled' => 'Le déploiement au push est désactivé pour cette application dans le panneau, donc rien n\'a été déployé. Réactivez-le dans le panneau ou supprimez ce webhook.',
    ],

    // Why deploy-on-push still needs the webhook added by hand. See
    // WebhookRegistrar.
    'webhook_registration' => [
        'no_account' => 'Cette application est déployée depuis une URL publique, pas depuis un compte Git connecté : le panneau ne peut donc pas ajouter le webhook pour vous. Ajoutez-le dans les paramètres du dépôt avec l\'URL et le secret ci-dessous.',
        'signing_token' => 'GitLab crée lui-même les jetons de signature : le panneau ne peut donc pas ajouter ce webhook pour vous. Ajoutez-le dans les paramètres Webhooks du dépôt avec l\'URL ci-dessous et votre jeton de signature.',
        'not_public' => 'L\'adresse du panneau n\'est pas accessible depuis Internet, donc GitHub, GitLab ou Bitbucket ne pourraient pas y livrer. Donnez une adresse publique au panneau, ou ajoutez le webhook à la main ensuite.',
        'provider_refused' => 'Le fournisseur Git n\'a pas permis au panneau d\'ajouter le webhook. Le jeton connecté n\'a probablement pas le droit de gérer les webhooks de ce dépôt. Ajoutez-le à la main avec l\'URL et le secret ci-dessous, ou reconnectez le compte avec ce droit.',
        'removal_refused' => 'Le déploiement au push est désactivé, mais le fournisseur Git n\'a pas permis au panneau de supprimer le webhook qu\'il avait ajouté. Le jeton connecté n\'a probablement pas le droit de supprimer des webhooks. Les push continueront d\'être envoyés et refusés jusqu\'à ce que vous supprimiez le webhook dans les paramètres du dépôt.',
    ],

    // What became of the site's system user when asked to remove it.
    'system_user_removal' => [
        'removed' => 'L’utilisateur système :username a aussi été supprimé.',
        'still_used' => 'L’utilisateur système :username a été conservé : il possède encore d’autres applications.',
        'has_processes' => 'L’utilisateur système :username a été conservé : il est encore connecté ou exécute quelque chose. Supprimez-le depuis Utilisateurs système une fois terminé.',
        'failed' => 'L’utilisateur système :username n’a pas pu être supprimé. Supprimez-le depuis Utilisateurs système.',
    ],
];
