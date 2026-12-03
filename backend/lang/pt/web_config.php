<?php

// Web Configuration: an application's own vhost, edited by hand, with every version kept.
return [
    'errors' => [
        'test_failed' => 'O teste de configuração do servidor web recusou esta alteração, então nada foi salvo. A mensagem dele está abaixo.',
        'revision_files_gone' => 'Os arquivos desta versão não fazem mais parte do site (por exemplo, o certificado mudou), então ela não pode ser restaurada.',
        'unreadable' => 'Não foi possível ler o vhost atual do site, então nada foi alterado.',
        'unknown_file' => 'Aqui só podem ser editados os arquivos vhost desta aplicação.',
        'empty_file' => ':file não pode ficar vazio.',
        'busy' => 'Outra alteração de vhost está em andamento. Tente novamente em instantes.',
        'current_revision' => 'A versão atual não pode ser excluída.',
        'no_vhost' => 'Esta aplicação ainda não tem vhost neste servidor.',
    ],
    'refused' => [
        'load_module' => ':file linha :line: carregar módulos do servidor web não é permitido aqui (:text).',
        'include' => ':file linha :line: incluir outros arquivos não é permitido aqui (:text).',
        'scripting' => ':file linha :line: scripts embutidos não são permitidos aqui (:text).',
        'piped_log' => ':file linha :line: um log que executa um comando não é permitido (:text).',
        'log_path' => ':file linha :line: logs só podem ser gravados na pasta de logs deste site (:text).',
        'outside_home' => ':file linha :line: este caminho está fora da pasta do site (:text).',
        'temp_path' => ':file linha :line: não é permitido alterar as pastas temporárias do servidor web (:text).',
        'socket' => ':file linha :line: só o socket do painel para este site pode ser usado (:text).',
        'php_value' => ':file linha :line: as configurações de PHP ficam na página Configurações de PHP (:text).',
        'certificate_path' => ':file linha :line: certificados devem vir de /etc/letsencrypt ou /etc/ssl (:text).',
        'directive' => ':file linha :line: esta configuração não pode ser alterada aqui (:text).',
    ],
    'sources' => [
        'user' => 'Salvo',
        'restore' => 'Restaurado',
        'reset' => 'Redefinido para o padrão',
        'panel' => 'Alterado pelo painel',
        'outside' => 'Alterado fora do painel',
        'initial' => 'Primeira versão',
    ],
    'files' => [
        'main' => 'Principal',
        'https' => 'HTTPS',
    ],
];
