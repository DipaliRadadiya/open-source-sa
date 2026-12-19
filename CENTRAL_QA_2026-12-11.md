# ServerAvatar v8 – open issues (Central + OSS panel)

Last checked: **19 December 2026**, against the code (backend `e59fd723`, frontend `cfc11ab8`) and live on main Central. Only issues that are still open are listed; fixed ones were removed (list at the end).

🔴 must fix before launch · 🟠 medium · 🟡 small · ⚪ cosmetic

| Team | Who | Open |
|---|---|---|
| Central backend | Jayshree / Vishal | 🔴 CB-16, CB-19 · CB-10, CB-13, CB-23, CB-27, CB-28, CB-29, CB-30 |
| Central frontend | Krishna / Mukesh / Bhavik | 🔴 CF-44 · CB-24, CB-25, CF-24, CF-40, CF-41, CF-42, CF-50, CF-51, CF-52, CF-53, CF-54, CF-55, CF-56, CF-57, CF-58, CF-59, CF-60, CF-61, CF-62, CF-63, CF-64, CF-65, CF-66, CF-67, CF-68, CF-69, CF-70, CF-71 |
| OSS panel | Dipali / Krishna | — none |

CB-24 and CB-25 are listed under frontend: their backend part is done, only the screen is left.

---

## Central backend · Jayshree / Vishal

### 🔴 Must fix before launch: managed servers out of credit

- [ ] **CB-16. 🔴 A managed server can still be powered off right after the customer pays.** _(mostly fixed)_
  - Fixed: each server is reloaded and a payment stops the loop and clears the dates; deletion rechecks credits.
  - Still open: a payment made while Central asks the provider for the power state is not seen; the power-off is sent anyway. Also the last delete guard only checks that `due_date` is set, not that the current `deletion_date` is really due.
  - Where: `app/Actions/Server/RunManagedNegativeBalance.php:54–64, 168–186, 207–212`; `app/Actions/Server/DeleteUnpaidManagedServer.php:37–43, 82–89`.
  - Fix: read credits and dates again after the provider lookups, right before sending power-off; in the delete guard check `deletion_date <= now`.

- [ ] **CB-19. 🔴 With several servers, only the "deleted" e-mail is sent.**
  - What happens: `email()` in `RunManagedNegativeBalance.php` sends "deleted" and returns. If the same run deletes one server and powers off another, the customer never hears that the second is off or when it will be deleted. The reminder also uses one date and one stage for all servers.
  - Fix: send the "deleted" e-mail for the deleted servers **and** the "powered off" e-mail for the others (or one e-mail with both sections), each server with its own date.

### Other open items

### Other open items

- [ ] **CB-10. ⚪ A new server fails at the last install step when its IP was used by another account's old server.**
  - What happens: the install finishes on the box, then Central shows "This server is already connected to ServerAvatar". The user can't see or remove the old record that blocks it.
  - Where: `app/Actions/Server/CompleteServerInstall.php:166–177` — any other Ready server with the same IP blocks.
  - Note: a fix exists on the `cards` branch (older records at the same address are replaced); it is not on `main` yet.
  - Fix: bring the `cards` fix to `main` (commits `3246f2d9`, `7410ce7a`, `3532dc97`, `29547065`). The new install has just proved it controls the box (it reported from that IP with its own one-time token), so the older Ready record at the same IP is marked replaced/disconnected instead of blocking. The old owner keeps the record in their history as "Disconnected: this address now belongs to another server".

- [ ] **CB-13. ⚪ Discount code errors don't say what is wrong.** _(billing, `cards` branch)_
  - Still open: an already-used code, and a credit code the account can't use, get only the general "not available" / "cannot be used" message.
  - Fix: a clear message for each case.

- [ ] **CB-23. 🟡 Deletion reminder says all waiting servers are "powered off" when one power-off failed.** _(partly fixed)_
  - Fixed: a power-off that is not confirmed goes back to `due` and is retried.
  - Still open: if another server in the same list is already off, the run uses `expired` for everyone, so the reminder says the failed one is off too.
  - Where: `RunManagedNegativeBalance.php:80–95, 141–152`. Fix together with CB-19 (one stage per server).

