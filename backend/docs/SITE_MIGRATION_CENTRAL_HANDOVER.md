# Site migration — handover for Central backend and frontend

OSS side is on `main` (`d8c3e3c4d`, 2026-12-15). Central routes only (`central.only`); nothing changes for panel users until Central builds the wizard.
Full reference with every field and error code: `backend/API_REFERENCE.md` → "Central — Site migration: preflight" and "Central — Site migration: transfer, cutover, cancel".

What moves: files, database + its user (MySQL ↔ MariaDB rewritten), domains, SSL certificate, PHP version + settings, cron jobs and workers. The old site is never changed by the panel (except an optional maintenance switch during cutover); the user decides what to do with it. DNS is changed by the user.
Between web servers: same server type, and Apache ↔ OpenLiteSpeed, need no confirmation, except Apache → OpenLiteSpeed when the site has custom `.htaccess` rules (flag `htaccess_rules_may_not_work` + `htaccess_files`). Nginx ↔ Apache/OpenLiteSpeed always needs `confirm_web_server_change: true` on create. A hand-edited vhost is never copied (warning). MERN and Docker servers can't be migrated to or from yet (`web_server_different`).

## 2. API contract for Central
Full reference with every code: `backend/API_REFERENCE.md` → "Central — Site migration: preflight" and "Central — Site migration: transfer, cutover, cancel". The flow Central runs:

1. **source** `GET /api/central/migrations/source/sites/{app}` → facts (+ `blockers`).
2. **target** `POST /api/central/migrations/preflight` → 200 checks, or 422 `{message, errors, codes, suggestions}`.
3. **target** `POST /api/central/migrations` (preflight body + `source: {host, domain}`) → 202 `{data: {id, status: "creating", public_key, …}}`; poll `GET /api/central/migrations/{id}` until `created`.
4. **source** `POST /api/central/migrations/source/sites/{app}/authorize` `{migration_id, public_key, allow_from: [target ip], expires_in_minutes}` → 201 `{data: {…, connection: {ssh_user, ssh_port, host_keys[], files_path, dump_path, meta_path}}}`.
5. **target** `POST /api/central/migrations/{id}/connect` (connection + `host`) → 200 `connected` / 422 `{message, code}`.
6. **source** `POST …/source/{id}/dump` → 202; poll `GET …/source/{id}` until `dump.status = ready`.
7. **target** `POST …/{id}/sync` → 202; poll until `synced` (or `failed` + `error {code, message, reference}`; retry = 6 + 7).
8. The user tests the copy on its (temporary) domain.
9. **source** `POST …/source/{id}/maintenance {enabled: true}` → **source** dump again (`frozen: true`) → **target** `POST …/{id}/cutover` → poll until `completed`.
10. **source** `DELETE …/source/{id}`: key, dump and maintenance gone. Cancel at any time before `completed`: **target** `POST …/{id}/cancel`, then **source** `DELETE`.


## 5. What Central / frontend must build
- **Central:** the job record and the step machine above (one migration id across both panels), a polling loop with timeouts, retry of `sync` / `cutover` / dump, cancel + revoke on every failure path, and passing the target's public IP as `allow_from`. Show `blockers`, `errors` / `codes` / `suggestions` from the preflight; `error.message` + `reference` and `warnings[]` from status. Confirm before cutover ("short maintenance window", never "zero downtime"). Tell the user to change DNS. Decide whether the source stays in maintenance after cutover. This build turns it back off on revoke, as the brief asked; the research suggested keeping it paused N days. That is a product choice.
- **Frontend (Central wizard):** pick site → pick target → names form with one-click suggestions → preflight result list → progress (step names above) → "test your copy at <domain>" → cutover confirm → done / DNS help. Plus a cancel button at every stage. All messages come translated from the panels.


## What Central and the frontend must show (2026-12-15)

For Krishna and the Central team. Every field the user must see during a site migration, **when** to show it, and an example. All texts come **translated by the panel** (send `Accept-Language` on every call): show `message` / `detail` as they are, and branch only on `code`, `status` and `group`, which never change with the language. Full contract: `backend/API_REFERENCE.md` § "Central site migration".

### 0. The flow, and which screen shows what

