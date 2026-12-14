# Central test report – 11 December 2026

Tested on the Central test site: the pages before login and inside Central (organizations, server forms, integrations, billing, admin), all 8 languages, desktop and phone.

✅ **Nothing serious found:** no data leaks, no way around permissions, no crashes or blank pages, no broken main flow.

Only open items are listed; fixed ones are removed (last checked 14 Dec against Central's code). 🟠 medium · 🟡 small · ⚪ cosmetic

## Backend · Jayshree / Vishal

- [ ] **3. 🟡 Two-factor switch turns 2FA on instantly.** Account › Security: one click enables email-code 2FA with no setup step, while the text says "set up an authenticator app and backup codes". Change the behaviour or the text. _Still the same on 14 Dec._

## Frontend · Krishna / Mukesh / Bhavik

- [ ] **8. ⚪ Wallet form errors.** A wrong promo code's error stays visible next to the next form's error; "Minimum credit reminder" accepts `-5` and `abc` while typing and only complains on Save.
- [ ] **12. ⚪ Translations and phone taps.** The example email placeholder (`emailPlaceholder`) is still `you@example.com` in Japanese, Russian and Hindi; small text links are 16–19 px tall on a phone (about 24 px is easier to tap).

### Found on a connected server (12 Dec)

Tested on a server installed through Central: server pages, Open panel, database, WordPress/PHP sites, server features, storage and every server screen. All worked; these are display items only.

- [ ] **13. 🟡 Control Panel screen: React error #418 on every load.** The "Last answered N seconds ago" text in `components/servers/control-panel/control-panel-view.jsx` (around line 122) uses `useNow()`, so server and browser render different times. The storage accounts page had the same error and was fixed with `suppressHydrationWarning` on the elements holding the text (`da3174de`); the same here, or a shared `now` in `i18n/request.js` for all of them. The same missing `now` also logs a next-intl `ENVIRONMENT_FALLBACK` error in the SSL "Test run" dialog.
- [ ] **14. ⚪ Firewall list order.** The text says "in the order you added it", but the newest rule is first and the default rules show reversed (HTTPS, HTTP, SSH). Fix the order or the text.
- [ ] **15. ⚪ Database users list is late after a delete.** After "User deleted", the user and the tab count stay for 3–5 s. Remove the row at once, or refresh when the delete succeeds.
- [ ] **16. ⚪ Database size "0 B".** A WordPress site's page showed its database as "0 B" while the API said 768 KB (seen once, 4 minutes after install); probably shown before the size arrived.
- [ ] **17. ⚪ Small display gaps.** Dashboard "Right now" Network/Disk charts show "Waiting for samples…" for the first ~35 s; during the first seconds of a database engine install the page shows "Installing: …" with no step name although the API has it.

### Found in backups, sharing, Docker and server tests (14 Dec)

Tested on two servers installed through Central (LEMP and Docker): backups and restore to Wasabi, Git deploy, sharing, Docker apps/networks/volumes/databases, Server Sync, notifications/alerts, deleting and restoring a server. All of it works; these are small items.

- [ ] **18. 🟡 Undo dialog on a database-only restore offers scopes it can't do.**
  - Steps: a site with a backup plan → restore it with "Database only" (a safety copy of the database is taken first) → Backups → Restores → **Undo** on that restore.
  - Actual: the dialog offers "Files and database / Files only / Database only", with Database only preselected. Seen twice.
  - Expected: no scope chooser, as when you restore a normal database-only backup; the safety copy holds only the database.
  - Cause: `components/servers/backups/server-restores.jsx:201` passes `type: "full"` for the safety copy; the API reports it as `database`. Pass the real type.
  - Not tested: what the API does if "Files only" is submitted.
- [ ] **19. ⚪ A site's Backups tab doesn't mark safety copies.**
  - Steps: restore a site from a backup → open the site → Backups.
  - Actual: the safety copy shows as a normal row, so two identical "Database" rows appear. The server's Backups → History tab labels it "· Safety copy".
  - Expected: the same "Safety copy" label on the site tab.
- [ ] **20. ⚪ Delete application dialog contradicts itself.**
  - Steps: a site → Actions → Delete.
  - Actual: the text says "Files and databases stay unless ticked below", but all three boxes (files and backups, databases, system user) are ticked when the dialog opens.
  - Expected: boxes unticked by default, or text that matches the default.
- [ ] **21. ⚪ A shared user is told to "update your role".**
  - Steps: share a server with another account with only "Dashboard: view" → log in as that account → open the server's Applications, Databases or Control Panel by address.
  - Actual: "Ask the organization's owner to update your role." / "Your role can't view this server's Control Panel."; the API's 403 says "You do not have permission to do this in this organization."
  - Expected: a share has no role and the user isn't a member of the organization; say the share doesn't include this page and the owner can change what is shared.
- [ ] **22. ⚪ Two time zones on neighbouring screens.**
  - Steps: account time zone Asia/Kolkata → server → Backups → Storage (connection test time), then Server Sync, Backups → Restores, and the restore dialog title.
  - Actual: the storage test shows "Tested … 4:52 PM" (IST) for an API time of 11:22 UTC; Server Sync ("Scanned … 10:53 AM"), Restores ("11:29 AM") and the restore dialog ("backup from … 11:17 AM") show UTC with no zone label.
  - Expected: one time zone everywhere (the account's), or a label.
- [ ] **23. ⚪ Create database: changing the engine clears Version.**
  - Steps: Docker server → Databases → Create; the dialog opens with PostgreSQL and version 18 → choose Redis → Create.
  - Actual: Version is empty and Create says "This field is required."
  - Expected: preselect the new engine's default version, as for the first engine.

## OSS panel · ours (Dipali)

- [ ] **24. 🟡 Docker app: "Pull and redeploy" and compose save say "container recreated" when nothing was.**
  - Steps: a Docker app (1-Click recipe) → Container → **Pull and redeploy** → confirm, with the image tag unchanged. Then Compose File → make a comment-only edit → **Save and apply**.
  - Actual: the dialog says "The container is recreated, so the app is briefly unavailable", and the toast says "The compose file was applied and the container recreated." On the server the container's Created time didn't change (`docker inspect`; `docker events` showed only an image pull), so the app wasn't restarted. A Docker app also has no other Restart action.
  - Cause: `ContainerSupervisor::pull()` (line ~452) runs `docker compose pull` then `up -d --remove-orphans` without `--force-recreate`; Docker leaves an unchanged container running.
  - Fix options: add `--force-recreate` (or a real Restart action), or change the texts to "recreated if the image or file changed" (strings `pulled`, `pullConfirmBody`, `redeployConfirmBody`, `saved` exist in both OSS and Central `messages/en.json`).
- [ ] **25. ⚪ Backup download from S3-compatible storage is saved under the object key.**
  - Steps: a backup on Wasabi → Download.
  - Actual: the file is saved as `2026-12-14-1117-<uuid>.tar.gz`; the API already computes the friendly name (`<site>-<date>-full.tar.gz`), but the signed link has no `response-content-disposition` and the response has no Content-Disposition.
  - Cause: `BackupController::signedUrl()` calls `$disk->temporaryUrl($key, $expiresAt)` without `ResponseContentDisposition`.
  - Fix: pass `['ResponseContentDisposition' => 'attachment; filename="…"']` with the friendly name.
- [ ] **26. ⚪ "Last backup" counts a restore's safety copy.**
  - Steps: restore a site → look at the backup plan card.
  - Actual: "Last backup: 18 seconds ago", the safety copy, while the last real backup was minutes older.
  - Cause: `BackupRunner` sets the target's `last_run_at` for every run, safety copies included.
  - Fix: skip `last_run_at` for safety runs (or report the last non-safety backup).
- [ ] **27. ⚪ Removing a Docker database leaves its image.**
  - Steps: Docker server → Databases → create Redis → remove it.
  - Actual: `docker images` still lists `redis:8-alpine`; the app delete dialog has "Also remove its Docker images", the database one doesn't, and nothing else removes images.
  - Fix: the same "remove its image" option when removing a Docker database (only if no other container uses it).
- [ ] **28. ⚪ Server Sync preview shows a cron job as a raw slug.**
  - Steps: a cron job created outside the panel (e.g. running `/bin/true`) → Server Sync → Scan.
  - Actual: the preview row reads `qa-r3-sync:bintrue-qa-r3-sync-job-248384` (slashes stripped, a number added); after adding, Cron Jobs shows it as `qa-r3-sync-job`.
  - Fix: the preview should show the same name the cron job gets when added.

## Works well

- All pages load in all 8 languages, on desktop and on a phone, with no overflow.
- Sign-in, sign-up, forgot and reset password validate correctly; forgot password doesn't reveal whether an email exists.
- Fake cloud, Git and storage tokens are refused with clear messages; saved secrets stay hidden.
- An account can't open another organization's pages; protected pages need a login.
- Organizations, invites and roles work; admin lists, search, filters and pagination work.

_Not listed on purpose: admin user search by `#ID` (searches the database ID, as intended), Google/GitHub sign-in app names (set in the provider apps), Billing › Plans "coming soon" (not built yet), short 502s during frontend redeploys on the test server._
