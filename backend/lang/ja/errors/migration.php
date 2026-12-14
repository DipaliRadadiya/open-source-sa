<?php

return [
    'summary' => '{1} このサイトはまだこのサーバーに移行できません。下の問題を解決してください。|[2,*] このサイトはまだこのサーバーに移行できません。下の :count 件の問題を解決してください。',
    'busy' => '「:name」に対して別の移行またはコピーがすでに実行中です。完了するまで待ってから、もう一度確認してください。',

    'name_taken' => '「:name」という名前のサイトはこのサーバーにすでに存在します。',
    'name_taken_on_disk' => '「:name」という名前は、パネルが作成したものではないこのサーバー上のファイルで使われています（:what）。',
    'name_invalid' => '「:name」はサイト名として使用できません。',
    'name_folder_exists' => 'フォルダー :path はこのサーバーにすでに存在します。別のサイト名を選んでください。',
    'file_pool' => 'PHP プール :file',
    'file_vhost' => 'Web サーバー設定 :file',

    'domain_taken' => ':domain はこのサーバーのサイト「:site」ですでに使用されています。',
    'domain_taken_on_disk' => ':domain は、パネルが作成したものではないこのサーバーの Web サーバー設定に含まれています（:file）。',

    'system_user_taken' => 'システムユーザー「:user」はこのサーバーにすでに存在します。別の名前を選ぶか、そのユーザーを意図的にサイトの所有者として選んでください。',
    'system_user_reserved' => '「:user」はこのサーバーで予約されているため、サイトの所有者にできません。',
    'system_user_missing' => 'このサーバーにはシステムユーザー「:user」が存在しません。',

    'db_taken' => 'データベース「:db」はこのサーバーにすでに存在します。',
    'db_taken_on_engine' => 'データベース「:db」はこのサーバーの :engine にすでに存在します（パネルが作成したものではありません）。',
    'db_user_taken' => 'データベースユーザー「:user」はこのサーバーにすでに存在します。',
    'db_user_taken_on_engine' => 'データベースユーザー「:user」はこのサーバーの :engine にすでに存在します（パネルが作成したものではありません）。',
    'db_engine_missing' => ':engine はこのサーバーにインストールされていません。先にセットアップからインストールしてください。',
    'db_version_older' => 'このサーバーの :engine は :target で、移行元の :source より古いバージョンです。古いバージョンへの移行はサポートされていません。',

    'php_missing' => 'PHP :version はこのサーバーにインストールされていません。先に PHP 設定からインストールしてください。',
    'web_server_different' => 'このサーバーは :target、移行元は :source を使用しています。異なる Web サーバー間の移行はまだサポートされていません。',
    'site_type_unsupported' => ':type のサイトはまだ移行できません。',

    'disk_space' => '空きディスク容量が足りません：:needed 必要ですが、空きは :free です。',
    'disk_detail' => '空き :free、必要 :needed',

    'check_failed' => 'このサーバーで:whatを確認できませんでした：:reason。',
    'what_name' => 'サイト名',
    'what_domain' => 'ドメイン',
    'what_system_user' => 'システムユーザー',
    'what_database' => 'データベース',
    'what_runtime' => 'PHP バージョンと Web サーバー',
    'what_php' => 'PHP バージョン',
    'what_web_server' => 'Web サーバー',
    'what_disk' => '空きディスク容量',
    'reason_no_answer' => 'サーバーが応答しませんでした',
    'reason_engine_down' => ':engine はインストールされていますが応答していません',
    'reason_web_server_unknown' => 'このサーバーで動作している Web サーバーをパネルが判別できません',
    'reason_php_unreadable' => 'インストール済みの PHP バージョンを読み取れませんでした',
    'reason_disk_unmeasured' => ':path を測定できませんでした',
];
