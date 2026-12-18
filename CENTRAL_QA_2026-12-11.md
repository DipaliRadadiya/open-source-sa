# ServerAvatar v8 – open issues (Central + OSS panel)

Last checked: **18 December 2026**, against the code and the test site. Only issues that are still open are listed.

🔴 must fix before launch · 🟠 medium · 🟡 small · ⚪ cosmetic

| Team | Who | Open |
|---|---|---|
| Central backend | Jayshree / Vishal | 🔴 CB-16, CB-17, CB-18, CB-19 · CB-8, CB-10, CB-11, CB-12, CB-13, CB-14, CB-15, CB-20, CB-21, CB-22, CB-23, CB-24, CB-25, CB-26, CB-27, CB-28, CB-29, CB-30 |
| Central frontend | Krishna / Mukesh / Bhavik | 🔴 CF-44 · CF-17, CF-24, CF-27, CF-28, CF-40, CF-41, CF-42, CF-43, CF-45, CF-46, CF-47, CF-48, CF-49, CF-50, CF-51, CF-52, CF-53, CF-54, CF-55, CF-56, CF-57, CF-58, CF-59, CF-60, CF-61, CF-62, CF-63, CF-64 |
| OSS panel | Dipali / Krishna | — none |

---

## Central backend · Jayshree / Vishal

### 🔴 Must fix before launch: managed servers out of credit

- [ ] **CB-16. 🔴 A managed server can be deleted after the customer has paid.**
  - What happens: the daily job (`managed:negative-balance`, 06:00 UTC) loads the unpaid servers once, then handles them one by one with provider calls in between. It never checks the credits again, so if the customer adds credits while it runs, the next servers are still powered off or deleted. The data cannot be restored.
  - Where: `app/Actions/Server/RunManagedNegativeBalance.php` (`execute()` loop); `app/Actions/Server/DeleteUnpaidManagedServer.php` (provider delete before the DB lock, no credit check).
  - Fix: right before each power-off or delete, read the owner's paid credits and this server's dates again from the database. If credits are above 0 or the dates were cleared, skip the server and clear its countdown.

- [ ] **CB-17. 🔴 The first "credits ran out" e-mail can be missed.**
  - What happens: the countdown can start at any hour (the hourly charge starts it), but e-mails go out only at 06:00 and only when `days since start % managed_reminder_every_days == 0`. Credits that run out after 06:00 get no e-mail that day, and with the default of 2, none the next day either. The first e-mail can be the "powered off" one.
  - Where: `app/Actions/Server/SyncManagedNegativeBalance.php` (starts the countdown, sends nothing); `RunManagedNegativeBalance.php` `email()` (`% $every`); `routes/console.php:60`.
  - Fix: send the first e-mail ("Your credits ran out, add credits by {date}") at once when the countdown starts. Store `last_reminder_sent_at` and count the next reminder from it.

- [ ] **CB-18. 🔴 Empty servers are deleted at once, but the e-mail says "powered off first".**
  - What happens: on the expiry date a server whose panel reports no sites and no databases is deleted instead of powered off (`RunManagedNegativeBalance.php:60`). The e-mails say "powered off on {date}, after that deleted" (`lang/en/servers.php`, `managed_credits.next.reminder_due` / `reminder_expire`). The customer thinks there is time; the server, and any files on it, is gone.
  - Fix (pick one): **a) recommended:** treat every server the same, power off on the expiry date and delete on the deletion date (remove the early delete); b) keep it and say so in the e-mail ("Servers with no sites or databases are deleted on {date}").

- [ ] **CB-19. 🔴 With several servers, only the "deleted" e-mail is sent.**
  - What happens: `email()` in `RunManagedNegativeBalance.php` sends "deleted" and returns. If the same run deletes one server and powers off another, the customer never hears that the second is off or when it will be deleted. The reminder also uses one date and one stage for all servers.
  - Fix: send the "deleted" e-mail for the deleted servers **and** the "powered off" e-mail for the others (or one e-mail with both sections), each server with its own date.

### Other open items

- [ ] **CB-8. ⚪ Activity log: "Started installing Node.js …" shows Action "Create".**
  - Where: `app/Support/Activity/ActivityEvents.php:274` maps `node.install_started` to `['nodejs', 'create']`.
  - Fix: give it its own action (e.g. "Install").

- [ ] **CB-10. ⚪ A new server fails at the last install step when its IP was used by another account's old server.**
  - What happens: the install finishes on the box, then Central shows "This server is already connected to ServerAvatar". The user can't see or remove the old record that blocks it.
  - Where: `app/Actions/Server/CompleteServerInstall.php:166–177` — any other Ready server with the same IP blocks.
  - Note: a fix exists on the `cards` branch (older records at the same address are replaced); it is not on `main` yet.
  - Fix: bring the `cards` fix to `main` (commits `3246f2d9`, `7410ce7a`, `3532dc97`, `29547065`). The new install has just proved it controls the box (it reported from that IP with its own one-time token), so the older Ready record at the same IP is marked replaced/disconnected instead of blocking. The old owner keeps the record in their history as "Disconnected: this address now belongs to another server".

