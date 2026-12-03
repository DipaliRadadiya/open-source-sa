<?php

// Web Configuration: an application's own vhost, edited by hand, with every version kept.
return [
    'errors' => [
        'test_failed' => 'Webサーバーの設定テストがこの変更を拒否したため、何も保存されていません。メッセージは下にあります。',
        'revision_files_gone' => 'このバージョンのファイルはもうサイトの一部ではないため(証明書が変わった場合など)、復元できません。',
        'unreadable' => 'サイトの現在のvhostを読み取れなかったため、何も変更していません。',
        'unknown_file' => 'ここで編集できるのは、このアプリケーション自身のvhostファイルだけです。',
        'empty_file' => ':file を空にすることはできません。',
        'busy' => '別のvhost変更を実行中です。少し待ってからもう一度お試しください。',
        'current_revision' => '現在のバージョンは削除できません。',
        'no_vhost' => 'このアプリケーションには、このサーバー上のvhostがまだありません。',
    ],
    'refused' => [
        'load_module' => ':file :line行目: ここではWebサーバーのモジュールを読み込めません(:text)。',
        'include' => ':file :line行目: ここでは他のファイルを読み込めません(:text)。',
        'scripting' => ':file :line行目: ここでは埋め込みスクリプトは使えません(:text)。',
        'piped_log' => ':file :line行目: コマンドを実行するログは使えません(:text)。',
        'log_path' => ':file :line行目: ログはこのサイトのログフォルダーにのみ書き込めます(:text)。',
        'outside_home' => ':file :line行目: このパスはサイトのホームフォルダーの外です(:text)。',
        'temp_path' => ':file :line行目: Webサーバーの一時フォルダーは変更できません(:text)。',
        'socket' => ':file :line行目: このサイト用のパネルのソケットのみ使用できます(:text)。',
        'php_value' => ':file :line行目: PHPの設定はPHP設定ページで行ってください(:text)。',
        'certificate_path' => ':file :line行目: 証明書は /etc/letsencrypt または /etc/ssl にある必要があります(:text)。',
        'directive' => ':file :line行目: この設定はここでは変更できません(:text)。',
    ],
    'sources' => [
        'user' => '保存',
        'restore' => '復元',
        'reset' => 'デフォルトに戻す',
        'panel' => 'パネルが変更',
        'outside' => 'パネル外で変更',
        'initial' => '最初のバージョン',
    ],
    'files' => [
        'main' => 'メイン',
        'https' => 'HTTPS',
    ],
];