- [ ] **CB-27. 🟡 The referral reward e-mail says free credit pays for managed servers; it doesn't.**
  - What happens: the e-mail says "Free credits are used before your paid credits, for managed servers, add-ons and everything else you pay for", but the wallet and billing use paid credits only for managed servers.
  - Where: `lang/en/referral.php:16` (`use`), same key in the other 7 languages.
  - Fix: e.g. "Free credits are used before your paid credits for add-ons and plans. Managed servers use paid credits only."

- [ ] **CB-28. 🟠 Admin: a WP Toolkit (or Hosting Care) expiry after 2038 shows a raw database error.**
  - What happens: Users → a customer → Add-ons → WP Toolkit → set an expiry like 2097-02-01 → save fails with a raw `SQLSTATE[22007]` database error on screen (Error Monitor logs a QueryException). The column is `TIMESTAMP` (max 2038-01-19) and nothing checks the range.
  - Where: `database/migrations/2026_10_31_100001_create_wordpress_toolkit_addons_table.php:24` (TIMESTAMP), `app/Http/Requests/Admin/WpToolkit/UpdateAdminUserWpToolkitRequest.php:37` (`'date'` only), `app/Actions/Admin/WpToolkit/UpdateWpToolkitAddon.php:39–56`; same pattern for Hosting Care: `UpdateAdminUserPremiumHostingCareRequest.php:39`, `UpdatePremiumHostingCarePack.php:39–56`, migration `2026_11_02_100001_…:40`.
  - Fix: validate the UTC date is before 2038-01-19 with a translated 422 on `expires_at` (or move the column to `DATETIME` in a new migration if longer dates are wanted); mirror the limit in `frontend/lib/schemas/admin-wp-toolkit.js` / `admin-hosting-care.js`; for unexpected 5xx show the generic translated error, never the exception text (`frontend/lib/api/server-fetch.js:145`, `handle-validation-error.js:24`).

- [ ] **CB-29. 🟠 Admin menu shows "Transactions" to a role that can't open it.**
  - What happens: an admin role with View on `transactions` but not `users.transactions` sees Transactions in the sidebar; the page says "You don't have access to this page" (the API correctly answers 403). Broken link, not an access leak.
  - Where: `app/Actions/Admin/Menu/BuildAdminMenu.php:25–36` checks only the item's own permission; `routes/v1/admin/user.php:26` needs `users.transactions` too.
  - Fix: list Transactions only when the role also has `users.transactions` view; say in the role editor that Transactions needs both.

- [ ] **CB-30. 🟠 Admin: the Ban dialog asks for a reason that is never saved.**
  - What happens: Users → Ban → the reason typed is sent but dropped; the activity entries `user.banned` / `user.unbanned` have no reason.
  - Where: frontend `components/admin/users/user-action-dialog.jsx:50–72, 165–186`, `lib/admin/user-actions.js:70–84`; backend `app/Http/Requests/Admin/User/UpdateUserStatusRequest.php:24–27` (accepts `action` only), `AdminUserController.php:100–102`, `app/Actions/Admin/User/ChangeUserStatus.php:38, 73–79`.
  - Fix: either remove the reason field (send `{action}` only), or accept `reason` and store it in the ban activity entry for admins.

---

## Central frontend · Krishna / Mukesh / Bhavik

### 🔴 Must fix before launch

---

## Central frontend · Krishna / Mukesh / Bhavik

### 🔴 Must fix before launch

- [ ] **CF-44. 🔴 Auto-recharge "Confirm payment" (bank OTP / 3-D Secure) doesn't work, and the e-mail link needs 3 pages.**
  - What happens: when the bank asks to confirm an automatic charge, Stripe returns `requires_payment_method` + `authentication_required`. The button calls `stripe.handleNextAction()`, which can't complete that case, so the customer sees "The payment couldn't be confirmed.", no credits are added, and CB-16…CB-19 follow. The e-mail button "Authenticate payment" opens `/verify-transaction/{id}`, whose "Confirm payment" is only a link to `/billing/auto-recharge`, where the customer clicks "Confirm payment" again.
  - Where: `components/billing/auto-recharge-form.jsx` (`PendingPayment`, `handleNextAction` ≈ line 500); `components/billing/payment-status.jsx` (≈ line 480, `requires_action` for `auto_recharge`); backend `StripeCardClient.php` (returns the secret for that case).
  - Fix: in that case call `stripe.confirmCardPayment(clientSecret, { payment_method: <saved card id> })` (opens the bank popup). On `/verify-transaction/{id}` make "Confirm payment" do this directly (one click from the e-mail) and show "Paid, credits added" afterwards. Credits still added once by the backend.
  - Test: Stripe test card `4000 0027 6000 3184`.

