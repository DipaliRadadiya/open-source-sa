<?php

/*
 * Human labels for the login shells a system user can be given. The stored
 * value is the binary path `usermod -s` needs; these are what the panel shows
 * instead, because "/usr/sbin/nologin" does not tell a non-sysadmin that they
 * are turning login off.
 */

return [
    'bash' => [
        'title' => 'フルシェルアクセス (bash)',
        'description' => 'ログインとファイルのアップロードができます。ほとんどのユーザーに最適です。',
    ],
    'sh' => [
        'title' => '基本シェル (sh)',
        'description' => 'ログインとファイルのアップロードはできますが、コマンド入力は不便です。bash をお使いください。',
    ],
    'zsh' => [
        'title' => 'フルシェルアクセス (zsh)',
        'description' => 'bash と同じように動作します。zsh を好む場合のみ選んでください。',
    ],
    'nologin' => [
        'title' => 'ログイン不可',
        'description' => 'ログインもファイルのアップロードもできません。Web サイトは動き続けます。最も安全な選択です。',
    ],
    'false' => [
        'title' => 'ログイン不可 (旧式)',
        'description' => '「ログイン不可」と同じ動作です。古いサーバー向けに残しています。',
    ],
];
