<?php

return [
    'create_failed' => 'Failed to create the system user on the server.',
    'delete_failed' => 'Failed to delete the system user on the server.',
    'has_applications' => 'This system user still owns one or more applications and cannot be deleted.',
    'reserved_username' => 'This username is reserved and cannot be used.',
    'duplicate_public_key' => 'This SSH key has already been added.',
    'invalid_public_key' => 'The provided value is not a valid SSH public key.',
    'dsa_public_key' => 'This is a DSA key. Ubuntu no longer accepts DSA keys for SSH login, so it would never work. Use an Ed25519 key (recommended) or RSA 4096.',
    'weak_rsa_public_key' => 'This RSA key is too short. Use at least :bits bits — RSA 4096 or an Ed25519 key is recommended.',
    'ssh_key_exists' => ':username already has this SSH key, as ":name".',
    'ssh_key_generate_failed' => 'The SSH key could not be added to any of the selected users, so no private key was created. Check each user\'s reference in the server log.',
    'password_failed' => 'Failed to set the system user password.',
    'sudo_failed' => 'Failed to update sudo access for the system user.',
    'shell_failed' => 'Failed to change the system user shell.',
    'ssh_failed' => 'Failed to update SSH access for the system user.',

    // The panel must not record access the server will not grant: sshd
    // authenticates, then a non-login shell exits and the session closes.
    'ssh_needs_login_shell' => 'SSH access needs a shell the user can log in with. This user\'s shell refuses login, so SSH would connect and immediately disconnect. Choose a login shell first.',
    'shell_needs_ssh_off' => 'This user has SSH access, and the chosen shell refuses login — SSH would connect and immediately disconnect. Turn SSH access off first, or pick a login shell.',

    'password_control_characters' => 'The password cannot contain line breaks or other control characters.',
    'shell_not_installed' => 'The :shell shell is not installed on this server. Install it first, or choose another shell.',
    'username_taken_on_server' => 'A user or group with this name already exists on the server. Choose a different username.',
    'has_processes' => ':username is still signed in or running something (for example an open SSH session or a running job). Sign them out or wait for it to finish — or delete again with “End sessions” on, which ends them first.',

    // Container login (RC-28).
    'container_login_failed' => 'Container login could not be turned on for the system user.',
    'container_login_unsupported' => 'This server\'s SSH configuration does not apply container login (its sshd_config does not include sshd_config.d), so it was not turned on.',
    'container_login_no_owner' => 'This app has no system user.',
    'container_login_confirm' => '{1} :username also owns :count other app. Its SSH and SFTP will open this container only. Confirm to continue.|[2,*] :username also owns :count other apps. Its SSH and SFTP will open this container only. Confirm to continue.',
    'container_login_needs_key' => 'Password login is off on this server, so :username needs an SSH key. Add one to turn on container login.',
];