### Other open items

### Other open items

- [ ] **CB-24. 🟠 WP Toolkit still says WordPress cron "runs every 5 minutes" when the server job is paused.** _(backend done, screen left)_
  - Fixed (backend): the API now returns `server_cron` (`exists`, `active`), and turning WP-Cron off again re-activates a paused job. Tested live.
  - Still open (screen): WP Toolkit → Tools reads only WordPress cron, still promises the 5-minute job, and has no "Paused" warning or "Turn on" button.
  - Where: `components/applications/wp-toolkit/security-card.jsx:67–102`, `lib/schemas/wp-toolkit-app.js:91–95`.
  - Fix: when `server_cron.active` is false, show "Paused: WordPress scheduled tasks are not running" with a Turn on button.

- [ ] **CB-25. 🟡 Log Monitoring hides the "couldn't check licence" message.** _(backend + WP Toolkit done, Log Monitoring screen left)_
  - Fixed: Central passes `503 addon_licence_unavailable` with the panel's message; WP Toolkit shows "WP Toolkit couldn't confirm its licence right now. Try again in a minute." Tested live.
  - Still open: Log Monitoring's status answer carries `data.error.code = addon_licence_unavailable`, but the schema drops it, so the page says "Couldn't reach the server…" while the server is reachable.
  - Where: `lib/schemas/log-monitoring-app.js:9–15`, `lib/applications/log-monitoring.js:26–34`, `components/applications/log-monitoring/log-monitoring-page.jsx:176–186`.
  - Fix: keep `error` in the schema and show its message with Try again.

- [ ] **CF-24. ⚪ Server SSH keys panel: no link to create the missing system user.** _(partly fixed)_
  - Fixed: the disabled button now says "Add a system user first."
  - Still open: the sheet has no link/button to create one (the `/ssh` page has it).
  - Where: `server-ssh-keys-sheet.jsx:290–305, 345–355`.

- [ ] **CF-40. ⚪ Admin discount codes: expired or used-up codes still show "Active".** _(billing, `cards` branch)_
  - Where: `plan-discount-codes.jsx` (badge uses the status only). The button says "Pause code" but its dialog says "It cannot be turned on again".
  - Fix: show "Expired" / "Used up"; call the button "Stop code".

- [ ] **CF-41. 🟡 Managed servers out of credit: dates in UTC, and no "power on again" step on screen.** _(mostly fixed)_
  - Fixed: Wallet, server list and server page show the dates with Add credits. The e-mail now says to power servers on again (old CB-14).
  - Still open: dates are forced to UTC instead of the account time zone; the powered-off notice doesn't say "After adding credits, power the server on again", and the API's `managed_power_on_needed` flag is not used.
  - Where: `components/billing/managed-unpaid-notice.jsx:10–16, 34–51, 69–96`, `lib/schemas/managed-unpaid.js`.

- [ ] **CF-42. 🟡 "Add a server" form shows even when the plan's server limit is reached.**
  - What happens: the full form is shown; the limit message comes only after submit.
  - Fix: show the limit and a "View plans" button before the form.

- [ ] **CF-50. ⚪ Refer & Earn: no "reward pending" when a friend has paid.** _(texts fixed)_
  - Fixed: the page now says free credits, $10 minimum payment and daily 02:30 UTC timing, in all 8 languages.
  - Still open: no pending count or payout date. `waiting_reason` / `next_check_at` exist only on the admin path, not in the customer referral response (`app/Actions/Referral/ShowAccountReferral.php:26–36`).
  - Fix: backend adds pending count + next date to the customer response; page shows "1 reward pending, added on {date}".

