<?php

return [

    'policies' => [
        'legacy_v7' => [
            'title' => 'Bloqueio de IA legado v7',
            'description' => 'Preserva a lista ampla de bots da v7 e a exceção para YandexBot.',
        ],
        'allow_all' => [
            'title' => 'Permitir todos os bots de IA',
            'description' => 'Nenhum rastreador de IA é bloqueado.',
        ],
        'block_training' => [
            'title' => 'Bloquear bots de treino de IA',
            'description' => 'Bloqueia bots que copiam o seu conteúdo para treinar IA. A pesquisa com IA continua a funcionar.',
        ],
        'block_agents' => [
            'title' => 'Bloquear treino de IA e assistentes de IA',
            'description' => 'Também bloqueia assistentes de IA que leem as suas páginas em tempo real. A pesquisa com IA continua a funcionar.',
        ],
        'block_all' => [
            'title' => 'Bloquear todos os bots de IA',
            'description' => 'Bloqueia todos os bots de IA, incluindo a pesquisa com IA.',
        ],
    ],

    'robots_txt' => [
        'note' => 'A Google (Gemini) e a Apple treinam a IA com as páginas obtidas pelos seus rastreadores de pesquisa normais, por isso nenhum bloqueio de bots o impede sem também o retirar da pesquisa. Para recusar o treino de IA, adicione estas linhas ao robots.txt do seu site:',
    ],
];
