# How GLGS calculates money

All maths is in `server/src/utils/calc.js` (the React client uses the same file for the live preview; the server always recalculates before saving).
No floating point touches money: **paise**, **milligram** and **basis points** are integers, and divisions use BigInt rounded **half up**.

## New jewellery line

| Part    | Formula                                                                                      |
| ------- | -------------------------------------------------------------------------------------------- |
| Net wt  | gross − stone/less                                                                           |
| Metal   | net (mg) × rate (paise per g) ÷ 1000                                                         |
| Making  | per gram: net × making ÷ 1000 · percent: metal × % · fixed: amount × pieces                  |
| Amount  | metal + making + stone ₹ + hallmark ₹ − discount ₹ (cannot go below 0)                       |
| Fine wt | net × purity (22K = 91.60 %, 18K = 75.00 %, 14K = 58.50 %, 24K/999 = 99.90 %, 925 = 92.50 %) |

New jewellery has **no wastage** — wastage/cut is only for old gold.

## Old gold / silver (exchange or purchase voucher)

- % cut: value = net × purity × rate × (100 % − cut %)
- gram cut: value = (net − cut g) × purity × rate
- fine weight is shown on the bill; old gold value is rounded to the rupee.

## Bill

1. taxable = Σ line amounts
2. GST (default 3 %): same state → CGST = SGST = taxable × 1.5 %; other state (or customer state code differs) → IGST 3 %
3. total = taxable + GST, **rounded to the nearest rupee** (difference shown as round off)
4. payable = total − old gold value (if old gold is more, a purchase voucher is used instead)
5. paid = Σ payments (cash, UPI, card, bank, cheque, advance) — cannot exceed payable
6. udhaar = payable − paid → a debit in the party khata, due on `due_date` (default `udhaar.due_days`)

Rules checked when saving (owner sets them in Settings → Niyam): cash from one person in one day below `rules.cash_limit` (Section 269ST), PAN needed above `rules.pan_limit`, staff discount per bill up to `rules.staff_discount_limit`.

## Khata payments

A khata payment can go to one bill, be split across bills, or be spread automatically oldest-first (`auto_allocate`). Each part is a ledger credit with that bill's id, which reduces that bill's open udhaar. Money not matched to a bill stays as a plain credit (advance on account).

## Girvi interest

`rate_bp` is % per **month** (2 % = 200).

| Method   | Interest                                                                  |
| -------- | ------------------------------------------------------------------------- |
| month    | principal × rate × started months (at least `min_months`)                 |
| day      | principal × rate ÷ 30 × days (at least `min_months` × 30 days)            |
| compound | as month, but every full 12 months the interest is added to the principal |

Due = principal + interest − already paid. Release can waive a remainder (owner), recorded as `maafi`.

## Karigar

Fine weight with the karigar = Σ issued fine − Σ (received fine + allowed wastage), per metal. Labour owed = Σ labour on receipts − Σ payments.

## Amount in words and UPI

`inWords()` writes the Indian system (lakh, crore). The bill QR is a `upi://pay` link with the payable or balance amount.

Tests: `server/test/calc.test.js` (same numbers as the old app's tests, so both give the same paisa).
