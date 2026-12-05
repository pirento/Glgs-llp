# GLGS LLP — Jewellery billing aur hisaab

Dukaan ka apna software: gold aur chandi ka GST bill, quotation, purana gold (exchange aur kharid), ek bill mein cash + UPI + udhaar, bill par UPI QR aur bank details, udhaar khata, purane udhaar/girvi ka import, reports aur AI munim.

**Stack:** Node.js 18+ · Express · MySQL / MariaDB · bina build ka plain HTML/JS frontend.

## Chalane ka tareeka (local)

```bash
npm install
cp .env.example .env        # DB_USER, DB_PASS, DB_NAME bharo
# MySQL mein database banao:  CREATE DATABASE glgs;
npm start                   # tables apne aap ban jaati hain (schema.sql)
npm test                    # calculation engine ke test
```

`http://localhost:3000` kholo. Pehli baar home page par **owner account** banega. Uske baad sabka login wahin se.

## Hostinger par lagana

1. hPanel → Databases → MySQL: database aur user banao.
2. hPanel → Node.js app (Business ya Cloud plan): ye folder upload karo (ya Git se), entry file `server.js`.
3. Environment variables: `DB_HOST`, `DB_USER`, `DB_PASS`, `DB_NAME`, `COOKIE_SECURE=1`, aur AI ke liye `ANTHROPIC_API_KEY` (khaali chhodo to AI band rahega).
4. `npm install` chalao, app start karo. SSL (HTTPS) hPanel se on karo.
5. Backup: hPanel ka automatic backup + roz ka database export (Google Drive par bhi rakho).

## Kya-kya hai

| Hissa | Kahan |
|---|---|
| Home page: bada hero + login / pehla owner setup | `public/index.html` |
| Dashboard, rate board, bill, quotation, purchase voucher, party khata, udhaar, girvi, reports, import, settings, users, audit, AI munim | `public/app.js` |
| Calculation engine (paise aur milligram mein, koi float nahi) | `src/calc.js` |
| API, roles, niyam (₹2 lakh cash, PAN, staff discount, sirf cancel) | `server.js` |
| Reports (day book, cash book, sale, purana gold, udhaar, GST/HSN, quotation, cancel, staff, girvi) — Excel (CSV) aur PDF (print) | `src/reports.js` |
| Udhaar / girvi bulk import, jaanch, preview, batch undo | `src/importer.js` |
| AI munim (Claude Haiku 5.5): Hinglish se draft, sawaal ka jawab code se | `src/ai.js` |
| Database tables | `schema.sql` |

**Roles:** owner (sab kuch), staff (bill, quotation, payment, voucher; rate board ka hi rate, discount limit tak), CA (sirf dekhna aur report).

**Hisaab ke niyam** plan ke hisaab se: taxable = metal + wastage + making + stone + hallmark − discount; 3% GST (same state CGST+SGST, doosra state IGST); total nearest rupee; purana gold = net × purity × 24K rate × (1 − cut%) ya (net − gram cut) × purity. Doc ke saare examples `test/calc.test.js` mein check hote hain.

## Abhi kya nahi hai (plan ka phase 2/3 ya baad mein)

- Login Clerk ki jagah apna hai (scrypt password, 30 min idle / 12 ghante session, 5 galat koshish par 15 min lock). Clerk ki keys aur domain milne par badla ja sakta hai. 2FA abhi nahi hai.
- Credit note, stock/HUID/barcode, karigar, approval, e-invoice IRN, payment gateway, WhatsApp, offline mode.
- Import sirf CSV leta hai (Excel se "Save as CSV").
- Girvi byaaj sirf saada (har shuru hua mahina). Naya girvi dena jaan-boojh kar nahi hai.
- Cash limit aur PAN wale Income Tax niyam CA se confirm karke Settings → Niyam mein set karo.