- [ ] **CF-51. 🟠 Docker servers say WP Toolkit "installs automatically, usually within an hour"; it never does.**
  - What happens: WP Toolkit is deliberately not available on Docker servers (`app/Enums/ServerStack.php:19–22`, `app/Services/Addon/AddonEntitlement.php:35–38`), but the WP Toolkit servers list shows a Docker server as "Not started yet: installation begins automatically, usually within an hour."
  - Where: backend `app/Http/Controllers/API/V1/WpToolkit/WpToolkitInstallationController.php:25–35` lists every server; `app/Http/Resources/WpToolkit/WpToolkitInstallationResource.php:30–42` sends no "not supported" state; frontend `components/addons/wp-toolkit/wpt-servers.jsx:352–353`, `messages/en.json:12739, 12753`.
  - Fix: send an `unsupported` state for Docker servers and show "Not available on Docker servers".

- [ ] **CF-52. 🟠 A WordPress site on a Docker server says "Not a WordPress site".**
  - What happens: the site is WordPress (container recipe); WP Toolkit only supports standard WordPress sites, but the page and the API say "Not a WordPress site".
  - Where: `app/(app)/organizations/[organization]/servers/[server]/applications/[application]/wp-toolkit/page.jsx:47, 77–94`, `messages/en.json:14306–14307`; backend `app/Actions/WpToolkit/RunWpToolkitCommand.php:95–98`.
  - Fix: "WP Toolkit works on standard WordPress sites, not on Docker WordPress."

- [ ] **CF-53. 🟡 Any organization member can read the owner's full blueprints.**
  - What happens: a member who can't even see the applications list can read every blueprint with its plugins, themes and settings (no passwords or secrets in them).
  - Where: backend `routes/v1/wordpress-blueprints.php:30–34` (membership only), `OrganizationWordpressBlueprintController.php:20–28`, `WordpressBlueprintResource.php:22–39`.
  - Fix: allow the list only to members who can create applications (or view WP Toolkit).

- [ ] **CF-54. 🟡 Add-on buy screen says "Rest by card" when only $1 is missing.**
  - What happens: with $8 in the wallet and a $9 add-on, the offer says "Paid from credits; a card covers the rest", but checkout takes all $9 from credits (the allowed $1 below zero).
  - Where: `components/addons/addon-pricing.jsx:65, 218–220`; checkout uses the allowance in `lib/schemas/premium-care.js:112–117`.
  - Fix: use the same rule as checkout in the offer text.

- [ ] **CF-55. 🟠 Site move: the summary before starting says the SSL certificate and cron jobs are copied when the panel says they aren't.**
  - What happens: moving a site to another server under a different domain, the panel answers "The SSL certificate isn't copied, because the site gets another domain here" and "The site has no cron jobs or workers in the panel" (Central's API passes both through), but the screen shows "Copied: files, PHP settings, SSL certificate, cron jobs." Someone could switch DNS expecting a certificate that doesn't exist. The move itself works.
  - Where: `lib/applications/site-migration-view.js:198–220` treats each item as copied and drops the panel's message; `components/applications/migration/migration-form.jsx:638, 666–669` shows it.
  - Fix: use each item's status and message from the API ("not copied" with the panel's reason).

- [ ] **CF-56. 🟠 Log Monitoring "Statistics kept" still warns about a reinstall and 5 GB, and shows no "Saved".**
  - What happens: the change now happens in place in about 1.5 s (CB-15 done; still seen live 19 Dec, 7 → 14 → 7 days), but the screen still says "Saving reinstalls Log Monitoring… Needs 5 GB free", and no success message appears (the `keepDone` toast only runs after a busy install).
  - Where: `components/servers/log-monitoring/server-log-monitoring.jsx:163–179, 272–281, 495–501`, `messages/en.json:16835–16836`; backend answer in `LogMonitoringInstallationController.php:49–66` (200 = done in place, 202 = older panel, reinstall).
  - Fix: show the reinstall/5 GB text only for the 202 fallback; on 200 show "Saved".

- [ ] **CF-57. 🟡 Clearing the Let's Encrypt log warns about sign-ins, blocked connections and bans.**
  - What happens: every "sensitive" log uses the same warning text, which describes the auth/firewall logs, not certificate events.
  - Where: `components/servers/logs/log-viewer.jsx:264–273`, `messages/en.json:12538`; title from `components/applications/logs/clear-log.jsx:82–83`.
  - Fix: a neutral warning with the log's name, or a text per log source.

