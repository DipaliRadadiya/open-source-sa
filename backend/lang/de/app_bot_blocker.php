<?php

return [

    'policies' => [
        'legacy_v7' => [
            'title' => 'KI-Blockierung wie in v7',
            'description' => 'Behält die umfangreiche Bot-Liste aus v7 und die Ausnahme für YandexBot bei.',
        ],
        'allow_all' => [
            'title' => 'Alle KI-Bots zulassen',
            'description' => 'Kein KI-Crawler wird blockiert.',
        ],
        'block_training' => [
            'title' => 'KI-Trainings-Bots blockieren',
            'description' => 'Blockiert Bots, die Ihre Inhalte zum KI-Training kopieren. KI-Suche funktioniert weiterhin.',
        ],
        'block_agents' => [
            'title' => 'KI-Training und KI-Assistenten blockieren',
            'description' => 'Blockiert auch KI-Assistenten, die Ihre Seiten live lesen. KI-Suche funktioniert weiterhin.',
        ],
        'block_all' => [
            'title' => 'Alle KI-Bots blockieren',
            'description' => 'Blockiert alle KI-Bots, einschließlich KI-Suche.',
        ],
    ],

    'robots_txt' => [
        'note' => 'Google (Gemini) und Apple trainieren ihre KI mit Seiten, die ihre normalen Such-Crawler abrufen – eine Bot-Sperre kann das also nicht verhindern, ohne Sie auch aus der Suche zu entfernen. Um dem KI-Training zu widersprechen, fügen Sie diese Zeilen in die robots.txt Ihrer Website ein:',
    ],
];
