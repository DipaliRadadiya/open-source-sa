<?php

return [

    // Where one deploy got to. Shown as a badge on every row.
    'status' => [
        'queued' => '待機中',
        'running' => '実行中',
        'succeeded' => '成功',
        'failed' => '失敗',
    ],

    // What started it. "Push" rather than "Webhook" because the user
    // thinks in terms of what they did, not how it reached us.
    'trigger' => [
        'manual' => '手動',
        'webhook' => 'プッシュ',
        'redeploy' => '再実行',
        'initial' => '初回デプロイ',
    ],

    'script_php_missing' => 'デプロイスクリプトで :variables を使っていますが、このサーバーには PHP :versions がインストールされていません。PHP 画面でインストールするか、アプリケーション自身のバージョンには {php} を使ってください。',

    'laravel_migrate_skipped' => 'この最初のデプロイではマイグレーションを実行していません。.env は .env.example から作成されたばかりです。環境画面でデータベースを設定し、もう一度デプロイすると実行されます。',

];
