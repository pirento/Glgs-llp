# GLGS — MERN rebuild progress

Statuses: NOT_STARTED · IN_PROGRESS · BLOCKED · REVIEW · DONE

## Owner decisions (recorded so nobody undoes them)

| Date    | Decision                                                                                                                                                                                                                                                                                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12 | Rebuild on MERN (React + Vite + Redux Toolkit, Express MVC + services, MongoDB replica set, own JWT). Old app keeps running until cutover.                                                                                                                                                                                                                                     |
| 2026-12 | **Kept from the old app (blueprint said remove — owner said no):** separate owner / staff / CA logins; Users screen; delete of bills and payments (type DELETE, audit copy kept); editing a bill after its date (`bill.edit_days` = 0 means any day; owner can set a limit); staff-wise report.                                                                                |
| 2026-12 | **Added from the blueprint:** dashboard date range + drill-down, one payment split across bills with reference (UTR/cheque), quotation status (open/accepted/rejected), rate note + reason for a >10 % jump, party notes/archive, stock movement history + camera QR, audit filters, idempotency keys, maintenance mode, backup alerts, password recovery (owner reset + CLI). |
| 2026-12 | Money in paise, weight in mg, purity in basis points, dates as IST `YYYY-MM-DD` — same as the old app, so calculations match to the paisa.                                                                                                                                                                                                                                     |
| 2026-12 | Database: **MongoDB Atlas**. No old data to move — the shop starts fresh on the new app (`migrate-mysql` stays only in case it is ever needed). Node hosting: still to decide. Branch merged to `main` via PR.                                                                                                                                                                 |

## Phases

| #   | Phase                                                                                 | Status | Notes                                      |
| --- | ------------------------------------------------------------------------------------- | ------ | ------------------------------------------ |
| 1   | Server scaffold, config, models                                                       | DONE   | `server/`                                  |
| 2   | Auth: JWT 15 min + rotating refresh cookie, TOTP 2FA, lockout, roles, users           | DONE   | tests: `server/test/auth.test.js`          |
| 3   | Settings, rates, parties, calc port                                                   | DONE   | `src/utils/calc.js` = old `shared/calc.js` |
| 4   | Billing: invoice, quotation, purchase voucher, return/credit note, edit/cancel/delete | DONE   |                                            |
| 5   | Khata: payments + allocation, udhaar, advances, girvi, karigar, stock, import         | DONE   |                                            |
| 6   | Reports (15), dashboard, search, AI drafts, backup/restore, audit                     | DONE   | 39/39 server tests pass                    |
| 7   | React client (design system, all screens, print)                                      | DONE   | `client/`; build in CI; smoke test below   |
| 8   | MySQL → Mongo migration, deploy guide, e2e, CI                                        | DONE   | see Phase 8 notes                          |
| 9   | Blueprint gap check and fixes                                                         | DONE   | see Phase 9 notes; 46/46 server, e2e 11/11 |
| 10  | Part return + email password reset                                                    | DONE   | see Phase 10 notes                         |

## Phase 7 notes (React client)

- Same look as the old app: `client/src/styles/style.css` is the old CSS unchanged; icons are `/icons.svg#i-NAME`.
- Pages (lazy-loaded): dashboard, rates, bill / quotation / purchase forms and views, credit note, parties, udhaar + grahak profile, advances, girvi, stock + labels (camera QR), karigar, reports (15, CSV), search, import, settings (incl. `bill.edit_days`, `girvi.allow_new`, security, maintenance), users, audit (filters), AI munim, backup, account (2FA, password).
- Filters live in the address (`?from=&to=&q=`), so Back and saved links keep them.
- Smoke test run 2026-12-12 (Playwright, in-memory Mongo replica set, built client served by the server): owner setup → forced 2FA → backup codes → all 28 screens open without a script error; rate save, bill with part payment (₹1,23,600 total, ₹50,000 cash → ₹73,600 udhaar), jama ₹20,000 allocated to that bill (→ ₹53,600), karigar issue 20 g @ 99.5 % (→ 19.900 g fine), settings save, user create, bills report + CSV download, backup now, top search.
- Bugs found by that test and fixed: 2FA backup codes were skipped on first login (app moved on before showing them); the 2FA button crashed (form data read from a button).

## Phase 8 notes

