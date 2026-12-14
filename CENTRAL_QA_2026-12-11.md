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

## Works well

- All pages load in all 8 languages, on desktop and on a phone, with no overflow.
- Sign-in, sign-up, forgot and reset password validate correctly; forgot password doesn't reveal whether an email exists.
- Fake cloud, Git and storage tokens are refused with clear messages; saved secrets stay hidden.
- An account can't open another organization's pages; protected pages need a login.
- Organizations, invites and roles work; admin lists, search, filters and pagination work.

_Not listed on purpose: admin user search by `#ID` (searches the database ID, as intended), Google/GitHub sign-in app names (set in the provider apps), Billing › Plans "coming soon" (not built yet), short 502s during frontend redeploys on the test server._
