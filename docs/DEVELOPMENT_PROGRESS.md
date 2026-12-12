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

## Open questions for the owner

- Node hosting for the app (Atlas is the database): a VPS (Hostinger VPS etc.), Render or Railway. Hostinger shared hosting cannot run it.