- [ ] **CB-11. 🟡 After a panel update, Central shows the old panel version for 2–3 minutes.**
  - What happens: the update card shows the new version, but the server list, admin server list and server info keep the old one until the background refresh runs.
  - Where: `RefreshServerInfo` is only run by its scheduled command; the update flow never calls it.
  - Fix: when the update reports success, refresh that server's info right away.

- [ ] **CB-12. 🟠 Managed servers out of credit: the customer is told only by e-mail.**
  - What happens: Central sets power-off and delete dates, but only sends an e-mail (`app/Notifications/Server/ManagedServersEmail.php`); no page shows the dates. The e-mail says "add credits by the due date to keep them running", but servers keep running until a later date.
  - Fix: send the dates to the frontend (screen part: CF-41) and make the e-mail match the real dates.

- [ ] **CB-14. ⚪ The "managed servers were powered off" e-mail doesn't say the user must power them on again.**
  - What happens: after credits run out, servers are powered off and stay off even after credits are added; the user has to turn them on from the server page. The e-mail only says "Add credits to keep them" (`lang/en/servers.php`, `managed_credits.powered_off` and `next.powered_off`), so a user can add credits and wait for sites that never come back.
  - Fix: add a line like "After adding credits, power your servers on again from the server page." (and the same in the on-screen notice, CF-41).

- [ ] **CB-15. 🟡 Log Monitoring "Statistics kept": changing the days takes about 3½ minutes.**
  - What happens: changing 7 → 14 days reinstalls the whole program (download, check, install, restart). The screen shows only "Reinstalling…" for about 3½ minutes, so the user thinks it is stuck.
  - Where: `app/Services/LogMonitoring/LogMonitoringInstallations.php:73` (`changeRetention` starts a full install).
  - Fix: the OSS panel now has a fast call: `PUT /api/central/addons/log-monitoring-suite/retention` with `{"retention_days": 14}` (7, 14 or 30). It answers in about a second: `200 {"status":"success","retention_days":14}`. No reinstall, and the statistics are kept. Errors: `404 addon_not_installed`, `409 addon_busy`, `500 addon_settings_failed` (old setting put back). Details in the panel's `API_REFERENCE.md`.
  - For an older panel without this call (it answers `404` with no `code`), keep today's reinstall.

- [ ] **CB-13. ⚪ Discount code errors don't say what is wrong.** _(billing, `cards` branch)_
  - Still open: an already-used code, and a credit code the account can't use, get only the general "not available" / "cannot be used" message.
  - Fix: a clear message for each case.

- [ ] **CB-20. 🟡 "Auto-recharge failed" e-mail when the customer cancelled it, or it was skipped.**
  - Where: `app/Actions/Billing/RecordAutoRechargeOutcome.php:31–54`, `CancelAutoRechargePayment.php`; a cancel by the user, or a skip because they topped up by hand, is sent as `auto_failed`.
  - Fix: send nothing for a cancel/skip, or a short "Auto-recharge payment cancelled" e-mail.

- [ ] **CB-21. 🟡 Auto-recharge texts say "falls below $X", but the card is charged at "$X or less".**
  - Where: `lang/en/billing.php` (auto-recharge lines), `lang/en/activity.php:263`; the rule is in `ClaimAutoRechargeCycle.php`.
  - Fix: say "when your credits are $X or less" (or change the rule to strictly below).

- [ ] **CB-22. 🟡 Managed e-mail says servers "can't be charged", but charging continues while they are off.**
  - Where: `lang/en/servers.php` `managed_credits.reminder.intro_due`; `ChargeManagedServer.php` keeps charging into debt.
  - Fix: e.g. "Your paid credits ran out. Charges continue and are taken from your next top-up. Add credits so your balance is above zero by {date}."

- [ ] **CB-23. 🟡 "Powered off" e-mail when the power-off failed.**
  - Where: `RunManagedNegativeBalance.php:71–74` (provider error → server waits as `expired`), `:113–122` (reminder then says "are powered off").
  - Fix: only say "powered off" when it really succeeded; retry the failed ones on the next run.

