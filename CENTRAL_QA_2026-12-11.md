# ServerAvatar v8 test report – Central + OSS panel

Last checked: **15 December 2026**, against the code and the test site. Only **open** items are listed; fixed ones are removed.

🟠 medium · 🟡 small · ⚪ cosmetic. IDs: **CB** Central backend · **CF** Central frontend · **OB** OSS panel backend (oss-api) · **OF** OSS panel frontend (oss-app). "(was #N)" is the number in the earlier version of this file.

| Group | Who | Open |
|---|---|---|
| Central backend | Jayshree / Vishal | CB-1 … CB-8 |
| Central frontend | Krishna / Mukesh / Bhavik | CF-1 … CF-29 |
| OSS backend | Dipali (oss-api) | OB-2 … OB-11 |
| OSS frontend | Krishna (oss-app) | — |

## What was tested (all main flows work)

- **11 Dec, Central pages:** before login and inside Central (organizations, server forms, integrations, billing, admin), all 8 languages, desktop and phone. No data leaks, no way around permissions, no crashes or blank pages.
- **12 Dec, a server installed through Central (LEMP):** install, server pages, Open panel, database engine + databases, WordPress/PHP sites with SSL, system users, cron, firewall, services, storage, every server screen.
- **14 Dec, backups and more (LEMP + Docker servers):** backup and restore to Wasabi (full, database-only, undo, download, delete), Git deploy from a public repo, server sharing with limited rights, Docker apps/networks/volumes/databases, Server Sync, notifications/alerts, delete and restore a server.
- **15 Dec, site screens:** file manager (incl. escape attempts), staging/clone, .env editor, workers, WAF/bot blocker/fail2ban/root lock, web config/web root, site PHP + version switch, SFTP/magic login/WP-CLI/logs, domains + custom certificate.
- **15 Dec, server screens:** Fail2ban, SSH keys, disk cleaner, build tools, Node runtimes, settings, logs, operations, activity (panel update not testable: already newest).
- **15 Dec, roles/account/admin:** custom roles in depth, 2FA app + backup codes, IP whitelist, API tokens, referral/notifications, admin users/servers/plans/promo codes. Permissions held everywhere.
- **14 Dec, managed server (DigitalOcean):** create, usage/charges, power off/on, resize screen, Open panel, delete at the provider. All worked.
- **15 Dec, live integrations:** GitHub and Bitbucket private-repo deploy (history, redeploy, webhook auto-deploy), Cloudflare (zones, settings, DNS records, read-only), cloud servers on DigitalOcean and Linode (create, Open panel, delete at the provider). All worked; nothing left in the accounts.

---

# Central

## Central backend · Jayshree / Vishal