| # | Screen / moment | Call (to which panel) | What to show |
|---|---|---|---|
| 1 | User picks the site to move | `GET /central/migrations/source/sites/{app}` (**source**) | `blockers` (stop here when any). Keep the whole answer: it is the preflight body |
| 2 | User picks the target server and the names | `POST /central/migrations/preflight` (**target**) | **`notes`** (first screen), `checks`, and on 422 `errors` / `codes` / `suggestions`. The **web-server confirmation** checkbox when `checks[web_server].status = needs_confirmation` |
| 3 | User clicks Start | `POST /central/migrations` (**target**), then poll `GET /central/migrations/{id}` until `created` | 422 again (same shape as 2) or 409 `busy`; then progress `status` / `step` |
| 4 | Grant + connect (no user input) | `POST …/source/sites/{app}/authorize` (**source**) → `POST /central/migrations/{id}/connect` (**target**) | On failure: `message` + `code` (SSH problems the user must fix on the source) |
| 5 | First copy (site stays online) | `POST …/source/{id}/dump` (**source**, poll `dump.status`) → `POST /central/migrations/{id}/sync` (**target**, poll) | Progress (`step`), then **`warnings[]`** and **`background_jobs`**. Buttons: Test the copy, Copy again, Switch now, Cancel |
| 6 | Switch (cutover) | `POST …/source/{id}/maintenance {"enabled":true}` → dump again → `POST /central/migrations/{id}/cutover` (poll) → `DELETE …/source/{id}` | Progress, then **`warnings[]`** of the final pass and the **final checklist** |
| 7 | Failure at any step | the same `GET /central/migrations/{id}` | `error {code, message, reference}` with **Retry** and **Cancel** |

### 1. Source site facts: `blockers` (screen 1)
`GET /central/migrations/source/sites/{app}` on the **source**. When `blockers` is not empty, show each `message` and don't offer a target.
```json
{"data": {
  "site_type": "wordpress", "web_server": "apache", "stack": "lamp", "php_version": "8.4",
  "name": "shop", "domain": "shop.example.com", "aliases": [], "web_root": "/",
  "system_user": {"username": "shopuser"},
  "database": {"engine": "mariadb", "version": "10.11.14", "name": "shop_db", "user": "shop_user"},
  "size_bytes": {"files": 137470167, "database": 1048576},
  "php_settings": {"memory_limit": "512M"},
  "ssl": {"type": "letsencrypt", "domain": "shop.example.com", "names": ["shop.example.com"], "expires_at": "2027-02-01T10:00:00+00:00", "expired": false, "force_https": true},
  "cron_jobs": [{"name": "wp-cron", "expression": "* * * * *", "command": "…", "user": "shopuser", "runs_as_site_user": true, "active": true, "application_owned": true}],
  "workers": [],
  "ssh_login": {"ok": true, "user": "shopuser"},
  "htaccess": [{"path": "public_html/.htaccess", "rules": ["redirects"], "lines": 1}],
  "web_config": {"custom": false, "files": []},
  "blockers": [{"code": "multiple_databases", "message": "This site uses 2 databases. Sites with more than one database can't be moved yet."}]
}}
```
`blockers[].code`: `site_type_unsupported`, `multiple_databases`, `db_engine_unsupported`, `site_not_active`.