- [ ] **CB-24. 🟠 WP Toolkit says WordPress cron "runs every 5 minutes" when the server job is paused.**
  - What happens: turning WP-Cron off in WP Toolkit creates the server cron job `wptoolkit-wp-cron-{app id}` (every 5 minutes). If that job is later paused on the Cron Jobs page, WP Toolkit still says a job runs every five minutes, but nothing runs: scheduled posts, e-mails and plugin tasks stop.
  - Where: `app/Actions/WpToolkit/RunWpToolkitCommand.php:106–150` (`serverCron()` creates/removes the job but its `active` state is never read back); frontend `components/applications/wp-toolkit/security-card.jsx:15` (text).
  - Fix: when showing the cron status, read the job's `active` flag from the panel's cron list and show "Paused: WordPress scheduled tasks are not running" with a "Turn on" button; turning WP-Cron off again should re-activate a paused job instead of leaving it.

- [ ] **CB-25. 🟡 When an add-on can't check its licence, Central shows a general or wrong error.**
  - What happens: if the server can't reach Central for the add-on licence check (network, Central busy), the panel now answers `503` with code `addon_licence_unavailable` and the message "WP Toolkit couldn't confirm its licence right now. Try again in a minute." (OSS `13df31366`, add-on builds WP Toolkit `8.0.1-test+558c6a5.p1`, Log Monitoring `1.0.1-test+66c1aaf.p1`). Central hides that message: WP Toolkit shows "The server panel returned an error. Please try again.", and Log Monitoring shows "Couldn't reach the server, so Log Monitoring can't be shown right now", which is wrong: the server is reachable, only its licence check is not. Tested live 18 Dec.
  - Where: `app/Services/Server/OssClient.php:517–538` drops the panel's code and message for every 5xx answer (returns `502 oss_error`); the WP Toolkit and Log Monitoring pages then show their generic texts.
  - Fix: when the panel's code is `addon_licence_unavailable`, pass its message through (e.g. `503 addon_licence_unavailable`) and show it on both pages with a "Try again" button. Keep "no licence / expired" (`addon_licence_required`) as it is today.

- [ ] **CB-26. 🟠 A referred user gets the $10 sign-up credit before verifying their email, and can spend it.**
  - What happens: signing up through a referral link adds $10 free credit at sign-up, before the email is verified. Tested live 18 Dec: an account with a never-verified email got the $10 and spent $9 of it at once. Anyone can create many fake accounts through one referral link, each with $10 to spend.
  - Where: `app/Actions/Auth/RegisterUser.php` calls `app/Actions/Referral/ApplySignupReferral.php::apply()` at sign-up (lines 62–66 add the credit).
  - Fix: keep creating the referral row at sign-up, but add the $10 only when the email is verified (on the "email verified" event). Google/GitHub sign-ups are already verified, so they can stay as they are.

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

- [ ] **CF-44. 🔴 Auto-recharge "Confirm payment" (bank OTP / 3-D Secure) doesn't work, and the e-mail link needs 3 pages.**
  - What happens: when the bank asks to confirm an automatic charge, Stripe returns `requires_payment_method` + `authentication_required`. The button calls `stripe.handleNextAction()`, which can't complete that case, so the customer sees "The payment couldn't be confirmed.", no credits are added, and CB-16…CB-19 follow. The e-mail button "Authenticate payment" opens `/verify-transaction/{id}`, whose "Confirm payment" is only a link to `/billing/auto-recharge`, where the customer clicks "Confirm payment" again.
  - Where: `components/billing/auto-recharge-form.jsx` (`PendingPayment`, `handleNextAction` ≈ line 500); `components/billing/payment-status.jsx` (≈ line 480, `requires_action` for `auto_recharge`); backend `StripeCardClient.php` (returns the secret for that case).
  - Fix: in that case call `stripe.confirmCardPayment(clientSecret, { payment_method: <saved card id> })` (opens the bank popup). On `/verify-transaction/{id}` make "Confirm payment" do this directly (one click from the e-mail) and show "Paid, credits added" afterwards. Credits still added once by the backend.
  - Test: Stripe test card `4000 0027 6000 3184`.

### Other open items

- [ ] **CF-17. 🟡 Billing: after "Card added.", the card list still shows "No saved cards" for several seconds.**
  - Where: `add-card-dialog.jsx:148–154`.
  - Fix: refresh the list (or add the card) as soon as saving succeeds.

- [ ] **CF-24. ⚪ Server SSH keys panel: "Add" is disabled with no reason when the server has no system users.**
  - Where: `server-ssh-keys-sheet.jsx:192, 246`.
  - Fix: say "Create a system user first" with a link (the SSH keys page already does).

- [ ] **CF-27. ⚪ Docker empty states tell a view-only member to create things.**
  - Where: `docker-resources.jsx:169, 255`, `docker-databases.jsx:133`.
  - Fix: show the "Create one…" text only to members who can manage.

- [ ] **CF-28. ⚪ A joined organization still shows the owner's default name "Personal" in two places.**
  - Where: `dashboard-greeting.jsx:17`, `organization-members.jsx:51`.
  - Fix: use "Personal · <owner name>", as the switcher now does.

