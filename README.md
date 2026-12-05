# GLGS LLP — Jewellery billing aur hisaab

Dukaan ka apna software: gold aur chandi ka GST bill, quotation, purana gold (exchange aur kharid), ek bill mein cash + UPI + udhaar, bill par UPI QR aur bank details, udhaar khata, purane udhaar/girvi ka import, reports aur AI munim.

**Stack:** Node.js 18+ · Express · MySQL / MariaDB · bina build ka plain HTML/JS frontend · microservices.

## Structure

```
shared/                  sab services ka common code
  calc.js                hisaab engine (paise + milligram, browser mein bhi chalta hai)
  db.js                  MySQL pool, transactions, migrate (retry ke saath), settings, rate board
  schema.sql             saari tables
  khata.js               party / udhaar logic (billing, khata, reports, AI chaaron use karte hain)
  http.js                errors, roles, chhote helpers
  service.js             service chalane ka dhancha + gateway ka bharosa (INTERNAL_SECRET)
services/
  gateway/   :3000       home page, login, session, users, aur /api ko sahi service tak bhejna
  settings/  :3001       /api/settings, /api/rates
  billing/   :3002       /api/bills (invoice, quotation, cancel, convert), /api/purchases
  khata/     :3003       /api/parties, /api/payments, /api/udhaar, /api/girvi, /api/import
  reports/   :3004       /api/dashboard, /api/reports, /api/audit
  ai/        :3005       /api/ai (AI munim)
test/                    engine aur gateway-bharosa ke test
Dockerfile, docker-compose.yml
```

Har service ka apna `routes.js` (API) aur `index.js` (alag chalane ke liye) hai. Kaun sa path kis service ka hai, ye ek hi jagah likha hai: `services/gateway/index.js` → `SERVICES`.

**Login kaise jaata hai:** sirf gateway cookie dekhta hai. Wo user ki jaankari `x-glgs-user` header mein, `INTERNAL_SECRET` ke saath, service ko bhejta hai. Service bina sahi secret ke koi request nahi maanti, aur bahar se aaye in headers ko gateway overwrite kar deta hai.

**Database:** saari services ek hi MySQL database share karti hain. Isse bill + udhaar ek hi transaction mein save hote hain aur hisaab kabhi aadha nahi rehta.

## Chalane ke do tareeke

**1. Ek process (default, Hostinger Business/Cloud ke liye)** — saari services gateway ke andar chalti hain, structure wahi rehta hai:

```bash
npm install
cp .env.example .env        # DB_USER, DB_PASS, DB_NAME bharo
npm start                   # http://localhost:3000, tables apne aap banti hain
npm test
```

**2. Alag-alag services (VPS / Docker)** — har service apna process:

```bash
cp .env.example .env        # DB_PASS, INTERNAL_SECRET, MYSQL_ROOT_PASSWORD bharo
docker compose up -d --build   # MariaDB + gateway + 5 services, http://localhost:3000
```

Bina Docker: `.env` mein `INTERNAL_SECRET` daalo, phir `npm run start:settings`, `start:billing`, `start:khata`, `start:reports`, `start:ai` aur `npm run start:gateway`.
Koi service band ho to gateway "… service abhi band hai" bata deta hai; baaki app chalti rehti hai.

Pehli baar home page par **owner account** banega. Uske baad sabka login wahin se.

## Hostinger par lagana

1. hPanel → Databases → MySQL: database aur user banao.
2. hPanel → Node.js app (Business ya Cloud plan): ye folder upload karo (ya Git se), entry file `services/gateway/index.js` (`MODE=all`).
3. Environment variables: `DB_HOST`, `DB_USER`, `DB_PASS`, `DB_NAME`, `COOKIE_SECURE=1`, aur AI ke liye `ANTHROPIC_API_KEY` (khaali chhodo to AI band rahega).
4. `npm install` chalao, app start karo. SSL (HTTPS) hPanel se on karo.
5. Backup: hPanel ka automatic backup + roz ka database export (Google Drive par bhi rakho).

Alag-alag services wala mode Hostinger VPS par docker compose se chalega (shared hosting par ek hi Node app chalta hai).

**Roles:** owner (sab kuch), staff (bill, quotation, payment, voucher; rate board ka hi rate, discount limit tak), CA (sirf dekhna aur report).

**Hisaab ke niyam** plan ke hisaab se: taxable = metal + wastage + making + stone + hallmark − discount; 3% GST (same state CGST+SGST, doosra state IGST); total nearest rupee; purana gold = net × purity × 24K rate × (1 − cut%) ya (net − gram cut) × purity. Doc ke saare examples `test/calc.test.js` mein check hote hain.

## Abhi kya nahi hai (plan ka phase 2/3 ya baad mein)

- Login Clerk ki jagah apna hai (scrypt password, 30 min idle / 12 ghante session, 5 galat koshish par 15 min lock). Clerk ki keys aur domain milne par badla ja sakta hai. 2FA abhi nahi hai.
- Credit note, stock/HUID/barcode, karigar, approval, e-invoice IRN, payment gateway, WhatsApp, offline mode.
- Import sirf CSV leta hai (Excel se "Save as CSV").
- Girvi byaaj sirf saada (har shuru hua mahina). Naya girvi dena jaan-boojh kar nahi hai.
- Cash limit aur PAN wale Income Tax niyam CA se confirm karke Settings → Niyam mein set karo.
