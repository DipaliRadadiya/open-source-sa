<?php

return [

    'policies' => [
        'legacy_v7' => [
            'title' => 'Bloqueo de IA de v7',
            'description' => 'Conserva la lista amplia de bots de v7 y su excepción para YandexBot.',
        ],
        'allow_all' => [
            'title' => 'Permitir todos los bots de IA',
            'description' => 'No se bloquea ningún rastreador de IA.',
        ],
        'block_training' => [
            'title' => 'Bloquear bots de entrenamiento de IA',
            'description' => 'Bloquea los bots que copian tu contenido para entrenar IA. La búsqueda con IA sigue funcionando.',
        ],
        'block_agents' => [
            'title' => 'Bloquear entrenamiento de IA y asistentes de IA',
            'description' => 'También bloquea los asistentes de IA que leen tus páginas en directo. La búsqueda con IA sigue funcionando.',
        ],
        'block_all' => [
            'title' => 'Bloquear todos los bots de IA',
            'description' => 'Bloquea todos los bots de IA, incluida la búsqueda con IA.',
        ],
    ],

    'robots_txt' => [
        'note' => 'Google (Gemini) y Apple entrenan su IA con las páginas que obtienen sus rastreadores de búsqueda normales, así que ningún bloqueo de bots puede impedirlo sin sacarte también de los resultados de búsqueda. Para excluirte de su entrenamiento de IA, añade estas líneas al robots.txt de tu aplicación:',
    ],
];
