# GLGS API (MERN server) — `/api/v1`

Every reply is JSON:

- success: `{ "success": true, "data": …, "meta"?: { total, … } }`
- error: `{ "success": false, "error": { "message": "Hinglish text for the user", "request_id": "…", "code": "…", "details"?: … } }`

Every answer carries an `X-Request-Id` header (a caller may send its own, 8–64 letters/digits/-/_). Server error logs carry the same `request_id`, so a problem the shop reports can be found.

Units everywhere: **money = integer paise**, **weight = integer milligram**, **purity/percent = basis points** (1 % = 100), dates = India date `YYYY-MM-DD`.
Inputs typed by people (amounts, weights) may be sent as text like `"1,250.50"` or `"10.250"`; the server converts them.

## Login and access

| Step     | Call                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| First    | `GET /auth/status` → `{ setup_needed, require_2fa, setup_key_needed }`                                                |
| Setup    | `POST /auth/setup { name, email, password, setup_key? }` (only while no user exists)                                  |
| Login    | `POST /auth/login { login, password }` → `{ access_token, user }` or `{ mfa_token }`                                  |
| 2FA code | `POST /auth/login/2fa { mfa_token, code \| backup_code }`                                                             |
| Use      | header `Authorization: Bearer <access_token>` (15 min)                                                                |
| Renew    | `POST /auth/refresh` — uses the httpOnly cookie `glgs_rt` (path `/api/v1/auth`), rotated on every use                 |
| End      | `POST /auth/logout`                                                                                                   |
| Self     | `GET /auth/me`, `POST /auth/password { current, password }`, `POST /auth/2fa/setup`, `POST /auth/2fa/enable { code }` |

Gate codes: 403 `mfa_required` (set up 2FA first), 403 `password_change_required`, 403 `read_only` (CA can only GET), 503 `maintenance` (only the owner can use the app).
`owner` column below = owner only. Staff can do the rest; CA can only read.
Every `POST` may carry `Idempotency-Key: <uuid>` (the React app always sends one): the same key never saves twice.
Login, setup and 2FA are rate limited (`rate_limited`, 429).

## Routes