- [ ] **CF-58. 🟡 Admin referrals: "Referred users" and "Top referrers" count different groups without saying so.**
  - What happens: Referred users lists only existing accounts (9); Top referrers counts every referral row including deleted accounts (11 sign-ups). No payout difference, only the numbers don't match.
  - Where: `components/admin/referrals/top-referrers.jsx:130–149`; backend `app/Actions/Admin/Referral/ListTopReferrers.php:19–25` vs `ReferredUserStats.php:18–27`.
  - Fix: label the column "All-time sign-ups (includes deleted accounts)" (translated), or count the same way in both.

- [ ] **CF-59. ⚪ Two frontend texts are still English in every language.**
  - `admin.servers.providerReboot.yourProvider` ("your cloud provider") and `admin.servers.providerReboot.sent` ("The reboot was sent to the cloud provider.") are identical to English in all 7 languages (`frontend/messages/*.json`). The other English-looking ones are product names, commands or Cloudflare setting names, which is fine.

- [ ] **CF-60. 🟠 Create application → "View servers" opens "Page not found".**
  - What happens: when the organization has servers but none is Ready (e.g. a failed install), the create-application screen offers "View servers", which links to `/organizations/{id}/servers` — no such page exists (the servers list is `/servers`). Confirmed live.
  - Where: `components/applications/create-application-entry.jsx:323`.
  - Fix: link to `/servers` (or the organization-filtered servers list).

- [ ] **CF-61. 🟠 One-click application updates have an API but no screen.**
  - What happens: Central has `GET/POST …/applications/{application}/update` (version, history, start an update, follow it) backed by the panel, but no page or button uses it, so users can't update WordPress/apps from Central.
  - Where: backend `routes/v1/application-panel.php:144–153`, `app/Services/Server/Oss/ApplicationUpdateApi.php`; no caller in `frontend/`.
  - Fix: add an "Update" card on the application overview (current/new version, Update button, progress, history), or remove the routes if not wanted for launch.

- [ ] **CF-62. 🟠 Application Logs → Download saves only the lines on screen, not the whole log.**
  - What happens: the backend has `POST …/applications/{application}/logs/{log}/link` (signed link to the whole file) but the Download button saves only the displayed lines; a code comment saying the API can't download a whole log is out of date.
  - Where: `components/applications/logs/log-viewer.jsx:215, 231–247, 412`, `log-toolbar.jsx:93–96, 257–266`; backend `routes/v1/application-panel.php:399–404`.
  - Fix: make Download request the link and download the full file (keep "copy visible lines" if wanted).

- [ ] **CF-63. 🟡 Column headings cut off on Server → Applications in es/de/fr/pt/ru.**
  - What happens: at desktop width "Usuario del sistema", "Laufzeitumgebung", "Systembenutzer", "Environnement", "Utilisateur système", "Usuário do sistema", "Среда выполнения", "Системный пользователь" end in "…". Nothing hidden, only truncated.
  - Fix: allow the heading to wrap or widen those columns (with a `title` on truncated text).

