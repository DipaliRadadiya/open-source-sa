<?php

/*
 * Human labels for the login shells a system user can be given. The stored
 * value is the binary path `usermod -s` needs; these are what the panel shows
 * instead, because "/usr/sbin/nologin" does not tell a non-sysadmin that they
 * are turning login off.
 */

return [
    'bash' => [
        'title' => 'Acceso completo al shell (bash)',
        'description' => 'Puede iniciar sesión y subir archivos. Lo mejor para la mayoría.',
    ],
    'sh' => [
        'title' => 'Shell básico (sh)',
        'description' => 'Puede iniciar sesión y subir archivos, pero escribir comandos es menos cómodo. Use bash.',
    ],
    'zsh' => [
        'title' => 'Acceso completo al shell (zsh)',
        'description' => 'Funciona como bash. Elíjalo solo si prefiere zsh.',
    ],
    'nologin' => [
        'title' => 'Sin inicio de sesión',
        'description' => 'No puede iniciar sesión ni subir archivos. El sitio web sigue funcionando. La opción más segura.',
    ],
    'false' => [
        'title' => 'Sin inicio de sesión (heredado)',
        'description' => 'Funciona como «Sin inicio de sesión». Se mantiene para servidores antiguos.',
    ],
];
