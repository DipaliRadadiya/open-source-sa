# Security

## Reporting a problem

Please don't open a public issue for a security problem. Write to **support@serveravatar.com** with
"Security" in the subject, and include:

- the panel version (Admin → Panel Update) and the stack (nginx, Apache, OpenLiteSpeed, Node or Docker);
- what an attacker could do, and what they need first (for example an account on the panel);
- the steps to reproduce it.

Please give us time to publish a fix before you share the details.

## Which versions get fixes

Only the newest release. Install updates from **Admin → Panel Update**.

## What the panel can do on your server

The panel manages the whole server, so its own system account can run commands as root. An administrator
of the panel therefore has the same power as someone with root access. Some single permissions are just
as strong, such as managing system users, who can be given sudo. Give these only to people you would
trust with the server itself.
