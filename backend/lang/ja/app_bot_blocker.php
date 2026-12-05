<?php

return [

    'policies' => [
        'legacy_v7' => [
            'title' => 'v7互換のAIブロック',
            'description' => 'v7の広範なボット一覧とYandexBotの例外を維持します。',
        ],
        'allow_all' => [
            'title' => 'すべてのAIボットを許可',
            'description' => 'AIクローラーはブロックされません。',
        ],
        'block_training' => [
            'title' => 'AI学習ボットをブロック',
            'description' => 'AI の学習用にコンテンツをコピーするボットをブロックします。AI 検索は引き続き利用できます。',
        ],
        'block_agents' => [
            'title' => 'AI学習とAIアシスタントをブロック',
            'description' => 'ページをリアルタイムで読む AI アシスタントもブロックします。AI 検索は引き続き利用できます。',
        ],
        'block_all' => [
            'title' => 'すべてのAIボットをブロック',
            'description' => 'AI 検索を含むすべての AI ボットをブロックします。',
        ],
    ],

    'robots_txt' => [
        'note' => 'Google（Gemini）と Apple は通常の検索クローラーが取得したページで AI を学習するため、検索から外れずにボットブロックで止めることはできません。AI 学習を拒否するには、アプリケーションの robots.txt に次の行を追加してください:',
    ],
];
