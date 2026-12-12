# GLGS — MERN rebuild progress

Statuses: NOT_STARTED · IN_PROGRESS · BLOCKED · REVIEW · DONE

## Owner decisions (recorded so nobody undoes them)

| Date    | Decision                                                                                                                                                                                                                                                                                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12 | Rebuild on MERN (React + Vite + Redux Toolkit, Express MVC + services, MongoDB replica set, own JWT). Old app keeps running until cutover.                                                                                                                                                                                                                                     |
| 2026-12 | **Kept from the old app (blueprint said remove — owner said no):** separate owner / staff / CA logins; Users screen; delete of bills and payments (type DELETE, audit copy kept); editing a bill after its date (`bill.edit_days` = 0 means any day; owner can set a limit); staff-wise report.                                                                                |
| 2026-12 | **Added from the blueprint:** dashboard date range + drill-down, one payment split across bills with reference (UTR/cheque), quotation status (open/accepted/rejected), rate note + reason for a >10 % jump, party notes/archive, stock movement history + camera QR, audit filters, idempotency keys, maintenance mode, backup alerts, password recovery (owner reset + CLI). |
| 2026-12 | Money in paise, weight in mg, purity in basis points, dates as IST `YYYY-MM-DD` — same as the old app, so calculations match to the paisa.                                                                                                                                                                                                                                     |

## Phases

| #   | Phase                                                                                 | Status      | Notes                                      |
| --- | ------------------------------------------------------------------------------------- | ----------- | ------------------------------------------ |
| 1   | Server scaffold, config, models                                                       | DONE        | `server/`                                  |
| 2   | Auth: JWT 15 min + rotating refresh cookie, TOTP 2FA, lockout, roles, users           | DONE        | tests: `server/test/auth.test.js`          |
| 3   | Settings, rates, parties, calc port                                                   | DONE        | `src/utils/calc.js` = old `shared/calc.js` |
| 4   | Billing: invoice, quotation, purchase voucher, return/credit note, edit/cancel/delete | DONE        |                                            |
| 5   | Khata: payments + allocation, udhaar, advances, girvi, karigar, stock, import         | DONE        |                                            |
| 6   | Reports (15), dashboard, search, AI drafts, backup/restore, audit                     | DONE        | 39/39 server tests pass                    |
| 7   | React client (design system, all screens, print)                                      | DONE        | `client/`; build in CI; smoke test below   |
| 8   | MySQL → Mongo migration, deploy guide, e2e, CI                                        | IN_PROGRESS | CI runs server tests + client build        |

## Phase 7 notes (React client)

- Same look as the old app: `client/src/styles/style.css` is the old CSS unchanged; icons are `/icons.svg#i-NAME`.
- Pages (lazy-loaded): dashboard, rates, bill / quotation / purchase forms and views, credit note, parties, udhaar + grahak profile, advances, girvi, stock + labels (camera QR), karigar, reports (15, CSV), search, import, settings (incl. `bill.edit_days`, `girvi.allow_new`, security, maintenance), users, audit (filters), AI munim, backup, account (2FA, password).
- Filters live in the address (`?from=&to=&q=`), so Back and saved links keep them.
- Smoke test run 2026-12-12 (Playwright, in-memory Mongo replica set, built client served by the server): owner setup → forced 2FA → backup codes → all 28 screens open without a script error; rate save, bill with part payment (₹1,23,600 total, ₹50,000 cash → ₹73,600 udhaar), jama ₹20,000 allocated to that bill (→ ₹53,600), karigar issue 20 g @ 99.5 % (→ 19.900 g fine), settings save, user create, bills report + CSV download, backup now, top search.
- Bugs found by that test and fixed: 2FA backup codes were skipped on first login (app moved on before showing them); the 2FA button crashed (form data read from a button).

## Open questions for the owner

- Hosting: MongoDB Atlas (free/shared tier) + a Node host, or one VPS with Docker. Hostinger shared hosting cannot run MongoDB.
- Move old MySQL data into Mongo at cutover? (script planned: `npm run migrate-mysql`)
- Branch `ccr-0a7a2573-gghbp8` older commits (Clerk login fix, R2/B2 backup, CSP, CI) — merge to main?
