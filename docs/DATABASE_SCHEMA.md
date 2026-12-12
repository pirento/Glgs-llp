# GLGS MongoDB schema

MongoDB **replica set** (Atlas has one) — every save that touches more than one collection runs in a transaction.
Models: `server/src/models/*.js`. All documents have `created_at` / `updated_at`. Field names are snake_case.
Units: money **paise** (integer), weight **mg** (integer), purity **basis points** (91.6 % = 9160), dates `YYYY-MM-DD` (India).

| Collection            | What                                  | Key fields                                                                                                                                                                                                  |
| --------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| users                 | logins                                | email (unique), username?, role owner/staff/ca, password_hash (bcrypt), totp_secret, backup_codes (hashed), token_version                                                                                   |
| refreshsessions       | refresh tokens                        | user_id, token_hash, family, expires_at, last_used_at, revoked_at                                                                                                                                           |
| settings              | one document per group                | `_id` = shop/bank/upi/gst/oldgold/bill/udhaar/girvi/rules/security/system, `v` = values (defaults in `config/defaults.js`)                                                                                  |
| counters              | bill number series                    | `_id` = series (e.g. `2026`, `SS/26-27`, `RC/26-27`), `n`                                                                                                                                                   |
| rates                 | today's rate board                    | metal, purity (unique pair), paise_per_g, source, note                                                                                                                                                      |
| ratehistories         | every rate change                     | + previous, reason, user_id                                                                                                                                                                                 |
| parties               | grahak / supplier                     | name, mobile (unique), gstin, pan, state_code, notes, archived, legacy_id                                                                                                                                   |
| invoices              | tax invoices and quotations           | kind, number (unique), date, party_id, totals (taxable, cgst, sgst, igst, round_off, total, old_value, payable, udhaar), due_date, status, quote_status, data (lines + calc), converted_to / from_quotation |
| purchases             | old gold purchase vouchers            | number, date, party_id, name, mobile, data.lines, total, status                                                                                                                                             |
| payments              | every rupee in or out                 | number, date, party_id, source (bill/khata/purchase/return/advance/advance_refund/girvi/karigar), direction in/out, mode, amount, reference, allocations[{invoice_id, number, amount}], cancelled           |
| ledgerentries         | party khata                           | party_id, date, ref_type (bill, bill_paid, payment, purchase, cancel, return, advance, opening), debit (party owes), credit, invoice_id, payment_id, due_date                                               |
| creditnotes           | sales return of a bill                | number, invoice_id (unique), taxes, total, refund                                                                                                                                                           |
| stocks                | one row per piece                     | huid (unique when set), metal, purity, item, gross/less/net mg, status in/sold/out/approval, invoice_id                                                                                                     |
| stockmovements        | history of each piece                 | stock_id, date, kind (add, edit, sold, out, approval, approval_back, …), ref, note, user_id                                                                                                                 |
| girvis                | pledges                               | old_no (unique), party_id, item, metal, gross/net mg, principal, rate_bp (per month), paid, status chalu/chhuda/neelam                                                                                      |
| girvipayments         | girvi money                           | girvi_id, kind jama/chhudana/maafi, amount, payment_id                                                                                                                                                      |
| udhaarfollowups       | reminder / promise / note diary       | party_id, kind, promise_date, promise_amount                                                                                                                                                                |
| karigars, karigartxns | goldsmith khata (fine weight)         | kind issue/receive/pay, gross_mg, purity_bp, fine_mg, wastage_mg, labour, amount, cancelled                                                                                                                 |
| advances, advanceuses | customer advance / rate booking       | amount, metal, purity, rate, weight_mg, valid_till, refunded; uses: invoice_id, amount, fixed_mg                                                                                                            |
| importbatches         | old register imports (undo per batch) | kind, rows_count, undone                                                                                                                                                                                    |
| auditlogs             | append-only: who did what             | user_id, user_name, action, entity, entity_id, detail, ip                                                                                                                                                   |
| idempotencykeys       | saved replies for repeated POSTs      | key + user, saved response, removed after 24 h                                                                                                                                                              |
| aidrafts              | AI munim log                          | prompt, draft, tokens, used, error                                                                                                                                                                          |
| backuplogs            | backup runs                           | name, rows, ok, offsite, error                                                                                                                                                                              |

## Balance rules

- Party balance = Σ debit − Σ credit of its ledger entries (positive = party owes the shop).
- A bill's open udhaar = `invoice.udhaar` − khata `payment` credits that carry that `invoice_id`.
- Overdue / aging: credits settle the oldest debits first (FIFO), see `aging()` in `utils/calc.js`.

## Moving the old MySQL data

`npm run migrate-mysql` (in `server/`) copies every old table into these collections, keeps every link, works out each payment's `source`, and prints MySQL vs MongoDB totals. See `DEPLOYMENT_GUIDE.md`.