- [ ] **CB-1. 🟡 Two-factor switch turns 2FA on instantly. _(was #3)_** Account › Security: one click enables email-code 2FA with no setup step, while the text says "set up an authenticator app and backup codes". Change the behaviour or the text. _Still the same on 14 Dec._


**Found 15 Dec (site screens, server screens, roles/account/admin)**

- [ ] **CB-2. 🟡 Activity log: "Turned on automatic security updates" for saves that only changed reboot settings.**
  - Steps: Server → Settings → Updates & restart, leave "Install security updates automatically" on, change "Reboot at" → Save.
  - Actual: a new "Turned on automatic security updates on server …" entry every save, though it was on before and after (OSS's own log is right).
  - Cause: `SettingsController::updates` (`:112`) logs from the request's boolean, not from a change. Log only when the value changes.
- [ ] **CB-3. 🟡 Installing a Node version that's already installed is logged as "Started installing".**
  - Steps: `POST …/node/versions {"version":"26.15.0"}` on a server that has it → 202 "Node 26.15.0 is already installed."
  - Actual: activity "Started installing Node.js 26.15.0" although nothing was installed. Cause: `NodeController::install` (`:35`) logs every accepted call; skip it on the "already installed" answer.
- [ ] **CB-4. 🟡 Logging out with the personal API token switches the account's API access off.**
  - Steps: Account → API access on; `POST /api/v1/auth/logout` with that token.
  - Actual: 200 "You have been logged out.", the token is deleted and API access shows Off; a script that "logs out" at the end kills its own integration.
  - Cause: `LogoutController` revokes the current token for any token type. Expected: refuse or ignore logout for the personal API token (confirm the intent).
- [ ] **CB-5. 🟡 "Environment" (and Magic Login) offer View in the permission catalogue but every route needs Manage.** `can_view: true` for `application.environment` while `routes/v1/application-panel.php:246` requires manage for reads too. Set it so View can't be granted alone (frontend side: CF-15).
- [ ] **CB-6. ⚪ "Not allowed to hand out a permission" shows the internal key.** As a member with Members manage only, `POST /organizations/{id}/members {"role_id":<Admin>}` → 403 "You don't have the permission organization at this level yourself…" — `organization` is the key; the editor calls it "Overview". Use the permission's title (`PermissionNotHeldException`; same wording in `server-shares.php`).
- [ ] **CB-7. ⚪ The fifth wrong 2FA login code says "This login attempt has expired."** Codes 1–4 say "The code is incorrect… N attempts remaining"; the real reason for the 5th is too many attempts. Say "Too many wrong codes. Please sign in again." (`VerifyTwoFactorChallenge`).
- [ ] **CB-8. ⚪ Activity log type/action labels.** "Downloaded the auth log" shows Action "Create" under Type "Servers"; "Started installing Node.js …" is also "Create"; "Ran the enable action on service postfix" (OSS says "Enabled the Postfix service on boot").
- [ ] **CB-9. ⚪ Linode servers get the hostname `localhost`; DigitalOcean servers get the server name.**
  - Steps: create a cloud server on Linode (e.g. `qa-linode`) → server dashboard → Server information.
  - Actual: `Hostname localhost` (also `"hostname":"localhost"` from the servers API). A DigitalOcean server shows its name.
  - Cause: Central sets no hostname anywhere (`CreateCloudServer`, `LinodeApi`); DigitalOcean does it by itself from the droplet name, Linode does not.
  - Fix: set the hostname to the server name in the Linode create/user-data step. Seen once.
- [ ] **CB-10. ⚪ A new server whose IP matches another account's old offline server fails at the very last install step with only "This server is already connected to ServerAvatar."**
  - Steps: a fresh box got an IP that another organization's old server record (Ready, offline for hours) still holds. Add server → run the install command → the install finishes on the box, then Central shows "Failed at step 8 of 8: Securing and checking — This server is already connected to ServerAvatar. ServerAvatar removed it. … its IP can be used straight away."
  - Actual: the IP can't be used straight away (the other record is still there); the user can't see or remove that record, and the box is left with the panel installed. A box with another IP worked. With real clouds, recycled IPs hit the same way.
  - Cause: `app/Actions/Server/CompleteServerInstall.php:168–177` (`assertNotConnected`): any other `Ready` server with the same `public_ip` or `api_url` blocks.
  - Fix: say what is in the way ("another server already uses this IP"), and/or don't count a Ready record that has been offline for a long time.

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
- [ ] **CF-14. 🟡 Docker app texts say "container recreated" when it may not be** _(part of was #24)_. Central's `messages/en.json` has the same strings as OSS (`pulled`, `pullConfirmBody`, `redeployConfirmBody`, `saved`). OSS already changed them (`ca9eb0ba2`): "The container was recreated if the image changed." — use the same wording.

**Roles**

- [ ] **CF-15. 🟡 Role editor: "Environment" View must also tick Manage** _(found 15 Dec, decided by Dipali)_.
  - Steps: Organization → Roles & permissions → create a role with Applications: Dashboard View + **Environment View** only → add a member → open an application as that member.
  - Actual: the Environment menu item is missing and `GET …/applications/{id}/environment` answers 403 "You do not have permission to do this in this organization." The editor gives no hint.
  - Why: reading the `.env` shows secrets, so every Environment route needs **Manage** (Central `routes/v1/application-panel.php:246`, same as OSS `routes/api/server/application-environment.php`, all `app_environment,manage`). View alone grants nothing.
  - Fix (Dipali): in the role editor (organization roles and admin roles), ticking **Environment View** also ticks **Manage**, and unticking Manage unticks View, so a saved role never holds View without Manage for Environment. Same rule for Magic Login, which is manage-only too.

**Found 15 Dec — site screens**

- [ ] **CF-16. 🟠 Staging "Push to live" fails by default on every site without a backup plan.**
  - Steps: WordPress site with no backup plan → Staging → Create staging copy → Push to live → any mode → Push to production.
  - Actual: "Back up the live application first" is shown ticked; push fails "The server panel did not accept the request. The server said: Backups are not set up for this application yet." (422 `{"errors":{"backup":[…]}}`). With `backup:false` it works (202).
  - Cause: `…/applications/[application]/staging/page.jsx:66` `canBackUp={Boolean(backupPlan?.ok && backupPlan.data)}` — with no plan the API returns `data: {backup_target: null}`, which is truthy, so the box shows and starts ticked (`staging-move-dialog.jsx:66`). Check `backupPlan.data.backup_target`.
- [ ] **CF-17. 🟡 Lists show the old state for 3–13 s after an action.** Add worker: toast "Worker saved." but "No workers yet" for ~13 s; Start/Stop state late; Fail2ban banned list after Unban; Node versions after install/remove; file manager list 4–5 s after rename/move/delete. The server is done in 1–2 s. Refetch on success or update the row at once.
- [ ] **CF-18. 🟡 Worker command error gives no reason.** A command with `; | & $ < > ( )` or a backtick is refused with "The command field format is invalid." (the panel runs workers without a shell on purpose). Show a hint under the field: "No shell: these characters can't be used — put the command in a script." (OSS side: OB-8.)
- [ ] **CF-19. ⚪ SFTP card offers a password that can't be used on this server.** The Dashboard SFTP card shows Password / Copy / Email me while password SSH login is off; the System Users page already shows "Password sign-in over SSH is off on this server…" (`system-users.jsx:229`). Show the same note.
- [ ] **CF-20. ⚪ The same site type has two names:** "Blank PHP application" (create page, header, Settings) vs "Plain PHP" (Change site type dialog).
- [ ] **CF-21. ⚪ WP-CLI card always offers "Install WP-CLI"** even when installed (the answer is "WP-CLI is already installed."). Show "Installed".
- [ ] **CF-22. ⚪ Clearing a log leaves the tab showing the old size** ("Error log 812 B", "Last written 6:42 AM") while the pane says "The log is empty."

**Found 15 Dec — server screens**

- [ ] **CF-23. 🟡 "Run security updates now" says "Security updates installed" when nothing was installed.** `security-update-progress.jsx:131–137` shows "installed" for `packages_upgraded: null` and "No security updates were waiting" only for 0. Treat `null` as "nothing done / unknown" wording (OSS side: OB-9 returns 0 for that case).
- [ ] **CF-24. ⚪ SSH Keys: "Add a key" is disabled with no reason when the server has no system users** (`server-ssh-keys-sheet.jsx:192`). Say "Create a system user first" with a link.

**Found 15 Dec — roles, account, admin**

- [ ] **CF-25. 🟡 The role form offers "Save anyway" for a role with no permission, and the server always refuses it** (422 "Select at least one permission for the role."; backend `251e53d1`). Remove the "Save anyway" dialog (`components/roles/role-form.jsx:241–262`, also the admin role form) and show the error at the save bar.
- [ ] **CF-26. ⚪ IP whitelist "Added in 13 seconds" (future time)** for rows added in the same page visit. `ip-whitelist-settings.jsx:187` `<DateCell>` without `past`; check other `DateCell`s of rows created in-page.
- [ ] **CF-27. ⚪ Empty states tell a view-only member to create things** ("No databases yet · Create a database or adopt an existing one." with no button). Show the create text only with Manage.
- [ ] **CF-28. ⚪ A joined organization keeps the owner's default name "Personal"** in the switcher, leave dialog and toast ("Leave Personal?"). Use "Personal · <owner name>" everywhere, as the overview already does.
- [ ] **CF-29. ⚪ Admin → Servers status filter and row labels differ:** filter Waiting for install / Creating / Installing / Connecting / Installed / Failed; rows show Online / Not responding; "Installed" returns both and there's no "Online" option.
- [ ] **CF-30. ⚪ A failed first deploy of a Git site shows only a support reference, not the reason.**
  - Steps: create a Git site whose build command fails (e.g. a Laravel repo whose `composer install --no-dev` fails in `package:discover`).
  - Actual: the app page says "Setup failed · Support reference …" with the steps and "Retry setup", no reason. The real error is only in the deployment's output (`GET …/applications/{id}/deployments/{id}` → `output`); `failed_reason` is null for a script failure.
  - Fix: on the failed card, show the last lines of the deploy output or link to that deployment.

**Found 16 Dec — LAMP / OpenLiteSpeed / MERN / Node apps (round 8)**

- [ ] **CF-31. ⚪ Create a Node app with `npm start` as start command: clicking Create seems to do nothing.** The button shows "Creating…" for a moment and goes back; no toast, no scroll, nothing created. The only sign is "Fix: Start command" in the side summary and a red hint far up the form. Scroll to the field or show a toast ("Use the entry file, e.g. `node index.js`, not `npm start`").
- [ ] **CF-32. ⚪ The application header says "Running" while the Node process is stopped.** App → Process card → Stop: the card says "State: Stopped" and the site answers 503, but the header badge stays "Running" (it shows the application's install status `active`, not the process state). Show the process state, or "Stopped".
- [ ] **CF-33. ⚪ "Fix permissions" is greyed out on a Node site with no reason.** Settings: disabled button, no text. The API gives the reason ("only available for PHP and static sites… programs that must stay executable"); show it under the button.
- [ ] **CF-34. ⚪ Fix permissions dialog says "Files rw-r--r-- · 644", but executable files become 755** (on purpose in OSS: owner-executable files keep 0755). Add "executable files stay 755" to the dialog.
- [ ] **CF-35. ⚪ "A storage destination has never been tested" stays after a successful backup and restore.** The storage was tested at organization level and used for a backup and a restore, but the server's Storage tab says "Not tested yet" and the app's Backups page keeps the warning. Count a successful run as a test, or test per server.
- [ ] **CF-36. ⚪ Server Sync result says "These items are now in ServerAvatar" next to "0 added · 1 skipped".** Fix the header when nothing was added. (The skip itself was an OSS bug, fixed in `4fdd28067`: a hand-made cron job of an existing site user is now added even when only cron jobs are sent.) The preview row also shows the raw slug (`bintrue-b15afd`): `components/servers/sync/sync-results.jsx` should show `evidence.name`, same as OF-2.

(Time zones seen again on Environment restore dialog vs diff dialog, Settings → Updates & restart and Disk cleaner history — covered by CF-13.)


---

# OSS panel

## OSS backend · Dipali (oss-api)

_Merged 15 Dec: OB-2, 3, 4, 6, 7, 8, 9, 10, 11, 12 (`59bee54be`, `c83760654`, `401b42084`)._

_No open items._

## OSS frontend · Krishna (oss-app)

- [ ] **OF-2. ⚪ Server Sync preview shows a cron job as a raw slug** (was OB-5).
  - Steps: a cron job created outside the panel (e.g. running `/bin/true`) → Server Sync → Scan.
  - Actual: the preview row reads `qa-r3-sync:bintrue-qa-r3-sync-job-248384`; after adding, Cron Jobs shows `qa-r3-sync-job`.
  - Backend is done (`13695b619` on main): each cron row now carries the name it gets on adoption in `evidence.name`.
  - Fix: `frontend/lib/server/sync-names.js` should show `evidence.name` when present instead of cutting it from `resource_key`. Keep `resource_key` itself as it is (ignores are stored by it).

---

## Works well

- All pages load in all 8 languages, on desktop and on a phone, with no overflow.
- Sign-in, sign-up, forgot and reset password validate correctly; forgot password doesn't reveal whether an email exists.
- Fake cloud, Git and storage tokens are refused with clear messages; saved secrets stay hidden.
- An account can't open another organization's pages; protected pages need a login.
- Organizations, invites and roles work; admin lists, search, filters and pagination work.

_Not listed on purpose: admin user search by `#ID` (searches the database ID, as intended), Google/GitHub sign-in app names (set in the provider apps), Billing › Plans "coming soon" (not built yet), short 502s during frontend redeploys on the test server._
