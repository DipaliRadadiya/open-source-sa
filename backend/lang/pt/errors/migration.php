<?php

return [
    'summary' => '{1} Este site ainda não pode ser movido para este servidor. Corrija o problema abaixo.|[2,*] Este site ainda não pode ser movido para este servidor. Corrija os :count problemas abaixo.',
    'busy' => 'Já está em curso outra migração ou cópia para «:name». Aguarde que termine e verifique novamente.',

    'name_taken' => 'Já existe um site chamado «:name» neste servidor.',
    'name_taken_on_disk' => 'O nome «:name» é usado por um ficheiro deste servidor que não foi criado pelo painel (:what).',
    'name_invalid' => '«:name» não pode ser usado como nome de site.',
    'name_folder_exists' => 'A pasta :path já existe neste servidor. Escolha outro nome de site.',
    'file_pool' => 'pool PHP :file',
    'file_vhost' => 'configuração do servidor web :file',

    'domain_taken' => ':domain já é utilizado pelo site «:site» neste servidor.',
    'domain_taken_on_disk' => ':domain consta de uma configuração do servidor web deste servidor que não foi criada pelo painel (:file).',

    'system_user_taken' => 'Já existe um utilizador de sistema «:user» neste servidor. Escolha outro nome ou escolha esse utilizador, de propósito, como dono do site.',
    'system_user_reserved' => '«:user» está reservado neste servidor e não pode ser dono de um site.',
    'system_user_missing' => 'Não existe nenhum utilizador de sistema «:user» neste servidor.',

    'db_taken' => 'Já existe uma base de dados «:db» neste servidor.',
    'db_taken_on_engine' => 'Já existe uma base de dados «:db» no :engine deste servidor (não criada pelo painel).',
    'db_user_taken' => 'Já existe um utilizador de base de dados «:user» neste servidor.',
    'db_user_taken_on_engine' => 'Já existe um utilizador de base de dados «:user» no :engine deste servidor (não criado pelo painel).',
    'db_engine_missing' => 'O :engine não está instalado neste servidor. Instale-o primeiro em Configuração.',
    'db_version_older' => 'Este servidor tem :engine :target, mais antigo do que o :source da origem. Mover para uma versão mais antiga não é suportado.',

    'php_missing' => 'O PHP :version não está instalado neste servidor. Instale-o primeiro nas Definições de PHP.',
    'web_server_different' => 'Este servidor usa :target; a origem usa :source. Mover entre servidores web diferentes ainda não é suportado.',
    'site_type_unsupported' => 'Os sites do tipo :type ainda não podem ser movidos.',

    'disk_space' => 'Não há espaço livre suficiente em disco: são necessários :needed e há :free livres.',
    'disk_detail' => ':free livres, :needed necessários',

    'check_failed' => 'Não foi possível verificar :what neste servidor: :reason.',
    'what_name' => 'o nome do site',
    'what_domain' => 'os domínios',
    'what_system_user' => 'o utilizador de sistema',
    'what_database' => 'a base de dados',
    'what_runtime' => 'a versão do PHP e o servidor web',
    'what_php' => 'as versões do PHP',
    'what_web_server' => 'o servidor web',
    'what_disk' => 'o espaço livre em disco',
    'reason_no_answer' => 'o servidor não respondeu',
    'reason_engine_down' => 'o :engine está instalado mas não responde',
    'reason_web_server_unknown' => 'o painel não consegue saber que servidor web corre aqui',
    'reason_php_unreadable' => 'não foi possível ler as versões do PHP instaladas',
    'reason_disk_unmeasured' => 'não foi possível medir :path',
];
