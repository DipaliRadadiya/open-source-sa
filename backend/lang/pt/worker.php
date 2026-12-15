<?php

return [
    'kinds' => [
        'queue' => 'Worker de fila',
        'horizon' => 'Horizon',
        'custom' => 'Personalizado',
    ],

    'states' => [
        'running' => 'Em execução',
        'degraded' => 'Parcialmente em execução',
        'stopped' => 'Parado',
        'starting' => 'A iniciar',
    ],

    'presets' => [
        'queue' => [
            'title' => 'Worker de fila',
            'description' => 'Processa os trabalhos em fila. A escolha habitual.',
        ],
        'horizon' => [
            'title' => 'Horizon',
            'description' => 'Supervisiona os seus próprios workers, com painel. Use em vez de um worker de fila, não em conjunto.',
        ],
        'custom' => [
            'title' => 'Comando personalizado',
            'description' => 'Qualquer comando de longa duração, mantido a correr.',
        ],
    ],

    'checks' => [
        'cache_driver_array' => [
            'title' => 'Os workers não podem ser reiniciados automaticamente',
            'detail' => 'Esta aplicação usa o driver de cache "array", que não persiste entre processos. O Laravel reinicia workers deixando uma marca na cache, por isso o comando terá sucesso e nada acontecerá — após um deploy os workers continuam com o código antigo. Use redis, database ou file.',
        ],
    ],

    'errors' => [
        'queue_conflict' => 'Esta aplicação já tem o outro tipo de worker de fila. O Horizon supervisiona os seus próprios workers, por isso correr ambos faz cada trabalho ser processado duas vezes.',
        'extra_config_user' => 'Defina a conta em «Executar como», não na configuração extra.',
        'extra_config_environment' => 'O painel já define o ambiente deste processo. Remova a linha environment= da configuração extra.',
        'extra_config_indented' => 'As linhas da configuração extra não podem começar com um espaço ou uma tabulação: o processo as leria como parte da linha anterior.',
        'extra_config_encoding' => 'A configuração extra deve ser texto UTF-8 simples.',
        'command_no_shell' => 'Este comando é executado sem shell, por isso estes caracteres não podem ser usados: ; | & ` $ < > ( ) nem quebras de linha. Coloque o comando num script e indique aqui o caminho do script.',
        'did_not_start' => 'O processo não continuou em execução, por isso não foi adicionado. Verifique o comando. Referência: :reference',
        'did_not_start_said' => 'O processo não continuou em execução, por isso não foi adicionado. Mostrou: «:output» (referência :reference)',
        'edit_did_not_start' => 'O worker não continuou em execução com as novas configurações, então a alteração não foi salva e ele mantém o comando anterior. Verifique o comando. Referência: :reference',
        'edit_did_not_start_said' => 'O worker não continuou em execução com as novas configurações, então a alteração não foi salva e ele mantém o comando anterior. Ele exibiu: “:output” (referência :reference)',
        'did_not_start_field' => 'Este comando termina imediatamente em vez de continuar a correr.',
        'user_not_allowed' => 'Os workers só podem ser executados com a conta da aplicação (:user). Apenas o administrador do painel pode escolher outra conta.',
        'directory_outside_home' => 'O diretório tem de estar dentro da pasta pessoal da aplicação (:home).',
        'log_outside_logs' => 'O ficheiro de registo tem de estar na pasta de registos da aplicação (:path).',
        'extra_config_key' => 'A configuração extra não pode definir «:key». Apenas o administrador do painel pode alterá-lo.',
    ],
];
