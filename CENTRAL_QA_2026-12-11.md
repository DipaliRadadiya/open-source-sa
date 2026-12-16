# ServerAvatar v8 test report – Central + OSS panel

Last checked: **16 December 2026**, against the code and the test site. Only **open** items are listed; fixed ones are removed.

🟠 medium · 🟡 small · ⚪ cosmetic. IDs: **CB** Central backend · **CF** Central frontend · **OB** OSS panel backend (oss-api) · **OF** OSS panel frontend (oss-app). "(was #N)" is the number in the earlier version of this file.

| Group | Who | Open |
|---|---|---|
| Central backend | Jayshree / Vishal | CB-5 … CB-13 |
| Central frontend | Krishna / Mukesh / Bhavik | CF-6 … CF-43 |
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

_Fixed and removed 16 Dec: CB-1, 2, 3, 4, 6, 7, 9 (checked in Central `main`)._

**Found 15 Dec (site screens, server screens, roles/account/admin)**

- [ ] **CB-5. 🟡 "Environment" (and Magic Login) offer View in the permission catalogue but every route needs Manage.** `can_view: true` for `application.environment` while `routes/v1/application-panel.php:246` requires manage for reads too. Set it so View can't be granted alone (frontend side: CF-15).
- [ ] **CB-8. ⚪ Activity log: "Started installing Node.js …" still has Action "Create".** The log-download and service wording are fixed (`cace80c3`); `app/Support/Activity/ActivityEvents.php:273` still maps `node.install_started` to `['nodejs', 'create']`.
- [ ] **CB-10. ⚪ A new server whose IP matches another account's old offline server fails at the very last install step with only "This server is already connected to ServerAvatar."**
  - Steps: a fresh box got an IP that another organization's old server record (Ready, offline for hours) still holds. Add server → run the install command → the install finishes on the box, then Central shows "Failed at step 8 of 8: Securing and checking — This server is already connected to ServerAvatar. ServerAvatar removed it. … its IP can be used straight away."
  - Actual: the IP can't be used straight away (the other record is still there); the user can't see or remove that record, and the box is left with the panel installed. A box with another IP worked. With real clouds, recycled IPs hit the same way.
  - Cause: `app/Actions/Server/CompleteServerInstall.php:168–177` (`assertNotConnected`): any other `Ready` server with the same `public_ip` or `api_url` blocks.
  - Fix: say what is in the way ("another server already uses this IP"), and/or don't count a Ready record that has been offline for a long time.

**Found 16 Dec — billing, managed servers, panel update** _(seen on the `cards` test copy; the same code is on `main`)_

- [ ] **CB-11. 🟡 After a panel update, Central shows the old panel version for 2–3 minutes.** The update card asks the panel live and shows the new version at once, but Central's stored server info (`system_info.oss_version`, `app/Support/Server/SystemInfo.php`) keeps the old one until the background `RefreshServerInfo` runs, so the server list, admin server list and server info are wrong meanwhile.
  - Fix: when the update reports success, run the same refresh for that server right away.
- [ ] **CB-12. 🟠 Managed servers out of credit: the customer is told only by e-mail.** When paid credits reach 0, Central sets due / expire / delete dates (Admin → Unpaid Server Rules), but the `server.managed_credits` notice is an e-mail only (`app/Notifications/Server/ManagedServersEmail.php`) and no page shows the dates. A missed e-mail means the customer first sees a powered-off server, later a deleted one (no restore). The e-mail says "add credits by the due date to keep them running", but servers keep running until the expire date.
  - Fix: return the dates to the frontend and show an in-app notice/banner with the power-off and delete dates (frontend side: CF-41); make the e-mail wording match the real dates.
- [ ] **CB-13. ⚪ Discount code errors don't say what is wrong.** At plan checkout, a free-credit code (meant for Wallet → Redeem) and a code the user already used both get only "not available for this account or request" / "This code cannot be used for this purchase".
  - Fix: a clear message for each case (free-credit code → redeem it in Wallet; code already used).

## Central frontend · Krishna / Mukesh / Bhavik

_Fixed and removed 16 Dec: CF-1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14, 18, 25, 26 (checked in Central `main`). CF-22 fixed (checked live 16 Dec) and removed._

**Server screens**