- [ ] **CF-40. ⚪ Admin discount codes: expired or used-up codes still show "Active".** _(billing, `cards` branch)_
  - Where: `plan-discount-codes.jsx` (badge uses the status only). The button says "Pause code" but its dialog says "It cannot be turned on again".
  - Fix: show "Expired" / "Used up"; call the button "Stop code".

- [ ] **CF-41. 🟠 Managed servers out of credit: show the power-off and delete dates on screen** (wallet / server page), using the dates from CB-12.
  - Fix: one warning banner on the Wallet page, the server list and each affected server page, e.g. "Your credits ran out. Add credits by {due date}, or these servers are powered off on {expire date} and deleted on {deletion date}." with an **Add credits** button. After power-off: "Powered off, deleted on {deletion date}. After adding credits, power the server on again." (same text as CB-14). Dates shown in the account's time zone.

- [ ] **CF-42. 🟡 "Add a server" form shows even when the plan's server limit is reached.**
  - What happens: the full form is shown; the limit message comes only after submit.
  - Fix: show the limit and a "View plans" button before the form.

- [ ] **CF-43. ⚪ Wallet and payment display.**
  - The auto-recharge switch's label for screen readers always says "Turn auto-recharge on" (`auto-recharge-form.jsx:258`). Fix: the label follows the state ("Turn auto-recharge off" when it is on).
  - Invalid top-up amounts ("-5", "1e3") get the wrong error ("at most 2 decimal places"); the auto-recharge amount error is generic. Give a clear error.
  - The add-card dialog shows a Stripe error twice (`add-card-dialog.jsx:279, 372–375`). Show it once.

- [ ] **CF-45. 🟡 "Your bank needs to confirm a payment" is shown while nothing is needed.**
  - What happens: the yellow box shows for every auto-recharge payment in progress, not only when the bank asks.
  - Where: `auto-recharge-form.jsx:223`; backend `GetAutoRechargeSettings.php:56–59` and `AutoRechargeSettingsResource.php` send no payment status.
  - Fix: backend sends the payment status; show the box only for `requires_action`, otherwise "Payment in progress…".

- [ ] **CF-46. 🟡 A card issued in India as the default can lock a non-Indian customer out.**
  - What happens: the card list says "Can't be used for auto-recharge", but it can still be made the default; the customer can then get stuck unable to change cards or turn auto-recharge off.
  - Where: `saved-cards.jsx:362–425`; backend `SetDefaultSavedCard.php`.
  - Fix: always allow turning auto-recharge off and changing the card, whatever the default card is.

- [ ] **CF-47. 🟡 WordPress blueprint list calls a theme/plugin added by link "Uploaded".**
  - What happens: in a blueprint's details ("+2 more"), an item added by HTTPS link and an uploaded .zip both show "Uploaded". The editor shows them correctly.
  - Where: `components/blueprints/blueprint-preview.jsx:41–48, 67–74` sets `own: true` for both and drops `link_source`; `components/blueprints/blueprint-list.jsx:160` shows the same badge.
  - Fix: keep the source and show "Link" for links, "Uploaded" for .zip files.

- [ ] **CF-48. 🟡 WP Toolkit shows "Also rewrite .htaccess" on Nginx servers.**
  - What happens: the "Flush permalinks" option is offered on every server, but only Apache reads `.htaccess`; on Nginx it does nothing (tested: no file before or after).
  - Where: `components/applications/wp-toolkit/upkeep-card.jsx:149–157`, `messages/en.json` (the `.htaccess` option text).
  - Fix: show the option only when the server's web server is Apache.

- [ ] **CF-49. 🟡 WP Toolkit says "Plugin deleted" when "Keep files" was ticked.**
  - What happens: deleting a plugin with "Keep files" only deactivates it (correct), but the message says "Akismet deleted." and the plugin is still in the list.
  - Where: `components/applications/wp-toolkit/items-tab.jsx:258–265` and its `messages/en.json` text.
  - Fix: with "Keep files", say "Akismet deactivated, files kept."

- [ ] **CF-50. 🟡 Refer & Earn page doesn't say when the reward arrives or what kind of credit it is.**
  - What happens: the page says "You get $10.00 in credits". It doesn't say it is free credit, or that it is added by a daily check (02:30 UTC) after the friend pays $10. When a friend has already paid, the referrer sees nothing pending.
  - Where: the frontend referral page texts (all 8 languages); the backend already returns `waiting_reason` and the next check time.
  - Fix: "You get $10.00 in free credits within a day after they pay $10.00 or more", and show "1 reward pending, added on {date}" when a friend has paid.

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
  - What happens: the change now happens in place in about 1.5 s (CB-15 done), but the screen still says "Saving reinstalls Log Monitoring… Needs 5 GB free", and no success message appears (the `keepDone` toast only runs after a busy install).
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
