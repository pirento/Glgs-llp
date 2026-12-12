# GLGS Product Development Blueprint (v1.0, 09-12-2026): where the app stands

The blueprint PDF is the functional baseline. This file maps each part of it to the built app, and records where the
owner chose differently. **Owner decisions win over the blueprint.** Do not "fix" a deviation listed here back to the blueprint.

## Owner deviations (kept on purpose)

| Blueprint says                                     | Built instead (owner decision)                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Exactly one Admin; no Staff/CA, no user management | Owner / staff / CA logins, Users screen, staff-wise report. CA is read-only (403 `read_only`).     |
| No hard delete of financial records                | Owner can delete a bill or payment by typing DELETE; the audit log keeps a full copy.              |
| Bills locked after their day                       | Bill can be edited after its date; `bill.edit_days` (0 = any day) lets the owner set a limit.      |
| Import limited to old udhaar / girvi               | Same, plus a MySQL → Mongo migrate script kept in case it is ever needed (no old data now).        |
| Password recovery by email                         | Owner resets staff passwords in Users; owner's own via `npm run reset-password` (no email set up). |

## Development sequence (blueprint §10)

| #   | Step                                                                   | Status | Where                                                                        |
| --- | ---------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------- |
| 1   | Repo, env, lint/format/test, React shell, Express, replica set, health | DONE   | `server/`, `client/`, CI `.github/workflows/test.yml`                        |
| 2   | MVC, error handler, validation, logging, response contract, tx, audit  | DONE   | `middlewares/`, `utils/tx.js`, `services/auditService.js`; request ID        |
| 3   | First-run setup, JWT login/refresh/logout, hashing, recovery           | DONE   | multi-user kept (see deviations); TOTP 2FA, lockout                          |
| 4   | Shop profile, settings, numbering, tax, rates config                   | DONE   | bills keep a snapshot of shop / bank / GST / terms they were made with       |
| 5   | Design system, shell, dashboard, navigation                            | DONE   | old CSS reused; offline banner                                               |
| 6   | Rates + history; parties                                               | DONE   |                                                                              |
| 7   | Calculation services + fixtures                                        | DONE   | `utils/calc.js`, `docs/FINANCIAL_CALCULATIONS.md`                            |
| 8   | Invoice, split payments, ledger, stock/HUID, A4 / thermal print        | DONE   | HUID typed or scanned from the label QR                                      |
| 9   | Quotation, old-metal purchase voucher                                  | DONE   | rejected / expired quotation converts only with owner override; rate compare |
| 10  | Bill register, edit / cancel / full return, credit note                | DONE   | register filters: date, status, staff, mode, metal, amount                   |
| 11  | Payments register, allocation, khata, cash / bank / day book           | DONE   | `/payments` page, Day book in menu                                           |
| 12  | Udhaar diary, ageing, promises, WhatsApp click-to-send                 | DONE   | party statement with date range + opening balance                            |
| 13  | Girvi (after rules sign-off)                                           | DONE   | `girvi.allow_new` setting; interest method in settings                       |
| 14  | Stock, approval, HUID QR labels, karigar                               | DONE   | edit needs a reason (audit before / after); dashboard alerts                 |
| 15  | Reports, search, exports                                               | DONE   | 15 reports, CSV                                                              |
| 16  | Legacy import with preview, batch, rollback                            | DONE   | batch keeps the file name; same-day undo                                     |
| 17  | Audit, backup / restore, restore drill                                 | DONE   | restore CLI backs up today's data first                                      |
| 18  | AI Munim (read-only + reviewed drafts)                                 | DONE   | needs an API key in `.env`                                                   |
| 19  | QA, security, reconciliation, printers, UAT, deploy, handover          | OPEN   | needs the shop: real printers / scanner, UAT sign-off, hosting choice        |

## Decisions still with the owner (blueprint §12)

- Partial / item-wise return (today: full return only).
- Installable PWA (today: responsive browser app; offline writes excluded, a banner says when the net is gone).
- Printer and scanner models for A4, 80 mm and 50×25 mm labels — test on the real devices before go-live.
- Node hosting (database is MongoDB Atlas).
- GST / HSN, rounding, ₹2 lakh cash / PAN rules are settings with the reference values; confirm with the CA.

## Excluded (blueprint §13), not built

WhatsApp Business API, SMS, payment gateway, GST portal / e-invoice, ERP sync, multi-branch, customer portal,
native apps, AI that posts entries on its own.
