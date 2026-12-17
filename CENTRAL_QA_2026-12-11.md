# ServerAvatar v8 – open issues (Central + OSS panel)

Last checked: **17 December 2026**, against the code and the test site. Only issues that are still open are listed.

🟠 medium · 🟡 small · ⚪ cosmetic

| Team | Who | Open |
|---|---|---|
| Central backend | Jayshree / Vishal | CB-8, CB-10, CB-11, CB-12, CB-13, CB-14, CB-15 |
| Central frontend | Krishna / Mukesh / Bhavik | CF-17, CF-24, CF-27, CF-28, CF-40, CF-41, CF-42, CF-43 |
| OSS panel | Dipali / Krishna | — none |

---

## Central backend · Jayshree / Vishal

- [ ] **CB-8. ⚪ Activity log: "Started installing Node.js …" shows Action "Create".**
  - Where: `app/Support/Activity/ActivityEvents.php:274` maps `node.install_started` to `['nodejs', 'create']`.
  - Fix: give it its own action (e.g. "Install").

- [ ] **CB-10. ⚪ A new server fails at the last install step when its IP was used by another account's old server.**
  - What happens: the install finishes on the box, then Central shows "This server is already connected to ServerAvatar". The user can't see or remove the old record that blocks it.
  - Where: `app/Actions/Server/CompleteServerInstall.php:166–177` — any other Ready server with the same IP blocks.
  - Note: a fix exists on the `cards` branch (older records at the same address are replaced); it is not on `main` yet.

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

---

## Central frontend · Krishna / Mukesh / Bhavik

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

- [ ] **CF-42. 🟡 "Add a server" form shows even when the plan's server limit is reached.**
  - What happens: the full form is shown; the limit message comes only after submit.
  - Fix: show the limit and a "View plans" button before the form.

- [ ] **CF-43. ⚪ Wallet and payment display.**
  - The auto-recharge switch's label for screen readers always says "Turn auto-recharge on" (`auto-recharge-form.jsx:258`).
  - Invalid top-up amounts ("-5", "1e3") get the wrong error ("at most 2 decimal places"); the auto-recharge amount error is generic. Give a clear error.
  - The add-card dialog shows a Stripe error twice (`add-card-dialog.jsx:279, 372–375`). Show it once.
