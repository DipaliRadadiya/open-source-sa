<?php

/*
 * Copy for the AI Bot Blocker screen. Plain-language labels on purpose —
 * "training vs retrieval crawler" stays in the API/docs, never the button
 * the site owner actually reads.
 */
return [

    'policies' => [
        'legacy_v7' => [
            'title' => 'Legacy v7 AI blocking',
            'description' => 'Preserves the broad v7 bot list and its YandexBot exemption.',
        ],
        'allow_all' => [
            'title' => 'Allow all AI bots',
            'description' => 'No AI crawler is blocked.',
        ],
        'block_training' => [
            'title' => 'Block AI training bots',
            'description' => 'Blocks bots that copy your content to train AI. AI search still works.',
        ],
        'block_agents' => [
            'title' => 'Block AI training and AI assistants',
            'description' => 'Also blocks AI assistants that read your pages live. AI search still works.',
        ],
        'block_all' => [
            'title' => 'Block all AI bots',
            'description' => 'Blocks every AI bot, including AI search.',
        ],
    ],

    'robots_txt' => [
        'note' => 'Google (Gemini) and Apple train their AI on pages their normal search crawlers fetch, so no bot block can stop them without also removing you from search. To opt out of their AI training, add these lines to your application\'s robots.txt:',
    ],
];
