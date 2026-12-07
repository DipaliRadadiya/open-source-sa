<?php

/*
 * Human labels for the login shells a system user can be given. The stored
 * value is the binary path `usermod -s` needs; these are what the panel shows
 * instead, because "/usr/sbin/nologin" does not tell a non-sysadmin that they
 * are turning login off.
 */

return [
    'bash' => [
        'title' => 'Acesso total à shell (bash)',
        'description' => 'Pode iniciar sessão e enviar ficheiros. A melhor opção para a maioria.',
    ],
    'sh' => [
        'title' => 'Shell básica (sh)',
        'description' => 'Pode iniciar sessão e enviar ficheiros, mas escrever comandos é menos cómodo. Use bash.',
    ],
    'zsh' => [
        'title' => 'Acesso total à shell (zsh)',
        'description' => 'Funciona como o bash. Escolha apenas se preferir zsh.',
    ],
    'nologin' => [
        'title' => 'Sem início de sessão',
        'description' => 'Não pode iniciar sessão nem enviar ficheiros. O site continua a funcionar. A opção mais segura.',
    ],
    'false' => [
        'title' => 'Sem início de sessão (legado)',
        'description' => 'Funciona como «Sem início de sessão». Mantido para servidores antigos.',
    ],
];
