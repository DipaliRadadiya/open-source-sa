# ServerAvatar v8 test report – Central + OSS panel

Last checked: **17 December 2026**, against the code and the test site. Only **open** items are listed; fixed ones are removed.

🟠 medium · 🟡 small · ⚪ cosmetic. IDs: **CB** Central backend · **CF** Central frontend · **OB** OSS panel backend (oss-api) · **OF** OSS panel frontend (oss-app). "(was #N)" is the number in the earlier version of this file.

| Group | Who | Open |
|---|---|---|
| Central backend | Jayshree / Vishal | CB-8, CB-10 … CB-13 |
| Central frontend | Krishna / Mukesh / Bhavik | CF-17, 24, 27, 28, 40–43 |
| OSS backend | Dipali (oss-api) | — |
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

_Fixed and removed 17 Dec (checked in code: Central `main` da44e86a / c77ac1c8, OSS `main` efae502c5): CB-5, CF-6, CF-13, CF-15, CF-16, CF-19, CF-20, CF-21, CF-23, CF-29, CF-30, CF-31, CF-32, CF-33, CF-34, CF-35, CF-36, CF-37, OF-2._

_Fixed and removed 16 Dec: CB-1, 2, 3, 4, 6, 7, 9 (checked in Central `main`)._

**Found 15 Dec (site screens, server screens, roles/account/admin)**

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
  - _Update 17 Dec: on `cards` (`12ed1dcf`) a credit code at plan checkout now says "This code is for adding credit… Use it on the Billing page". Still generic: an already-used plan code and an ineligible credit code (`code_invalid` / `code_not_applicable`)._

## Central frontend · Krishna / Mukesh / Bhavik

_Fixed and removed 16 Dec: CF-1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14, 18, 25, 26 (checked in Central `main`). CF-22 fixed (checked live 16 Dec) and removed._

**Found 15 Dec — site screens**

- [ ] **CF-17. 🟡 Lists show the old state for 3–13 s after an action.** Add worker: toast "Worker saved." but "No workers yet" for ~13 s; Start/Stop state late; Fail2ban banned list after Unban; Node versions after install/remove; file manager list 4–5 s after rename/move/delete. The server is done in 1–2 s. Refetch on success or update the row at once.
  - 16 Dec (round 9): much smaller now. Toast → list: create folder 2.0 s, rename 3.6 s, delete 2.1 s, Add worker 3.0 s (was ~13 s), Stop worker 2.5 s; Auto-recharge "Card added." still showed "No saved cards" 9 s later.
  - _Update 17 Dec: the workers list is fixed (`053d2c17`). Still open: billing "Card added." / "No saved cards" lag (`add-card-dialog.jsx:148–154`)._

**Found 15 Dec — server screens**

- [ ] **CF-24. ⚪ SSH Keys: "Add a key" is disabled with no reason when the server has no system users** (`server-ssh-keys-sheet.jsx:192`). Say "Create a system user first" with a link.
  - _Update 17 Dec: the SSH keys page now explains (`053d2c17`, `ssh-management.jsx:135,219`). Still silent: the disabled Add in the server SSH keys sheet when keys exist but there are no users (`server-ssh-keys-sheet.jsx:192,246`)._

**Found 15 Dec — roles, account, admin**

- [ ] **CF-27. ⚪ Empty states tell a view-only member to create things** ("No databases yet · Create a database or adopt an existing one." with no button). Show the create text only with Manage.
  - _Update 17 Dec: databases and fail2ban fixed (`053d2c17`). Still "Create one…" for view-only users: Docker empty states (`docker-resources.jsx:169,255`, `docker-databases.jsx:133`)._
- [ ] **CF-28. ⚪ A joined organization keeps the owner's default name "Personal"** in the switcher, leave dialog and toast ("Leave Personal?"). Use "Personal · <owner name>" everywhere, as the overview already does.
  - _Update 17 Dec: switcher and leave dialog fixed (`5ed71f9b`, `f01f7c8d`). Still the raw name: `dashboard-greeting.jsx:17`, `organization-members.jsx:51`._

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

_OF-2 fixed (`310be90a8`) and removed 17 Dec. No open items._

---

## Works well

- All pages load in all 8 languages, on desktop and on a phone, with no overflow.
- Sign-in, sign-up, forgot and reset password validate correctly; forgot password doesn't reveal whether an email exists.
- Fake cloud, Git and storage tokens are refused with clear messages; saved secrets stay hidden.
- An account can't open another organization's pages; protected pages need a login.
- Organizations, invites and roles work; admin lists, search, filters and pagination work.

_Not listed on purpose: admin user search by `#ID` (searches the database ID, as intended), Google/GitHub sign-in app names (set in the provider apps), Billing › Plans "coming soon" (not built yet), short 502s during frontend redeploys on the test server._
