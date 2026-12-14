# Central test report – 11 December 2026

Tested on the Central test site: the pages before login and inside Central (organizations, server forms, integrations, billing, admin), all 8 languages, desktop and phone.

✅ **Nothing serious found:** no data leaks, no way around permissions, no crashes or blank pages, no broken main flow.

Tick an item when it is fixed. 🟠 medium · 🟡 small · ⚪ cosmetic

## Backend · Jayshree / Vishal

- [x] **1. 🟠 Admin › Servers takes 16–26 seconds to load.** Every other admin page loads in 1–2 s; the time is spent on the server while building the page. _Checked 12 Dec: `GET /api/v1/admin/servers` answers in 0.45 s._
- [x] **2. 🟡 Storage "Save anyway" saves an account that failed its test.** Add a storage destination whose connection test fails → "Save anyway": it is saved and a "Cloud Storage Integrated" notification is sent, although it never passed a test. _Fixed 11 Dec (`c6522f63`): the test always runs before saving; a failed test saves nothing (422 `storage_test_failed`)._
- [ ] **3. 🟡 Two-factor switch turns 2FA on instantly.** Account › Security: one click enables email-code 2FA with no setup step, while the text says "set up an authenticator app and backup codes". Change the behaviour or the text. _Checked 12 Dec: not changed yet; one click still turns on email 2FA, and the text under it is the same._
- [ ] **4. ⚪ API token on an admin endpoint: wrong 403 wording.** An account API token is correctly blocked on admin endpoints, but the message says "The API token cannot change account settings" even for a read. _Checked 12 Dec: not changed yet; same message (`errors/account.api_token_not_allowed`, used by `AdminAccess`)._

## Frontend · Krishna / Mukesh / Bhavik

- [ ] **6. 🟠 Storage accounts page: React error #418.** After saving a destination, about half of the reloads of `/organizations/{id}/storage-accounts` log "Minified React error #418" (hydration mismatch); the page still works. Likely cause: the "Added … ago" text in `components/integrations/storage/storage-destination-row.jsx` (lines 61, 152) uses `useNow` without a shared `now` in `i18n/request.js`.
- [ ] **7. 🟡 No message after too many sign-in attempts.** After 5 wrong sign-ins in a minute the backend blocks correctly, but the page shows nothing. Show "Too many login attempts. Please try again in X seconds."
- [ ] **8. ⚪ Wallet form errors.** A wrong promo code's error stays visible next to the next form's error; "Minimum credit reminder" accepts `-5` and `abc` while typing and only complains on Save.
- [ ] **9. ⚪ Billing profile: empty postal code** shows the format message ("Use 3–15 letters…") instead of "required".
- [ ] **10. ⚪ "Connect a panel": sticky bar hides the error** at 1280×800 until you scroll.
- [ ] **11. ⚪ Unknown addresses don't return "not found".** `/robots.txt`, `/sitemap.xml`, `/favicon.ico` and similar return the 675 KB "Loading your workspace…" page with status 200 instead of 404. Cause (frontend, not nginx): `proxy.js` skips paths with a dot, so they reach `app/(app)/[...slug]/page.jsx`, which calls `notFound()`, but `loading.jsx` has already started streaming with status 200. Fix: add `public/robots.txt` and `public/favicon.ico`; for a real 404, decide unknown paths before the loading screen starts.
- [ ] **12. ⚪ Translations and phone taps.** The example email placeholder isn't localised in Japanese, Russian and Hindi; the screen-reader label "Notifications alt+T" stays English; small text links are 16–19 px tall on a phone (about 24 px is easier to tap).

### Found on a connected server (12 Dec)

Tested on a server installed through Central: server pages, Open panel, database, WordPress/PHP sites, server features, storage and every server screen. All worked; these are display items only.

- [ ] **13. 🟡 Control Panel screen: React error #418 on every load.** The "Last answered N seconds ago" text in `components/servers/control-panel/control-panel-view.jsx` (around line 122) uses `useNow()`, so server and browser render different times. Same cause as item 6: a shared `now` in `i18n/request.js` should fix both. The same missing `now` also logs a next-intl `ENVIRONMENT_FALLBACK` error in the SSL "Test run" dialog.
- [ ] **14. ⚪ Firewall list order.** The text says "in the order you added it", but the newest rule is first and the default rules show reversed (HTTPS, HTTP, SSH). Fix the order or the text.
- [ ] **15. ⚪ Database users list is late after a delete.** After "User deleted", the user and the tab count stay for 3–5 s. Remove the row at once, or refresh when the delete succeeds.
- [ ] **16. ⚪ Database size "0 B".** A WordPress site's page showed its database as "0 B" while the API said 768 KB (seen once, 4 minutes after install); probably shown before the size arrived.
- [ ] **17. ⚪ Small display gaps.** Dashboard "Right now" Network/Disk charts show "Waiting for samples…" for the first ~35 s; during the first seconds of a database engine install the page shows "Installing: …" with no step name although the API has it; the Control Panel note "Each open is recorded in the activity log" should say it's the organization's activity log (the server's own Activity Log screen doesn't list these opens).

## Works well

- All pages load in all 8 languages, on desktop and on a phone, with no overflow.
- Sign-in, sign-up, forgot and reset password validate correctly; forgot password doesn't reveal whether an email exists.
- Fake cloud, Git and storage tokens are refused with clear messages; saved secrets stay hidden.
- An account can't open another organization's pages; protected pages need a login.
- Organizations, invites and roles work; admin lists, search, filters and pagination work.

_Not listed on purpose: admin user search by `#ID` (searches the database ID, as intended), Google/GitHub sign-in app names (set in the provider apps), Billing › Plans "coming soon" (not built yet), short 502s during frontend redeploys on the test server._
