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

- [ ] **18. 🟡 Undo dialog on a database-only restore offers "Files and database / Files only".** That safety copy holds only the database. `components/servers/backups/server-restores.jsx:201` passes `type: "full"` for the safety copy; pass its real type, as a normal database-only restore does (no scope chooser).
- [ ] **19. ⚪ A site's Backups tab doesn't mark safety copies.** The server's History tab shows "· Safety copy"; the site tab shows two identical rows.
- [ ] **20. ⚪ Delete application dialog contradicts itself.** It says "Files and databases stay unless ticked below", but all three boxes are ticked when it opens.
- [ ] **21. ⚪ A shared user is told to "update your role".** Opening a page outside the share shows "Ask the organization's owner to update your role" / "Your role can't view…", and the API says "…in this organization"; a share has no role and the user isn't a member. Say the share doesn't include it.
- [ ] **22. ⚪ Two time zones on neighbouring screens.** With the account on Asia/Kolkata, Backups → Storage shows "Tested … 4:52 PM" (IST) while Server Sync, Restores and the restore dialog show UTC times without a label.
- [ ] **23. ⚪ Create database: changing the engine clears Version.** Switching from PostgreSQL to Redis leaves Version empty and Create then says "This field is required."

## OSS panel · ours (Dipali)

- [ ] **24. 🟡 Docker app "Pull and redeploy" / compose save say "container recreated" when nothing was.** `ContainerSupervisor::pull` runs `up -d` without `--force-recreate`, so an unchanged container isn't restarted; a Docker app also has no Restart action.
- [ ] **25. ⚪ Backup download from S3/Wasabi is saved under the object key** (`2026-12-14-1117-<uuid>.tar.gz`), not the site's name: `BackupController::signedUrl` sets no `response-content-disposition`.
- [ ] **26. ⚪ "Last backup" counts a restore's safety copy** (`BackupRunner` sets `last_run_at` for safety runs too).
- [ ] **27. ⚪ Removing a Docker database leaves its image**, and nothing removes images.
- [ ] **28. ⚪ Server Sync preview shows a cron job as a raw slug** (`qa-r3-sync:bintrue-…`) instead of its name.

## Works well

- All pages load in all 8 languages, on desktop and on a phone, with no overflow.
- Sign-in, sign-up, forgot and reset password validate correctly; forgot password doesn't reveal whether an email exists.
- Fake cloud, Git and storage tokens are refused with clear messages; saved secrets stay hidden.
- An account can't open another organization's pages; protected pages need a login.
- Organizations, invites and roles work; admin lists, search, filters and pagination work.

_Not listed on purpose: admin user search by `#ID` (searches the database ID, as intended), Google/GitHub sign-in app names (set in the provider apps), Billing › Plans "coming soon" (not built yet), short 502s during frontend redeploys on the test server._