- [ ] **CF-6. ⚪ Database size "0 B". _(was #16)_** A WordPress site's page showed its database as "0 B" while the API said 768 KB (seen once, 4 minutes after install); probably shown before the size arrived.
  - 16 Dec (round 9): seen on **every** new WordPress site, not once: when the header turns "Running", the overview shows Disk usage "—" and Database Size "0 B" for 75+ s (API already 656–768 KB); right after a reload both are correct. The sizes are read once with the page (`components/applications/overview-cards.jsx:422`, `application-masthead.jsx:550`) and not refreshed.

**Applications, sharing, time**

- [ ] **CF-13. ⚪ Two time zones on neighbouring screens. _(was #22)_**
  - Steps: account time zone Asia/Kolkata → server → Backups → Storage (connection test time), then Server Sync, Backups → Restores, and the restore dialog title.
  - Actual: the storage test shows "Tested … 4:52 PM" (IST) for an API time of 11:22 UTC; Server Sync ("Scanned … 10:53 AM"), Restores ("11:29 AM") and the restore dialog ("backup from … 11:17 AM") show UTC with no zone label.
  - Expected: one time zone everywhere (the account's), or a label.
  - 16 Dec: Server Sync, restores and backup lists now use the account's zone (`37185fa1`). Still UTC: the Environment → Restore dialog (`components/applications/environment/environment-backups.jsx:132` passes the raw `created_at`), while "View changes" next to it shows the account's zone.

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
  - 16 Dec (round 9): much smaller now. Toast → list: create folder 2.0 s, rename 3.6 s, delete 2.1 s, Add worker 3.0 s (was ~13 s), Stop worker 2.5 s; Auto-recharge "Card added." still showed "No saved cards" 9 s later.
- [ ] **CF-19. ⚪ SFTP card offers a password that can't be used on this server.** The Dashboard SFTP card shows Password / Copy / Email me while password SSH login is off; the System Users page already shows "Password sign-in over SSH is off on this server…" (`system-users.jsx:229`). Show the same note.
- [ ] **CF-20. ⚪ The same site type has two names:** "Blank PHP application" (create page, header, Settings) vs "Plain PHP" (Change site type dialog).
- [ ] **CF-21. ⚪ WP-CLI card always offers "Install WP-CLI"** even when installed (the answer is "WP-CLI is already installed."). Show "Installed".

**Found 15 Dec — server screens**

- [ ] **CF-23. 🟡 "Run security updates now" says "Security updates installed" when nothing was installed.** `security-update-progress.jsx:131–137` shows "installed" for `packages_upgraded: null` and "No security updates were waiting" only for 0. Treat `null` as "nothing done / unknown" wording (OSS side: OB-9 returns 0 for that case).
- [ ] **CF-24. ⚪ SSH Keys: "Add a key" is disabled with no reason when the server has no system users** (`server-ssh-keys-sheet.jsx:192`). Say "Create a system user first" with a link.

**Found 15 Dec — roles, account, admin**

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

**Found 16 Dec — panel update (round 9)**

- [ ] **CF-37. ⚪ A failed panel update shows no reason.** Server → Settings → Updates & restart, after an update that failed and was rolled back: the card says only "The last update didn't finish. The previous version was restored…" and the support reference. The OSS panel already sends why: `reason`, `reason_title`, the failed step `current_step` and `output` (`GET /panel-update`, OSS `PanelUpdateResource.php`). Show `reason_title` and the failed step in the card (`components/servers/settings/panel-update-card.jsx:262–273`).

**Found 16 Dec — billing and wallet** _(seen on the `cards` test copy; CF-40 is on the `cards` branch only, the others are on `main` too)_

- [ ] **CF-40. ⚪ Admin discount codes: expired or used-up codes still show "Active".** Admin → Plans → Discount codes: a code that has ended and a code "1 used · total 1" both show "Active" (`plan-discount-codes.jsx:43`, status only). The button is "Pause code" but its dialog says "It cannot be turned on again".
  - Fix: show "Expired" / "Used up"; call the button "Stop code".
- [ ] **CF-41. 🟠 Managed servers out of credit: show the power-off and delete dates on screen** (wallet / server page), with the dates from CB-12. Today the customer only gets an e-mail.
- [ ] **CF-42. 🟡 "Add a server" form shows even when the plan's server limit is reached.** On a plan with 1 server allowed and 1 added, every method and the full form are shown; the limit toast comes only after submit.
  - Fix: show the limit and a "View plans" button before the form.
- [ ] **CF-43. ⚪ Wallet and payment display.**
  - The auto-recharge switch's aria-label is always "Turn auto-recharge on", also when it is on.
  - Invalid top-up amounts ("-5", "1e3") get "at most 2 decimal places" (wrong reason); the auto-recharge charge amount error is the generic "The charge amount field must be between 10 and 2000." Give a clear error.
  - Add-card dialog shows a Stripe error twice (inline and red box). Show it once.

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
