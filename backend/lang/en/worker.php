<?php

/*
 * Copy for an application's background workers.
 *
 * `presets` are the empty state — the flags people otherwise have to remember.
 * `checks` are the things that will stop a worker behaving as expected, found
 * before the user hits them.
 */

return [
    'kinds' => [
        'queue' => 'Queue worker',
        'horizon' => 'Horizon',
        'custom' => 'Custom',
    ],

    'states' => [
        'running' => 'Running',
        'degraded' => 'Partly running',
        'stopped' => 'Stopped',
        'starting' => 'Starting',
    ],

    'presets' => [
        'queue' => [
            'title' => 'Queue worker',
            'description' => 'Processes queued jobs. The usual choice.',
        ],
        'horizon' => [
            'title' => 'Horizon',
            'description' => 'Supervises its own queue workers, with a dashboard. Use instead of a queue worker, not alongside it.',
        ],
        'custom' => [
            'title' => 'Custom command',
            'description' => 'Any long-running command, kept alive.',
        ],
    ],

    'checks' => [
        'cache_driver_array' => [
            'title' => 'Workers cannot be restarted automatically',
            'detail' => 'This application uses the "array" cache driver, which does not persist between processes. Laravel restarts workers by leaving a flag in the cache, so the command will succeed and nothing will happen — after a deploy your workers keep running the old code. Use redis, database or file instead.',
        ],
    ],

    'errors' => [
        'queue_conflict' => 'This application already has the other kind of queue worker. Horizon supervises its own workers, so running both means every job is handled twice.',
        'extra_config_user' => 'Set the account in “Run as”, not in Extra config.',
        'extra_config_environment' => 'The panel already sets this worker\'s environment. Remove the environment= line from Extra config.',
        'extra_config_indented' => 'Extra config lines cannot start with a space or tab: the worker would read them as part of the line above.',
        'extra_config_encoding' => 'Extra config must be plain UTF-8 text.',
        'command_no_shell' => 'No shell runs this command, so these characters can\'t be used: ; | & ` $ < > ( ) or a line break. Put the command in a script and enter the script\'s path here.',
        'did_not_start' => 'The worker did not stay running, so it was not added. Check the command. Reference: :reference',
        'did_not_start_said' => 'The worker did not stay running, so it was not added. It printed: “:output” (reference :reference)',
        'edit_did_not_start' => 'The worker did not stay running with the new settings, so the change was not saved and it keeps its previous command. Check the command. Reference: :reference',
        'edit_did_not_start_said' => 'The worker did not stay running with the new settings, so the change was not saved and it keeps its previous command. It printed: “:output” (reference :reference)',
        'did_not_start_field' => 'This command exits straight away instead of running.',
        'user_not_allowed' => 'Workers can only run as the application\'s own account (:user). Only the panel administrator can choose another account.',
        'directory_outside_home' => 'The directory must be inside the application\'s home folder (:home).',
        'log_outside_logs' => 'The log file must be in the application\'s logs folder (:path).',
        'extra_config_key' => 'Extra config cannot set “:key”. Only the panel administrator can change it.',
    ],
];