| Method | Path                       | Who   | Notes                                                                                                                                               |
| ------ | -------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | /health                    | all   | no login; checks MongoDB                                                                                                                            |
| GET    | /users                     | owner |                                                                                                                                                     |
| POST   | /users                     | owner | `{ email, name, username?, role, password }` temp password, must change at first login                                                              |
| PATCH  | /users/:id                 | owner | `{ name?, role?, active? }` — last active owner cannot be removed                                                                                   |
| POST   | /users/:id/reset           | owner | `{ password? , reset_2fa?, unlock? }`                                                                                                               |
| GET    | /settings                  |       | groups: shop, bank, upi, gst, oldgold, bill, udhaar, girvi, rules, security, system                                                                 |
| PUT    | /settings                  | owner | partial: `{ bill: { edit_days: 7 } }`                                                                                                               |
| GET    | /rates                     |       | `{ rates, gold, silver }`                                                                                                                           |
| PUT    | /rates                     | owner | `{ gold:{…}, silver:{…}, source, note, reason }` — `reason_required` for a jump over 10 %                                                           |
| GET    | /rates/history             |       |                                                                                                                                                     |
| GET    | /parties                   |       | `q, archived, page` → rows with `balance`                                                                                                           |
| POST   | /parties                   |       |                                                                                                                                                     |
| GET    | /parties/:id               |       | `{ party, ledger, balance, aging, openBills, bills, advances }`                                                                                     |
| PATCH  | /parties/:id               | owner | staff may change `notes` only; archive refused while a balance is open                                                                              |
| DELETE | /parties/:id               | owner | only without entries                                                                                                                                |
| POST   | /invoices/preview          |       | calculation only, nothing saved                                                                                                                     |
| GET    | /invoices                  |       | `kind, q (number, name, mobile, GSTIN, PAN or exact rupee total), from, to, status, staff, mode, metal, page`                                       |
| POST   | /invoices                  |       | invoice or quotation: customer, lines, oldLines, payments, advance, note, due_date                                                                  |
| GET    | /invoices/:id              |       | `{ bill, payments, open, qr, words, settings, creditNote }`                                                                                         |
| PUT    | /invoices/:id              | owner | edit; limited by `bill.edit_days` (0 = any day)                                                                                                     |
| DELETE | /invoices/:id              | owner | body `{ confirm: "DELETE" }`; copy kept in audit                                                                                                    |
| POST   | /invoices/:id/cancel       | owner | `{ reason }`                                                                                                                                        |
| POST   | /invoices/:id/return       | owner | `{ reason, payments }` → credit note                                                                                                                |
| POST   | /invoices/:id/convert      |       | quotation → bill `{ keepQuotationRate, payments, override }`; rejected / expired quotation → 409 `quote_closed` unless owner sends `override: true` |
| POST   | /invoices/:id/quote-status |       | `{ status: open \| rejected }`                                                                                                                      |
| GET    | /credit-notes/:id          |       |                                                                                                                                                     |
| GET    | /purchases                 |       | old gold purchase vouchers                                                                                                                          |
| POST   | /purchases                 |       |                                                                                                                                                     |
| GET    | /purchases/:id             |       |                                                                                                                                                     |
| PUT    | /purchases/:id             | owner |                                                                                                                                                     |
| DELETE | /purchases/:id             | owner | `{ confirm: "DELETE" }`                                                                                                                             |
| POST   | /purchases/:id/cancel      | owner | `{ reason }`                                                                                                                                        |
| GET    | /payments                  |       | `party, source, mode, direction, from, to, q, page, limit`; meta has in/out totals                                                                  |
| POST   | /payments                  |       | `{ party_id, amount, mode, direction, reference, note, auto_allocate \| invoice_id \| allocations[] }`                                              |
| PUT    | /payments/:id              | owner | `auto_allocate` re-splits over open bills                                                                                                           |
| DELETE | /payments/:id              | owner | `{ confirm: "DELETE" }`                                                                                                                             |
| GET    | /udhaar                    |       | register; `party` for one                                                                                                                           |
| GET    | /udhaar/summary            |       | `{ todo, … }` for the menu badge                                                                                                                    |
| GET    | /udhaar/:partyId/followups |       |                                                                                                                                                     |
| POST   | /udhaar/:partyId/followups |       | `{ kind: reminder \| promise \| note, promise_date, promise_amount, note }`                                                                         |
| GET    | /advances                  |       | `status (chalu, poora, wapas, sab), q, mobile, except`                                                                                              |
| POST   | /advances                  |       | `{ customer, amount, mode, note, valid_till, fix, metal, purity, rate, weight }`                                                                    |
| GET    | /advances/:id              |       |                                                                                                                                                     |
| PUT    | /advances/:id              | owner |                                                                                                                                                     |
| POST   | /advances/:id/refund       | owner | `{ mode }`                                                                                                                                          |
| DELETE | /advances/:id              | owner |                                                                                                                                                     |
| GET    | /girvi                     |       | `q, status`                                                                                                                                         |
| POST   | /girvi                     |       | only when `settings.girvi.allow_new`                                                                                                                |
| GET    | /girvi/:id                 |       | `{ girvi, payments, settings }` with interest till today                                                                                            |
| POST   | /girvi/:id/jama            |       |                                                                                                                                                     |
| POST   | /girvi/:id/release         |       | `{ amount, mode, waive }`                                                                                                                           |
| POST   | /girvi/:id/neelam          | owner | `{ note }`                                                                                                                                          |
| GET    | /karigars                  |       | with balance                                                                                                                                        |
| POST   | /karigars                  |       | `{ name, mobile, note }`                                                                                                                            |
| GET    | /karigars/:id              |       | `{ karigar, txns, balance }`                                                                                                                        |
| PATCH  | /karigars/:id              | owner |                                                                                                                                                     |
| POST   | /karigars/:id/txns         |       | `{ kind: issue \| receive \| pay, metal, item, gross, purity, wastage, labour, amount, mode, note }`                                                |
| POST   | /karigars/txns/:id/cancel  | owner | `{ reason }`                                                                                                                                        |
| GET    | /imports/template/:kind    | owner | `udhaar` or `girvi` CSV                                                                                                                             |
| POST   | /imports/:kind             | owner | `{ csv, commit?, file_name? }` — without commit only checks; batch keeps the file name                                                              |
| GET    | /imports/batches           | owner |                                                                                                                                                     |
| POST   | /imports/batches/:id/undo  | owner | same day only                                                                                                                                       |
| GET    | /stock                     |       | `status, q` → `{ rows, summary, approval }`                                                                                                         |
| GET    | /stock/labels              |       | `ids=a,b,c`                                                                                                                                         |
| GET    | /stock/movements           |       | `stock_id`                                                                                                                                          |
| GET    | /stock/huid/:huid          |       | for the bill form                                                                                                                                   |
| POST   | /stock                     |       |                                                                                                                                                     |
| PUT    | /stock/:id                 | owner | `reason` required; audit keeps before / after                                                                                                       |
| DELETE | /stock/:id                 | owner |                                                                                                                                                     |
| POST   | /stock/:id/out             | owner | `{ note }`                                                                                                                                          |
| POST   | /stock/:id/approval        |       | `{ mobile, name }`                                                                                                                                  |
| POST   | /stock/:id/back            |       |                                                                                                                                                     |
| GET    | /dashboard                 |       | `from, to`; also `approvalOld` (pieces on approval > 7 days) and `karigar` (holding metal, no entry 30 days)                                        |
| GET    | /reports                   |       | list + staff names                                                                                                                                  |
| GET    | /reports/:name             |       | `from, to, q, mode, metal, staff, status, format=csv`                                                                                               |
| GET    | /search                    |       | `q, all=1`                                                                                                                                          |
| GET    | /audit                     | owner | `from, to, user, action, entity, q, page, limit`                                                                                                    |
| GET    | /ai                        | all   | `{ enabled }`                                                                                                                                       |
| POST   | /ai                        |       | `{ text }` → draft (payment / invoice / quotation) or answer; never saves                                                                           |
| GET    | /ai/log                    | owner |                                                                                                                                                     |
| POST   | /ai/:id/used               |       |                                                                                                                                                     |
| GET    | /backups                   | owner | files + last backup state                                                                                                                           |
| POST   | /backups                   | owner | make one now                                                                                                                                        |
| GET    | /backups/:name             | owner | download                                                                                                                                            |

Reports (`/reports/:name`): daybook, cashbook, payments, bills, sales, staff, quotations, cancelled, oldgold, udhaar, girvi, karigar, stock, rates, gst.
The route list is checked against `server/src/routes/*.js`; when a route is added there, add it here.
