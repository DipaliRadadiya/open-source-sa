<?php

return [

    'policies' => [
        'legacy_v7' => [
            'title' => 'Blocage IA hérité de v7',
            'description' => 'Conserve la liste étendue des robots de v7 et son exception pour YandexBot.',
        ],
        'allow_all' => [
            'title' => 'Autoriser tous les robots IA',
            'description' => 'Aucun robot d\'indexation IA n\'est bloqué.',
        ],
        'block_training' => [
            'title' => 'Bloquer les robots d\'entraînement IA',
            'description' => 'Bloque les bots qui copient votre contenu pour entraîner l’IA. La recherche IA fonctionne toujours.',
        ],
        'block_agents' => [
            'title' => 'Bloquer l\'entraînement IA et les assistants IA',
            'description' => 'Bloque aussi les assistants IA qui lisent vos pages en direct. La recherche IA fonctionne toujours.',
        ],
        'block_all' => [
            'title' => 'Bloquer tous les robots IA',
            'description' => 'Bloque tous les bots IA, y compris la recherche IA.',
        ],
    ],

    'robots_txt' => [
        'note' => 'Google (Gemini) et Apple entraînent leur IA sur les pages récupérées par leurs robots de recherche habituels : aucun blocage de bot ne peut l\'empêcher sans vous retirer aussi des résultats de recherche. Pour refuser leur entraînement IA, ajoutez ces lignes au robots.txt de votre application :',
    ],
];
