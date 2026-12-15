<?php

return [

    // Where one deploy got to. Shown as a badge on every row.
    'status' => [
        'queued' => 'Queued',
        'running' => 'Running',
        'succeeded' => 'Succeeded',
        'failed' => 'Failed',
    ],

    // What started it. "Push" rather than "Webhook" because the user
    // thinks in terms of what they did, not how it reached us.
    'trigger' => [
        'manual' => 'Manual',
        'webhook' => 'Push',
        'redeploy' => 'Re-run',
        'initial' => 'First deploy',
    ],

    'script_php_missing' => 'Your deploy script uses :variables, but PHP :versions is not installed on this server. Install it on the PHP screen, or use {php} for the application\'s own version.',

    'laravel_migrate_skipped' => 'Migrations were not run on this first deploy: the .env was just created from .env.example. Set your database on the Environment screen, then deploy again to run them.',

    'verify_counted_up' => 'The site answered HTTP :code. That still counts as working: only a server error (5xx) fails a deploy. Check that this is what you expect at /.',

];
