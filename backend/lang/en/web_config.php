<?php

// Web Configuration: an application's own vhost, edited by hand, with every version kept.
return [
    'errors' => [
        'test_failed' => 'The web server\'s configuration test refused this change, so nothing was saved. Its message is below.',
        'revision_files_gone' => 'This version\'s files are no longer part of the site (for example, its certificate changed), so it cannot be restored.',
        'unreadable' => 'The site\'s current vhost could not be read, so nothing was changed.',
        'unknown_file' => 'Only this application\'s own vhost files can be edited here.',
        'empty_file' => ':file cannot be empty.',
        'busy' => 'Another vhost change is running. Try again in a moment.',
        'current_revision' => 'The current version cannot be deleted.',
        'no_vhost' => 'This application has no vhost on this server yet.',
    ],
    'refused' => [
        'load_module' => ':file line :line: loading web server modules is not allowed here (:text).',
        'include' => ':file line :line: including other files is not allowed here (:text).',
        'scripting' => ':file line :line: embedded scripting is not allowed here (:text).',
        'piped_log' => ':file line :line: a log that runs a command is not allowed (:text).',
        'log_path' => ':file line :line: logs can only be written to this site\'s log folder (:text).',
        'outside_home' => ':file line :line: this path is outside the site\'s home folder (:text).',
        'temp_path' => ':file line :line: changing the web server\'s temporary folders is not allowed (:text).',
        'socket' => ':file line :line: only the panel\'s own socket for this site can be used (:text).',
        'php_value' => ':file line :line: PHP settings belong on the PHP Settings page (:text).',
        'certificate_path' => ':file line :line: certificates must come from /etc/letsencrypt or /etc/ssl (:text).',
        'directive' => ':file line :line: this setting cannot be changed here (:text).',
    ],
    'sources' => [
        'user' => 'Saved',
        'restore' => 'Restored',
        'reset' => 'Reset to default',
        'panel' => 'Changed by the panel',
        'outside' => 'Changed outside the panel',
        'initial' => 'First version',
    ],
    'files' => [
        'main' => 'Main',
        'https' => 'HTTPS',
    ],
];
