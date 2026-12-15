# ServerAvatar v8 test report – Central + OSS panel

Last checked: **14 December 2026**, against the code and the test site. Only **open** items are listed; fixed ones are removed.

🟠 medium · 🟡 small · ⚪ cosmetic. IDs: **CB** Central backend · **CF** Central frontend · **OB** OSS panel backend (oss-api) · **OF** OSS panel frontend (oss-app). "(was #N)" is the number in the earlier version of this file.

| Group | Who | Open |
|---|---|---|
| Central backend | Jayshree / Vishal | CB-1 |
| Central frontend | Krishna / Mukesh / Bhavik | CF-1 … CF-14 |
| OSS backend | Dipali (oss-api) | OB-1 … OB-5 |
| OSS frontend | Krishna (oss-app) | OF-1 |

## What was tested (all main flows work)

- **11 Dec, Central pages:** before login and inside Central (organizations, server forms, integrations, billing, admin), all 8 languages, desktop and phone. No data leaks, no way around permissions, no crashes or blank pages.
- **12 Dec, a server installed through Central (LEMP):** install, server pages, Open panel, database engine + databases, WordPress/PHP sites with SSL, system users, cron, firewall, services, storage, every server screen.
- **14 Dec, backups and more (LEMP + Docker servers):** backup and restore to Wasabi (full, database-only, undo, download, delete), Git deploy from a public repo, server sharing with limited rights, Docker apps/networks/volumes/databases, Server Sync, notifications/alerts, delete and restore a server.
- **14 Dec, managed server (DigitalOcean):** create, usage/charges, power off/on, resize screen, Open panel, delete at the provider. All worked.

---

# Central

## Central backend · Jayshree / Vishal