- [ ] **CF-64. 🟡 Unused code (cleanup).**
  - `lib/applications/worker-actions.js:108–109` `installSupervisor` (route `POST …/workers/install-supervisor`) has no caller; admin Magic Login actions (`lib/applications/magic-login-actions.js:104,109`, admin routes #74–75) and admin stats helpers (`lib/admin/users.js:50`, `lib/admin/referrals.js:36`; `GET /admin/users/stats`, `/admin/users/referred/stats`) are not mounted. Remove or wire up.

- [ ] **CF-65. 🟠 Admin: editing a payment's "Paid on / Refunded on" can save a shifted time.**
  - What happens: the date is shown in the admin's profile time zone in a `datetime-local` field and converted back to UTC with a guessed offset (today's offset, not the chosen date's). Saving without touching it can move the stored time, e.g. in New York 1 Nov 2026 01:25 (the repeated hour) saves as 05:25Z instead of 06:25Z, and a time in the skipped hour (8 Mar 02:30) becomes 01:30.
  - Where: `components/admin/users/payment-sheet.jsx:65–72,108,187–188`, `lib/schemas/admin-user-billing.js:183–189,248–286`, `lib/dates/zoned-time.js:37–64`; backend `app/Actions/Admin/User/UpdateUserPayment.php:55–58`.
  - Fix: if the field was not changed, send the original value back unchanged; when changed, convert with the offset of the selected date, and refuse a time that doesn't exist in that zone.

- [ ] **CF-66. 🟡 "Your IP is banned, ends in …" shows the wrong time on Fail2ban, System users and SSH pages.**
  - What happens: the panel sends `expires_at` as the server's local time without a zone (`2026-12-19 11:00:00`); the page reads it with `new Date()` in the browser's zone. With 1 hour really left: an India browser on a UTC server shows "now" (expired), a UTC browser on an India server shows "6 h 30". The ban itself works correctly.
  - Where: `app/Support/Server/VisitorBan.php:91–179`, `components/servers/panel/system-users/system-user-date.js:3–9`, `components/servers/panel/fail2ban/visitor-ban-notice.jsx:28–29,66–71`.
  - Fix: use the panel's `seconds_left` (correct on any server since OSS `f1a209863`): expiry = now + seconds_left. No new OSS field needed.

- [ ] **CF-67. 🟡 Fail2ban "install seems stuck" warning shows at once for users east of UTC.**
  - What happens: `install.started_at` is UTC text without a zone; the page reads it as browser-local time and compares with now. In India a just-started install counts as 330 minutes old and immediately shows the stuck warning.
  - Where: `lib/servers/fail2ban.js:9–10,31–38`, `components/servers/panel/fail2ban/fail2ban-install.jsx:17–18,55–64`.
  - Fix: read it as UTC with the existing `parsePanelDate` (or `Date.UTC`).

- [ ] **CF-68. 🟡 Date filters can pick the wrong day (transactions, credit history, backups/restores).**
  - What happens: rows show dates in the profile time zone, but the filter uses UTC days, and the date picker builds dates at the browser's midnight. Example: India user, record at 20 Dec 01:30 (their time) = 19 Dec 20:00 UTC → not found when filtering "20 Dec"; the current day can't be picked before 05:30. A UTC-profile user in an India browser sees the caption one day earlier.
  - Where: `components/data-table/date-filter.jsx:17–70`, `date-range-filter.jsx:16–85`; `components/admin/transactions/transactions-table.jsx:111–340`, `components/admin/users/user-credit-history.jsx:33–125`; `lib/servers/backup-lists.js:23–49`, `components/servers/backups/server-backups-history.jsx:677–689`, `server-restores.jsx:316–328`.
  - Fix: turn the chosen day (in the profile zone) into a UTC start/end time before querying, and build captions from the date parts, not the browser's midnight.

- [ ] **CF-69. 🟡 WP Toolkit / Premium Hosting Care: "renews on {date}" shows the last active day, not the renewal day.**
  - What happens: the add-on is active through the end of the expiry day (UTC); renewal is tried the next day (≈01:00 UTC Care, 01:10 UTC Toolkit). The page says "Auto-renew charges … on 19 Dec (UTC)" for an add-on expiring 19 Dec, but the charge happens on 20 Dec.
  - Where: `components/addons/addon-expiry-notice.jsx:40–66`, `components/addons/wp-toolkit/wp-toolkit-detail.jsx:145–148`; backend `app/Actions/WpToolkit/ProcessWpToolkitAddon.php:70–115`, `app/Actions/PremiumHostingCare/ProcessPremiumHostingCarePack.php:69–114`, `routes/console.php:72–74`.
  - Fix: say "Keep credits available; renewal is tried on {expiry + 1 day} UTC", or send a `next_renewal_attempt_at` from the backend.

- [ ] **CF-70. ⚪ Cron jobs: use the new `next_run_at_iso` / `started_at_iso` / `finished_at_iso` for "next run in …" and "last run … ago".**
  - What happens: the page guesses the offset of the panel's `next_run_at` (`d-m-Y H:i:s` server wall clock + `timezone`). Around a daylight-saving change (US/EU server zones) the countdown and "x ago" can be one hour off. India/UTC servers are not affected.
  - Where: `components/servers/panel/cronjobs/cronjobs.jsx:74–121,885–926`.
  - Fix: OSS now also returns `next_run_at_iso` on each job and `started_at_iso` / `finished_at_iso` on each run (ISO 8601 with offset). Use them when present, fall back to today's logic for older panels.

- [ ] **CF-71. 🟡 Time zone display: smaller items to check (one list).**
  - Rule everywhere: dates are saved in UTC and shown in the user's profile time zone (Account → Timezone). Schedules that run by the server's clock should say so. Each point below happens for ANY profile/server zone that differs (India is only the example used in testing: +05:30).
  - **a)** 🟠 Application → Security → bot traffic "Last seen": on a non-UTC server a hit from 5 min ago shows hours in the future (or past). The panel's `last_seen` keeps the server offset, the page reads it as UTC.
    - Where: `OSS backend/app/Services/Server/Applications/BotTrafficReporter.php:90–94,276–284 (OSS)`, `backend/app/Services/Server/Oss/ApplicationSecurityApi.php:125–142`, `frontend/components/applications/security/bot-traffic-table.jsx:90–94`, `frontend/lib/applications/application-status.js:74–83`
    - Fix: OSS adds `bots[].last_seen_iso` (oss-api will do it); Central formats that. On older panels show `last_seen_human`.
  - **b)** Create application (expired-pack text) and Admin → Hosting Care "next expiry" can show a different day than the subscription page.
    - Where: `backend/app/Http/Resources/WpToolkit/WpToolkitAddonResource.php:39–42`, `backend/app/Http/Resources/PremiumHostingCare/PremiumHostingCarePackResource.php:37–43`, `frontend/lib/applications/create-actions.js:320–331`, `frontend/components/applications/create/monitoring-field.jsx:37–41`, `frontend/components/blueprints/blueprint-field.jsx:67–74`, `frontend/components/admin/hosting-care/hosting-care-summary.jsx:44–50, hosting-care-table.jsx:164–166`
    - Fix: Show the expiry day the same way everywhere (UTC day, labelled UTC).
  - **c)** "Last automatic update" (Server → Settings → Updates) jumps by the zone difference after the server's time zone is changed; corrects itself on the next run.
    - Where: `OSS backend/app/Services/Server/Settings/UpdateSettings.php:156–200 (OSS)`, `frontend/components/servers/settings/updates-card.jsx:366–373`
    - Fix: OSS side (oss-api); Central: don't convert the `_human` age again. Low priority.
  - **d)** Fail2ban "banned since": one hour off across a daylight-saving change (US/EU zones only).
    - Where: `frontend/lib/servers/fail2ban.js:12–28`, `frontend/components/servers/panel/fail2ban/ban-times.jsx:13–26`
    - Fix: Needs an OSS `age_seconds` per ban (oss-api can add); until then accept.
  - **e)** Logs: when the server's time zone is unknown, the "last written" tooltip and the toolbar show different times for the same file.
    - Where: `frontend/lib/format/time-zone.js:23–35`, `frontend/components/applications/logs/log-sources.jsx:77–86, log-viewer.jsx:282–297`, `frontend/components/servers/logs/log-sources.jsx:139–149, log-viewer.jsx:251–262`
    - Fix: Use one fallback (UTC, labelled); say "timestamps as logged" for the raw lines.
  - **f)** Admin → Settings → Email schedule "your time" preview uses the browser zone, not the profile, and doesn't say when it is the next day.
    - Where: `frontend/components/admin/settings/email/setting-field.jsx:62,270,317,327–344`
    - Fix: Use the profile zone (`useTimeZone()`) and show the day + zone.
  - **g)** Blueprint "last applied" / application process dates: the year can be missing for one day around New Year.
    - Where: `frontend/components/blueprints/last-blueprint.jsx:21–35`, `frontend/components/applications/application-process.jsx:27–38`, `frontend/lib/applications/application-status.js:86–95`
    - Fix: Compare years in the profile zone, or always show the year.
  - **h)** Server → Settings → General: changing the server time zone has no confirm (OSS now has one).
    - Where: `frontend/components/servers/settings/general-card.jsx:160–177,247–258`
    - Fix: Confirm only when the zone changes: "Cron jobs and scheduled restarts on this server will run by the new clock. Backup and Disk Cleaner schedules keep running in UTC. Times in logs already written stay as they are. Change to {zone}?"
  - **i)** Updates → "Reboot at 02:00" (automatic reboot after security updates) doesn't say it is server time.
    - Where: `frontend/components/servers/settings/updates-card.jsx:218–242,304–310`
    - Fix: Add "Server time ({timezone})" next to it.
  - **j)** Cron jobs on narrow screens (cards): schedule and next run without the zone.
    - Where: `frontend/components/servers/panel/cronjobs/cronjobs.jsx:221–227,555–596,893–909`
    - Fix: Show the zone as the desktop column header does ("Next run · {timezone}").
  - **k)** Fail2ban ban start tooltip / permanent ban start / raw expiry: server time without a zone.
    - Where: `frontend/components/servers/panel/fail2ban/ban-times.jsx:16–26,44–52`, `frontend/components/servers/panel/fail2ban/fail2ban-bans.jsx:302–303,329–332`
    - Fix: Label "server time ({zone})".
  - **l)** Managed servers: power-off / deletion date notices don't say the dates are UTC days.
    - Where: `frontend/components/billing/managed-unpaid-notice.jsx:11–16,50–51,94–95`
    - Fix: Label the dates UTC.
  - **m)** Managed-server charges: the month is a UTC month but rows show the profile time, so a 31 Dec charge can show "1 Jan" under December.
    - Where: `backend/app/Http/Resources/Billing/ManagedServerChargeResource.php:30,44–45`, `frontend/components/billing/managed-charges.jsx:84–115,140–142,174–175`
    - Fix: Label the month "UTC".
  - **n)** Add-on pages: purchase/start dates vs expiry day can differ by one day between pages.
    - Where: `frontend/components/addons/addon-running-header.jsx:25–27,76–77`, `frontend/components/addons/addon-renew-details.jsx:20–47`, `frontend/components/addons/wp-toolkit/wp-toolkit-detail.jsx:111–113,199`, `frontend/components/addons/premium-care/premium-care-detail.jsx:79–92`, `frontend/components/addons/log-monitoring/log-monitoring-detail.jsx:114–115`, `frontend/components/addons/whitelabel/whitelabel-detail.jsx:96–98`
    - Fix: Show purchase times in the profile zone; label expiry days UTC everywhere.
  - **o)** Invoice / receipt PDF: the issued time has no zone.
    - Where: `frontend/lib/billing/receipt-pdf.js:19–56`, `frontend/components/billing/receipt-view.jsx:226–229,296`
    - Fix: Add the zone (e.g. "GMT+5:30") to "Issued".
  - **p)** Emails with dates only (add-on plans, managed servers, Log Monitoring, white-label) don't say UTC (English/UTC is by design).
    - Where: `backend/app/Notifications/Concerns/DescribesAddonPlan.php:30–44`, `backend/app/Notifications/Server/ManagedServersEmail.php:76–88`, `backend/lang/en/mail.php:52–56,122–134`, `backend/lang/en/servers.php:377–395`
    - Fix: Add "(UTC)" to deadline dates.
  - **q)** Disk cleaner schedule doesn't show its time (03:00 UTC) or zone.
    - Where: `frontend/components/servers/disk-cleaner/schedule-tile.jsx:28–42`, `frontend/components/servers/disk-cleaner/cleaner-schedule.jsx:253–266`
    - Fix: Show the existing `next_run_at` + `timezone`; no API change.
  - **r)** Log Monitoring reports: "Time / Last request" (as logged) and "collected" can be on different clocks without saying so.
    - Where: `frontend/components/applications/log-monitoring/report-views.jsx:332–349`, `frontend/components/applications/log-monitoring/log-monitoring-page.jsx:84–88`
    - Fix: Label "as logged".
  - How to check: set Account → Timezone to Asia/Kolkata (or America/New_York) on a server whose time zone is UTC, and the other way round (server Asia/Kolkata, profile UTC); every time on these pages should match the user's clock or be labelled.

---

## Fixed since 18 December (removed from the list)

- Tested live on 19 Dec: CB-8 (activity "Install"), CB-15 (Log Monitoring days saved in ~1 s), CB-21 (auto-recharge "$X or less"), CF-17 (card list updates), CF-27 (Docker empty states for view-only members), CF-28 ("Personal · owner"), CF-43 (wallet/auto-recharge amounts, fixed on sv-central), CF-46 (Indian default card no longer locks), CF-47 (Link vs Uploaded), CF-49 ("deactivated, files kept").
- Fixed in code (no safe way to trigger live): CB-11 (panel version refresh after update), CB-12 (managed dates on screen + e-mail), CB-14 (e-mail says power on again; screen part moved to CF-41), CB-17 (first e-mail at once), CB-18 (no early delete), CB-20 (no "failed" e-mail on cancel/skip), CB-22 (managed e-mail wording), CF-45 (bank box only for `requires_action`).