### 2. Preflight (screen 2)
Body = the source facts above, with the names the user chose (`name`, `domain`, `aliases`, `system_user: {mode: new|existing, username}`, `database.name/user`), plus `source: {domain}` (the site's domain on the source). **Pass every facts key on** (`php_settings`, `ssl`, `cron_jobs`, `workers`, `ssh_login`, `stack`, `htaccess`, `web_config`): the checks and notes are built from them.

**2a. `notes`: show them on the wizard's first screen, grouped by `group`** (in both the 200 and the 422):
```json
"notes": [
  {"code": "copy_files", "group": "copied", "message": "The site's files are copied to this server."},
  {"code": "copy_database", "group": "copied", "message": "Its database shop_db (1.0 MB) is copied. It gets a new database user and password here, and the site's settings are updated to use them."},
  {"code": "copy_php_settings", "group": "copied", "message": "The PHP settings changed on the source are copied (memory_limit). A value this server doesn't allow is skipped and named."},
  {"code": "copy_ssl", "group": "copied", "message": "The Let's Encrypt SSL certificate for shop.example.com is copied at the switch, because the site keeps its domain."},
  {"code": "copy_background_jobs", "group": "copied", "message": "Its cron jobs (1) and workers (0) are copied switched off, and turned on only at the switch."},
  {"code": "user_dns", "group": "not_copied", "message": "After the switch, point shop.example.com to this server's IP address at your DNS provider. The panel doesn't change DNS."},
  {"code": "user_letsencrypt", "group": "not_copied", "message": "The copied Let's Encrypt certificate doesn't renew on this server. Issue a new one on the site's SSL screen once DNS points here."},
  {"code": "not_managed", "group": "not_copied", "message": "Anything the panel doesn't manage isn't copied: crontab entries made by hand, …"},
  {"code": "how_it_runs", "group": "how", "message": "First the site is copied while it stays online. Then you test the copy by pointing shop.example.com to this server in your own computer's hosts file. At the switch … It is never zero downtime."},
  {"code": "old_site", "group": "old_site", "message": "The panel doesn't delete, pause or change the old site after the move. Its cron jobs (1) keep running there: stop them if the old site stays online."},
  {"code": "require_web_server", "group": "requirements", "message": "Apache → Nginx needs your confirmation: Nginx doesn't read .htaccess files, … Files with rules of their own: public_html/.htaccess (redirects). …"},
  {"code": "require_ssh", "group": "requirements", "message": "The source site's system user (shopuser) can log in over SSH, which the copy needs."},
  {"code": "require_disk", "group": "requirements", "message": "This server needs about 166.2 MB of free disk space for the copy."}
]
```
Groups in order: `copied`, `not_copied` (what the user does), `how`, `old_site`, `requirements`. A note can be missing when it doesn't apply (`copy_database` without a database, `user_letsencrypt` when not needed).

**2b. `checks` (200): the all-clear list.**
```json
{"data": {"ok": true, "checks": [
  {"check": "lock", "status": "ok", "detail": null},
  {"check": "name", "status": "ok", "detail": null},
  {"check": "domain", "status": "ok", "detail": null},
  {"check": "system_user", "status": "ok", "detail": null},
  {"check": "database", "status": "ok", "detail": null},
  {"check": "runtime", "status": "ok", "detail": null},
  {"check": "web_server", "status": "needs_confirmation", "detail": "Apache → Nginx needs your confirmation: Nginx doesn't read .htaccess files, so the rules in them stop working on this server. Files with rules of their own: public_html/.htaccess (redirects). Recreate what you still need on the site's Web Configuration page after the move.", "htaccess_rules_may_not_work": true, "htaccess_files": ["public_html/.htaccess"]},
  {"check": "disk", "status": "ok", "detail": "45.4 GB free, 157.3 MB needed"},
  {"check": "php_settings", "status": "ok", "detail": "Copied after the site is created: memory_limit 512M. …"},
  {"check": "certificate", "status": "ok", "detail": "The Let's Encrypt certificate for shop.example.com (valid until 2027-02-01) is copied at the final move. …"},
  {"check": "background_jobs", "status": "ok", "detail": "Cron jobs: 1, workers: 0. They are copied switched off and switched on at the final move; …"}
], "notes": ["…"]}}
```
`status`: `ok` (green), `skipped` (grey, `detail` says why or `null`), `needs_confirmation` (amber, see 2d).

**2c. Problems (422): show each under its field, and offer the suggestion.**
```json
{"message": "This site can't be moved to this server yet. Fix the 2 problems below.",
 "errors": {"name": ["There is already a site called “shop” on this server."], "database.user": ["…"]},
 "codes": {"name": "name_taken", "database.user": "db_user_taken"},
 "suggestions": {"name": "shop-2", "database.user": "shop_user_2"},
 "notes": ["…as in 2a…"]}
```
`errors` (translated), `codes` (one per field, for logic), `suggestions` (a free value, already checked: pre-fill it), `notes`. **409** `{"message": "…", "code": "busy"}`: another move of this name/domain is being created; retry later.

**2d. Web-server confirmation.** When `checks[web_server].status` is `needs_confirmation` (Nginx ↔ Apache/OpenLiteSpeed, and **Apache → OpenLiteSpeed when the site has `.htaccess` rules of its own**), show its `detail` (it names the `.htaccess` files whose rules stop working, or the Nginx rules that aren't carried) with a **checkbox** ("I understand"), and send **`"confirm_web_server_change": true`** in the create body. Apache → OpenLiteSpeed **without** custom `.htaccess` rules and OpenLiteSpeed → Apache are `ok` (no checkbox).

**The `.htaccess` flag.** Show a clear warning badge next to the checkbox when **`htaccess_rules_may_not_work`** is `true`, listing **`htaccess_files`** ("these files' rules may not work after the move — check them on the copy"). Both keys are always on the `web_server` entry:
```json
{"check": "web_server", "status": "needs_confirmation",
 "detail": "Apache → OpenLiteSpeed needs your confirmation: OpenLiteSpeed ignores some .htaccess rules (in tests, redirects, including RewriteRule … [R=301], did nothing there), so the site's own rules may not work after the move. Files with rules of their own: public_html/.htaccess (redirects). Recreate what you still need on the site's Web Configuration page after the move.",
 "htaccess_rules_may_not_work": true, "htaccess_files": ["public_html/.htaccess"]}
```
Without such rules: `"htaccess_rules_may_not_work": false, "htaccess_files": []`. Without it, create answers:
```json
{"message": "This site can't be moved to this server yet. Fix the problem below.",
 "errors": {"confirm_web_server_change": ["This move changes the web server from Apache to Nginx. Read what changes in the web server check, then confirm the change to start."]},
 "codes": {"confirm_web_server_change": "web_server_change_needs_confirmation"}, "suggestions": {}, "notes": ["…"]}
```
A MERN or Docker server at either end stays a hard 422 `codes.web_server = web_server_different`.

### 3. Create (screen 3)
`POST /central/migrations` → **202** with the migration and the same `notes`:
```json
{"data": {"id": "defc4f1d-…", "status": "creating", "step": "provisioning", "public_key": "ssh-ed25519 AAAA… panel-migration-…", "warnings": [], "background_jobs": null, "notes": ["…"], "error": null}}
```

### 4. Authorize / connect errors (screen 4)
Both answer `{"message": "…", "code": "…"}` (422/409). Show the `message`; it says what to change on the source. Codes: `source_shell_disabled`, `source_ssh_not_allowed`, `source_rrsync_missing`, `source_owner_missing`, `source_key_refused`, `source_host_key_mismatch`, `source_unreachable`, `source_path_missing`, `access_revoked`, `wrong_state`.
```json
{"message": "The system user “shopuser” on the source server can't log in (its shell is /usr/sbin/nologin), so the copy can't read the site. Give it a login shell such as /bin/bash in System Users, then try again.", "code": "source_shell_disabled"}
```

### 5. Progress during create, sync and cutover (screens 3, 5, 6)
Poll `GET /central/migrations/{id}` every few seconds. Show `status` as the phase and `step` as the current line. The panel sends codes only; label them in Central's own strings:

| `status` | meaning |
|---|---|
| `creating` → `created` | site, user, database being made |
| `connected` | the target can read the source |
| `syncing` → `synced` | a copy pass is running / done (site still live on the source) |
| `cutting_over` → `completed` | the final copy is running / the site now lives on the target |
| `failed` | see `error`; everything is kept for a retry |
| `cancelling` → `cancelled` | removing what the target made |

`step` (while busy): `provisioning`, `creating_database`, `queued`, `reading_source`, `copying_files`, `verifying_files` (cutover), `importing_database`, `updating_config`, `applying_php_settings`, `copying_background_jobs`, `installing_certificate` (cutover), `enabling_background_jobs` (cutover, last).
```json
{"data": {"id": "…", "status": "syncing", "step": "copying_files", "error": null, "warnings": [], "synced_at": null}}
```
Source dump (screens 5–6), from `GET …/source/{id}` on the source: `dump.status` `queued` → `running` → `ready` | `failed`; `dump.frozen` must be `true` before a cutover.

### 6. Warnings after each pass (screens 5 and 6)
`warnings[]` describe the **latest** pass (each sync or cutover starts them again). Show every `message`, after the sync (on the "test the copy" screen) and after the cutover (on the done screen). Grouped by `code`:

| Topic | `code`s |
|---|---|
| Database settings | `credentials_rewritten`, `credentials_not_found` (user must edit config by hand), `credentials_ambiguous` |
| PHP settings | `php_settings_copied`, `php_setting_skipped` (one per refused value, with the target's reason), `php_settings_not_applied` |
| SSL (cutover) | `ssl_copied`, `ssl_letsencrypt_next`, `ssl_domain_changed`, `ssl_expired`, `ssl_unreadable`, `ssl_refused`, `ssl_import_failed`, `ssl_force_https_failed` |
| Cron jobs / workers | `background_copied_off` (sync), `cron_job_skipped`, `cron_job_renamed`, `worker_skipped`, `workers_waiting_for_supervisor`, `workers_not_copied`, `cron_job_not_enabled`, `worker_not_started`, `background_too_many`, `background_jobs_failed`; at cutover **`source_background_running` / `source_crons_running` / `source_workers_running`** (the old site's jobs still run) |
| Web server | `web_server_changed`, `htaccess_not_applied` (names the `.htaccess` files whose rules don't work on Nginx), `htaccess_partly_applied` (Apache → OpenLiteSpeed: files to check), `htaccess_now_applied`, `web_config_not_copied`, `htaccess_wordpress_added`, `htaccess_wordpress_missing` |

```json
"warnings": [
  {"code": "credentials_rewritten", "message": "Database settings updated in: wp-config.php."},
  {"code": "web_server_changed", "message": "The site moved from Apache to Nginx; this server wrote its own Nginx configuration for it."},
  {"code": "htaccess_not_applied", "message": "Nginx doesn't read .htaccess files, so these rules don't work here: public_html/.htaccess (redirects). Recreate what you still need on the site's Web Configuration page."},
  {"code": "php_setting_skipped", "message": "PHP setting memory_limit (16G) wasn't copied: This is more memory than the server has (3.8 GB). Enter a smaller limit."},
  {"code": "ssl_copied", "message": "SSL certificate copied (Let's Encrypt, shop.example.com, valid until 2027-02-01)."},
  {"code": "ssl_letsencrypt_next", "message": "This is the source's Let's Encrypt certificate, valid until 2027-02-01. It doesn't renew on this server: issue a new Let's Encrypt certificate on the site's SSL screen once DNS points here."},
  {"code": "source_crons_running", "message": "The old site's 1 cron jobs are still running on the source server. Stop them there if the old site stays online, or the work is done twice."}
]
```
Also show **`background_jobs`** (null until the first pass):
```json
"background_jobs": {"cron_jobs": {"source": 2, "copied": 2, "enabled": 2}, "workers": {"source": 1, "copied": 1, "enabled": 1}, "running_on_source": {"cron_jobs": 2, "workers": 1}}
```
After sync: "2 cron jobs and 1 worker copied, switched off until the switch". After cutover: `enabled` counts, and `running_on_source` as "still running on the old server: stop them there if it stays online".

### 7. Failure: `error`, with Retry and Cancel (any screen)
```json
{"data": {"id": "…", "status": "failed", "step": null,
  "error": {"code": "source_not_frozen", "message": "For the final move the source site must be in maintenance and its database exported after that. Put the source in maintenance, export the database again, then try again.", "reference": "9f2c…"}}}
```
Show `message`, and `reference` in small print ("give this to support"). Buttons: **Retry** (call the same step again: `sync` or `cutover`; `connect` for SSH codes) and **Cancel** (`POST /central/migrations/{id}/cancel`, then `DELETE …/source/{id}` on the source). After a failed cutover also offer **"Take the old site out of maintenance"** (`POST …/source/{id}/maintenance {"enabled": false}`): the old site is unchanged. Cancel answers **409 `already_completed`** after the move is done (delete the site with the normal Delete Site instead).

### 8. Done: the final checklist (after `completed`)
Build it from the final pass's warnings and the notes. Show it as a checklist, not as prose:

| Item | Show when | From |
|---|---|---|
| **Point the domain to the new server** (DNS) | always | note `user_dns` |
| **Issue a Let's Encrypt certificate** once DNS points here | warning `ssl_letsencrypt_next`, `ssl_domain_changed`, `ssl_expired`, `ssl_unreadable`, or no `ssl_copied` | the warning's text; button → `POST /applications/{id}/certificate {"type":"letsencrypt"}` on the target |
| **Stop the old site's cron jobs / workers** if it stays online | `background_jobs.running_on_source` > 0 (warning `source_*_running`) | the warning's text |
| **Recreate .htaccess rules** on the Web Configuration page | warning `htaccess_not_applied`, `htaccess_partly_applied` or `web_config_not_copied` | the warning's text |
| **Update database settings by hand** | warning `credentials_not_found` / `credentials_ambiguous` | the warning's text |
| **Check skipped settings / jobs** | any `php_setting_skipped`, `cron_job_skipped`, `worker_skipped`, `workers_not_copied`, `worker_not_started` | the warnings |
| **Remove the old site** when no longer needed (the panel never does) | always | note `old_site` |