- [ ] **CB-1. 🟡 Two-factor switch turns 2FA on instantly. _(was #3)_** Account › Security: one click enables email-code 2FA with no setup step, while the text says "set up an authenticator app and backup codes". Change the behaviour or the text. _Still the same on 14 Dec._

## Central frontend · Krishna / Mukesh / Bhavik

**Account, billing, languages**

- [ ] **CF-1. ⚪ Wallet form errors. _(was #8)_** A wrong promo code's error stays visible next to the next form's error; "Minimum credit reminder" accepts `-5` and `abc` while typing and only complains on Save.
- [ ] **CF-2. ⚪ Translations and phone taps. _(was #12)_** The example email placeholder (`emailPlaceholder`) is still `you@example.com` in Japanese, Russian and Hindi; small text links are 16–19 px tall on a phone (about 24 px is easier to tap).

**Server screens**

- [ ] **CF-3. 🟡 Control Panel screen: React error #418 on every load. _(was #13)_** The "Last answered N seconds ago" text in `components/servers/control-panel/control-panel-view.jsx` (around line 122) uses `useNow()`, so server and browser render different times. The storage accounts page had the same error and was fixed with `suppressHydrationWarning` on the elements holding the text (`da3174de`); the same here, or a shared `now` in `i18n/request.js` for all of them. The same missing `now` also logs a next-intl `ENVIRONMENT_FALLBACK` error in the SSL "Test run" dialog.
- [ ] **CF-4. ⚪ Firewall list order. _(was #14)_** The text says "in the order you added it", but the newest rule is first and the default rules show reversed (HTTPS, HTTP, SSH). Fix the order or the text.
- [ ] **CF-5. ⚪ Database users list is late after a delete. _(was #15)_** After "User deleted", the user and the tab count stay for 3–5 s. Remove the row at once, or refresh when the delete succeeds.
- [ ] **CF-6. ⚪ Database size "0 B". _(was #16)_** A WordPress site's page showed its database as "0 B" while the API said 768 KB (seen once, 4 minutes after install); probably shown before the size arrived.
- [ ] **CF-7. ⚪ Small display gaps. _(was #17)_** Dashboard "Right now" Network/Disk charts show "Waiting for samples…" for the first ~35 s; during the first seconds of a database engine install the page shows "Installing: …" with no step name although the API has it.
- [ ] **CF-8. ⚪ Create database: changing the engine clears Version. _(was #23)_**
  - Steps: Docker server → Databases → Create; the dialog opens with PostgreSQL and version 18 → choose Redis → Create.
  - Actual: Version is empty and Create says "This field is required."
  - Expected: preselect the new engine's default version, as for the first engine.

**Backups and restore**

- [ ] **CF-9. 🟡 Undo dialog on a database-only restore offers scopes it can't do. _(was #18)_**
  - Steps: a site with a backup plan → restore it with "Database only" (a safety copy of the database is taken first) → Backups → Restores → **Undo** on that restore.
  - Actual: the dialog offers "Files and database / Files only / Database only", with Database only preselected. Seen twice.
  - Expected: no scope chooser, as when you restore a normal database-only backup; the safety copy holds only the database.
  - Cause: `components/servers/backups/server-restores.jsx:201` passes `type: "full"` for the safety copy; the API reports it as `database`. Pass the real type.
  - Not tested: what the API does if "Files only" is submitted.
- [ ] **CF-10. ⚪ A site's Backups tab doesn't mark safety copies. _(was #19)_**
  - Steps: restore a site from a backup → open the site → Backups.
  - Actual: the safety copy shows as a normal row, so two identical "Database" rows appear. The server's Backups → History tab labels it "· Safety copy".
  - Expected: the same "Safety copy" label on the site tab.

**Applications, sharing, time**

- [ ] **CF-11. ⚪ Delete application dialog contradicts itself. _(was #20)_**
  - Steps: a site → Actions → Delete.
  - Actual: the text says "Files and databases stay unless ticked below", but all three boxes (files and backups, databases, system user) are ticked when the dialog opens.
  - Expected: boxes unticked by default, or text that matches the default.
- [ ] **CF-12. ⚪ A shared user is told to "update your role". _(was #21)_**
  - Steps: share a server with another account with only "Dashboard: view" → log in as that account → open the server's Applications, Databases or Control Panel by address.
  - Actual: "Ask the organization's owner to update your role." / "Your role can't view this server's Control Panel."; the API's 403 says "You do not have permission to do this in this organization."
  - Expected: a share has no role and the user isn't a member of the organization; say the share doesn't include this page and the owner can change what is shared.
- [ ] **CF-13. ⚪ Two time zones on neighbouring screens. _(was #22)_**
  - Steps: account time zone Asia/Kolkata → server → Backups → Storage (connection test time), then Server Sync, Backups → Restores, and the restore dialog title.
  - Actual: the storage test shows "Tested … 4:52 PM" (IST) for an API time of 11:22 UTC; Server Sync ("Scanned … 10:53 AM"), Restores ("11:29 AM") and the restore dialog ("backup from … 11:17 AM") show UTC with no zone label.
  - Expected: one time zone everywhere (the account's), or a label.
- [ ] **CF-14. 🟡 Docker app texts say "container recreated" when it may not be** _(part of was #24)_. Central's `messages/en.json` has the same strings as OSS (`pulled`, `pullConfirmBody`, `redeployConfirmBody`, `saved`). Change them together with OF-1 once OB-1 decides the behaviour.

**Roles**

- [ ] **CF-15. 🟡 Role editor: "Environment" View must also tick Manage** _(found 15 Dec, decided by Dipali)_.
  - Steps: Organization → Roles & permissions → create a role with Applications: Dashboard View + **Environment View** only → add a member → open an application as that member.
  - Actual: the Environment menu item is missing and `GET …/applications/{id}/environment` answers 403 "You do not have permission to do this in this organization." The editor gives no hint.
  - Why: reading the `.env` shows secrets, so every Environment route needs **Manage** (Central `routes/v1/application-panel.php:246`, same as OSS `routes/api/server/application-environment.php`, all `app_environment,manage`). View alone grants nothing.
  - Fix (Dipali): in the role editor (organization roles and admin roles), ticking **Environment View** also ticks **Manage**, and unticking Manage unticks View, so a saved role never holds View without Manage for Environment. Same rule for Magic Login, which is manage-only too.

---

# OSS panel

## OSS backend · Dipali (oss-api)

- [ ] **OB-1. 🟡 Docker app: "Pull and redeploy" and compose save say "container recreated" when nothing was. _(was #24)_**
  - Steps: a Docker app (1-Click recipe) → Container → **Pull and redeploy** → confirm, with the image tag unchanged. Then Compose File → make a comment-only edit → **Save and apply**.
  - Actual: the dialog says "The container is recreated, so the app is briefly unavailable", and the toast says "The compose file was applied and the container recreated." On the server the container's Created time didn't change (`docker inspect`; `docker events` showed only an image pull), so the app wasn't restarted. A Docker app also has no other Restart action.
  - Cause: `ContainerSupervisor::pull()` (line ~452) runs `docker compose pull` then `up -d --remove-orphans` without `--force-recreate`; Docker leaves an unchanged container running.
  - Fix options: add `--force-recreate` to the redeploy/apply, and/or a real Restart action for Docker apps. If the behaviour stays, the texts must change (see OF-1 and CF-14).
- [ ] **OB-2. ⚪ Backup download from S3-compatible storage is saved under the object key. _(was #25)_**
  - Steps: a backup on Wasabi → Download.
  - Actual: the file is saved as `2026-12-14-1117-<uuid>.tar.gz`; the API already computes the friendly name (`<site>-<date>-full.tar.gz`), but the signed link has no `response-content-disposition` and the response has no Content-Disposition.
  - Cause: `BackupController::signedUrl()` calls `$disk->temporaryUrl($key, $expiresAt)` without `ResponseContentDisposition`.
  - Fix: pass `['ResponseContentDisposition' => 'attachment; filename="…"']` with the friendly name.
- [ ] **OB-3. ⚪ "Last backup" counts a restore's safety copy. _(was #26)_**
  - Steps: restore a site → look at the backup plan card.
  - Actual: "Last backup: 18 seconds ago", the safety copy, while the last real backup was minutes older.
  - Cause: `BackupRunner` sets the target's `last_run_at` for every run, safety copies included.
  - Fix: skip `last_run_at` for safety runs (or report the last non-safety backup).
- [ ] **OB-4. ⚪ Removing a Docker database leaves its image. _(was #27)_**
  - Steps: Docker server → Databases → create Redis → remove it.
  - Actual: `docker images` still lists `redis:8-alpine`; the app delete dialog has "Also remove its Docker images", the database one doesn't, and nothing else removes images.
  - Fix: the same "remove its image" option when removing a Docker database (only if no other container uses it).
- [ ] **OB-5. ⚪ Server Sync preview shows a cron job as a raw slug. _(was #28)_**
  - Steps: a cron job created outside the panel (e.g. running `/bin/true`) → Server Sync → Scan.
  - Actual: the preview row reads `qa-r3-sync:bintrue-qa-r3-sync-job-248384` (slashes stripped, a number added); after adding, Cron Jobs shows it as `qa-r3-sync-job`.
  - Fix: the preview should show the same name the cron job gets when added.

## OSS frontend · Krishna (oss-app)

- [ ] **OF-1. 🟡 Docker app texts say "container recreated" when it may not be** _(part of was #24)_. OSS `messages/en.json` strings `pulled`, `pullConfirmBody`, `redeployConfirmBody`, `saved`. If OB-1 keeps `up -d` without a forced recreate, say "recreated if the image or compose file changed"; if OB-1 adds a forced recreate or a Restart action, keep the text and add the Restart button.

---

## Works well

- All pages load in all 8 languages, on desktop and on a phone, with no overflow.
- Sign-in, sign-up, forgot and reset password validate correctly; forgot password doesn't reveal whether an email exists.
- Fake cloud, Git and storage tokens are refused with clear messages; saved secrets stay hidden.
- An account can't open another organization's pages; protected pages need a login.
- Organizations, invites and roles work; admin lists, search, filters and pagination work.

_Not listed on purpose: admin user search by `#ID` (searches the database ID, as intended), Google/GitHub sign-in app names (set in the provider apps), Billing › Plans "coming soon" (not built yet), short 502s during frontend redeploys on the test server._
