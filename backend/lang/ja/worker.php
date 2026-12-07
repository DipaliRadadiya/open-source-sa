<?php

return [
    'kinds' => [
        'queue' => 'キューワーカー',
        'horizon' => 'Horizon',
        'custom' => 'カスタム',
    ],

    'states' => [
        'running' => '実行中',
        'degraded' => '一部のみ実行中',
        'stopped' => '停止中',
        'starting' => '起動中',
    ],

    'presets' => [
        'queue' => [
            'title' => 'キューワーカー',
            'description' => 'キューに入ったジョブを処理します。通常はこちら。',
        ],
        'horizon' => [
            'title' => 'Horizon',
            'description' => '独自のキューワーカーをダッシュボード付きで管理します。キューワーカーと併用せず、置き換えて使います。',
        ],
        'custom' => [
            'title' => 'カスタムコマンド',
            'description' => '任意の長時間実行コマンドを起動し続けます。',
        ],
    ],

    'checks' => [
        'cache_driver_array' => [
            'title' => 'ワーカーを自動的に再起動できません',
            'detail' => 'このアプリケーションはプロセス間で保持されない "array" キャッシュドライバーを使用しています。Laravel はキャッシュに印を残してワーカーを再起動するため、コマンドは成功しても何も起こりません。デプロイ後もワーカーは古いコードのまま動き続けます。redis、database、file のいずれかを使用してください。',
        ],
    ],

    'errors' => [
        'queue_conflict' => 'このアプリケーションにはすでにもう一方の種類のキューワーカーがあります。Horizon は独自のワーカーを管理するため、両方を動かすとすべてのジョブが二重に処理されます。',
        'extra_config_user' => 'アカウントは追加設定ではなく「実行ユーザー」で指定してください。',
        'extra_config_environment' => 'このワーカーの環境はパネルが設定済みです。追加設定から environment= の行を削除してください。',
        'extra_config_indented' => '追加設定の行をスペースやタブで始めることはできません。ワーカーはその行を上の行の続きとして読み込みます。',
        'extra_config_encoding' => '追加設定はプレーンな UTF-8 テキストにしてください。',
        'did_not_start' => 'ワーカーが動作し続けなかったため、追加されませんでした。コマンドを確認してください。参照: :reference',
        'did_not_start_said' => 'ワーカーが動作し続けなかったため、追加されませんでした。出力:「:output」（参照 :reference）',
        'edit_did_not_start' => '新しい設定ではワーカーが動作し続けなかったため、変更は保存されず、以前のコマンドのままです。コマンドを確認してください。参照: :reference',
        'edit_did_not_start_said' => '新しい設定ではワーカーが動作し続けなかったため、変更は保存されず、以前のコマンドのままです。出力:「:output」(参照 :reference)',
        'did_not_start_field' => 'このコマンドは動作し続けずにすぐ終了します。',
        'user_not_allowed' => 'ワーカーはアプリケーション自身のアカウント (:user) でのみ実行できます。別のアカウントを選べるのはパネル管理者だけです。',
        'directory_outside_home' => 'ディレクトリはアプリケーションのホームフォルダー (:home) 内である必要があります。',
        'log_outside_logs' => 'ログファイルはアプリケーションのログフォルダー (:path) 内である必要があります。',
        'extra_config_key' => '追加設定では「:key」を設定できません。変更できるのはパネル管理者だけです。',
    ],
];