- `server/src/services/mysqlMigration.js` + `npm run migrate-mysql`: copies all 21 old tables, keeps every link (new ObjectIds made up front), works out each payment's `source` (bill / khata / purchase / return / advance / girvi / karigar), turns old khata payments against a bill into allocations, and prints MySQL vs MongoDB totals (counts, bill total, payments, khata balance, girvi, stock, karigar, advances). Refuses a database that already has business data. Old users come over with an unusable password: reset them after the move.
- Tested with `server/test/migrate.test.js` (fake MySQL rows → open bill and udhaar balance match). **Not yet run against the real MySQL database** — do a dry run on a copy before cutover day.
- `client/e2e/smoke.mjs` (`npm run e2e` in `client/`): in-memory MongoDB + real server + browser; runs in CI.
- Docs: `DEPLOYMENT_GUIDE.md`, `API_DOCUMENTATION.md`, `DATABASE_SCHEMA.md`, `FINANCIAL_CALCULATIONS.md`; README points to them.

## Phase 9 notes (blueprint gap check)

Checked every blueprint section against the app (`docs/PRODUCT_DEVELOPMENT_BLUEPRINT.md` has the map and the owner's deviations). Built what was missing:

- Bills, credit notes and kharid vouchers keep a snapshot of shop / bank / GST / terms at save time, so changing Settings later never changes an old print.
- Quotation: a rejected or expired one converts only when the owner ticks "phir bhi bill banao" (409 `quote_closed` otherwise; audit notes the override). Convert panel shows quotation rate vs today's rate per line.
- Bill register: filters for payment mode and metal; search also finds an exact rupee total.
- Stock edit needs a reason; the audit keeps before / after values.
- Payments register page (`/payments`) and Day book in the menu.
- Bill form: camera QR scan of the stock label fills a line (HUID, weight, purity).
- Party statement: date range with opening balance.
- Dashboard alerts: pieces on approval over 7 days; karigar holding metal with no entry for 30 days.
- Request ID on every answer (`X-Request-Id`, also in error JSON and server error logs).
- Restore CLI makes a backup of today's data before restoring (and does not prune old backups then).
- Import batch keeps the CSV file name; offline banner when the internet drops.
- Tests: server 46/46 (new: quotation override, settings snapshot, register filters, stock edit reason); e2e 11/11 (new: payments register, quotation → bill with rate comparison).

## Phase 10 notes (owner asked: email + part return)

- **Part return:** Wapsi panel lists the bill's lines; tick what came back. Each return gets its own GST credit note (taxable = those lines, GST at the bill's rate, whole rupees); the last return takes the exact remainder so all credit notes add up to the bill. Those HUID pieces go back to stock. Money back is limited to what the customer has put in and not yet got back; the rest stays in the khata and first lowers that bill's udhaar. A bill with any credit note can no longer be edited, cancelled or deleted.
- **Email:** any SMTP service through `SMTP_URL` + `MAIL_FROM` (+ `APP_URL` for the link). Login page shows "Password bhool gaye?" only when set up. Link valid 30 minutes, once; every old login of that user ends; 2FA is still asked. Owner reset in Users and `npm run reset-password` stay as fallback.
- Fixed on the way: the server never read `server/.env` (deploy guide said to fill it). It now loads it at start (`process.loadEnvFile`; shell values win; Node 20.12+).
- Tests: server 48/48 (part return, forgot/reset); e2e 13/13 (part return screen, forgot / reset screens).

## Deploy notes (Hostinger Business hosting)

- Live site: `https://pirento-blank.online` (was the temporary `full-lightcoral-opossum-36.hostingersite.com`; Node 22, build script `build`, entry `server/src/server.js`, auto-deploy on push to `main`). The other site on the account belongs to another project; leave it alone.
- Hostinger's loader `require()`s the entry file, so `server/src/server.js` must have no top-level `await` (it failed with `ERR_REQUIRE_ASYNC_MODULE`). Startup now runs in `connectDb().then(...)`.
- The app reads only `MONGODB_URI` (user and password inside it, database `/glgs`); separate `MONGODB_USERNAME` / `MONGODB_PASSWORD` are not used. Production also needs `JWT_SECRET` (32+ chars) and `SETUP_KEY`.

## Open questions for the owner

- Installable PWA, printer + scanner models (see blueprint map).
- Set `APP_URL=https://pirento-blank.online` in hPanel before turning on password-reset email (`SMTP_URL`).
