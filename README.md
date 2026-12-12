# GLGS JEWELLERS LLP — Jewellery billing aur hisaab

> **Naya MERN app (2026-12):** `server/` (Express + MongoDB) aur `client/` (React + Vite). Purana app (neeche) cutover tak chalta rahega.
> Chalana: `cd server && npm i && npm run dev` (MongoDB replica set chahiye) aur `cd client && npm i && npm run dev` → http://localhost:5173.
> Docs: [Deployment](docs/DEPLOYMENT_GUIDE.md) · [API](docs/API_DOCUMENTATION.md) · [Database](docs/DATABASE_SCHEMA.md) · [Hisaab](docs/FINANCIAL_CALCULATIONS.md) · [Progress + faisle](docs/DEVELOPMENT_PROGRESS.md)

Dukaan ka apna software: gold aur chandi ka GST bill, quotation, purana gold (exchange aur kharid), ek bill mein cash + UPI + udhaar, advance aur rate fix, bill par UPI QR aur bank details, udhaar khata, girvi (byaaj, jama, chhudana), purane udhaar/girvi ka import, reports aur AI munim. Login Clerk se, 2FA zaroori.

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
  gateway/   :3000       home page, Clerk login check (2FA), users, aur /api ko sahi service tak bhejna
  settings/  :3001       /api/settings, /api/rates
  billing/   :3002       /api/bills (invoice, quotation, cancel, convert), /api/purchases
  khata/     :3003       /api/parties, /api/payments, /api/udhaar, /api/advances, /api/girvi, /api/import
  reports/   :3004       /api/dashboard, /api/reports, /api/audit
  ai/        :3005       /api/ai (AI munim)
test/                    engine aur gateway-bharosa ke test
Dockerfile, docker-compose.yml
```

Har service ka apna `routes.js` (API) aur `index.js` (alag chalane ke liye) hai. Kaun sa path kis service ka hai, ye ek hi jagah likha hai: `services/gateway/index.js` → `SERVICES`.

**Login kaise jaata hai:** browser Clerk ka chhota token `Authorization` header mein bhejta hai; sirf gateway use jaanchta hai (Clerk ki public key se, 2FA claim ke saath). Wo user ki jaankari `x-glgs-user` header mein, `INTERNAL_SECRET` ke saath, service ko bhejta hai. Service bina sahi secret ke koi request nahi maanti, aur bahar se aaye in headers ko gateway overwrite kar deta hai.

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

## Login (Clerk + 2FA)

1. `.env` mein `CLERK_PUBLISHABLE_KEY` (Clerk dashboard → API keys) aur `ADMIN_EMAIL=glgs.jewellers.llp@gmail.com`.
2. Owner home page par isi email se login kare: email par code aayega, phir authenticator app (Google/Microsoft Authenticator) lagana zaroori hai. Pehle login par ye email apne aap **owner** ban jata hai.
3. Staff/CA: owner **Users** page par email + role jodta hai. Clerk mein sign-up band (restricted) hai, isliye us email ko invite bhi chahiye: `.env` mein `CLERK_SECRET_KEY` ho to invite apne aap jata hai, warna Clerk dashboard → Users → Invite.
4. Session token mein ye claims chahiye (Clerk → Sessions → Customize session token): `email`, `name`, `two_factor` (`{{user.two_factor_enabled}}`). Bina 2FA ke koi andar nahi ja sakta.
5. Live (production) ke liye Clerk mein production instance aur apna domain banao, aur nayi `pk_live_…` key daalo.

Purana database (username/password wala) apne aap email column ke saath upgrade hota hai; purane users ko Users page se email ke saath dobara jodo.

## Production se pehle (checklist)

1. **Clerk production**: Clerk dashboard mein production instance banao, apna domain (jaise billing.glgsjewellers.in) jodo, DNS records lagao. Nayi `pk_live_…` key `.env` ke `CLERK_PUBLISHABLE_KEY` mein, `sk_live_…` `CLERK_SECRET_KEY` mein. Production instance mein bhi: sign-up band (restricted), 2FA zaroori, session token claims (`email`, `name`, `two_factor`).
2. `.env`: `ADMIN_EMAIL`, `DB_*`, cloud backup ke `BACKUP_S3_*` (neeche Hostinger wala step 6), `APP_URL=https://apna-domain`, `CLERK_AUTHORIZED_PARTIES=https://apna-domain`, `NODE_ENV=production` (isme Clerk key, authorized parties ya DB_PASS na ho to app shuru hi nahi hoti). `.env` kabhi Git mein mat daalo.
3. HTTPS (SSL) chalu. Node 20 ya usse naya. Uptime check ke liye `/health` (database chal raha ho to `{"ok":true}`).
4. Pehla login owner email se → Settings: dukaan, bank, UPI, GST, bill ka agla number (purane bill ke aage), udhaar/girvi niyam → Rate board → Users mein staff/CA.
5. Ek test bill banao, print karke dekho, phir usi din cancel kar do (cancel report mein dikhega).
6. Backup page par "Abhi backup banao" → Download karke dekh lo ki file aati hai.

## Hostinger par lagana

1. hPanel → Databases → MySQL: database aur user banao.
2. hPanel → Node.js app (Business ya Cloud plan): ye folder upload karo (ya Git se), entry file `services/gateway/index.js` (`MODE=all`).
3. Environment variables: `DB_HOST`, `DB_USER`, `DB_PASS`, `DB_NAME`, `CLERK_PUBLISHABLE_KEY`, `ADMIN_EMAIL`, `CLERK_AUTHORIZED_PARTIES`, `NODE_ENV=production`, (optional `CLERK_SECRET_KEY`, `APP_URL`), aur AI ke liye `ANTHROPIC_API_KEY` (khaali chhodo to AI band rahega).
4. `npm install` chalao, app start karo. SSL (HTTPS) hPanel se on karo.
5. Backup: app khud roz ek backup file banati hai (`backups/` folder, aakhri 30). Owner → **Backup** page se hafte mein ek baar Download karke Google Drive par rakho. hPanel ka backup bhi chalu rakho.
6. **Cloud backup (Cloudflare R2 ya Backblaze B2):** har backup file apne aap bucket mein bhi jaati hai, server kharab ho to bhi data bacha rahe.
   - **R2:** Cloudflare dashboard → R2 → Create bucket (jaise `glgs-backup`) → Manage R2 API Tokens → Create token, permission "Object Read & Write", sirf is bucket par. `.env` mein `BACKUP_S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, `BACKUP_S3_BUCKET`, `BACKUP_S3_REGION=auto`, `BACKUP_S3_KEY_ID` (Access Key ID), `BACKUP_S3_SECRET` (Secret Access Key).
   - **Backblaze B2:** Buckets → Create (Private) → Application Keys → Add key, sirf is bucket par, Read and Write. Endpoint bucket page par likha hota hai (`https://s3.us-west-004.backblazeb2.com`); `BACKUP_S3_REGION` usi ka hissa (`us-west-004`).
   - Bucket mein **lifecycle rule** lagao: 90 din purani files delete (R2: Settings → Object lifecycle rules; B2: Lifecycle Settings). App bucket se kuch delete nahi karti.
   - Jaanch: Backup page par "Abhi backup banao" → message mein "cloud par bhi chala gaya" aana chahiye.
7. **Uptime alert:** UptimeRobot (free) par monitor banao, type HTTP(s), URL `https://apna-domain/health`, har 5 minute. App ya database band ho to email / SMS aayega.

Alag-alag services wala mode Hostinger VPS par docker compose se chalega (shared hosting par ek hi Node app chalta hai).

**Roles:** owner (sab kuch), staff (bill, quotation, payment, voucher; rate board ka hi rate, discount limit tak), CA (sirf dekhna aur report).

**Bill number:** default `2026/061` jaisa (financial year / number). Purane bill ke aage chalana ho to Settings → Bill format → "Agla bill number" (jaise 62).

**Bill aur print:** invoice A4 ke ek page par purane GLGS bill jaisa box wala format (logo, GSTIN, Bill To, HUID items, rakam shabdon mein, Sub total/GST/Total/Received/Balance, bank + UPI QR, terms, signatory), dusre page par "Hamara bharosa" (Settings → Bill format se badlo). Screen par rang, Print / PDF black & white printer ke liye saaf (fill nahi, logo grey). **Colour print** button se bill screen jaise rangon mein chhapta hai. 80mm thermal bhi.

**Hisaab ke niyam:** naye gehne par wastage nahi: taxable = metal + making + stone + hallmark − discount; 3% GST (same state CGST+SGST, doosra state IGST); total nearest rupee; purana gold = net × purity × 24K rate × (1 − wastage/cut%) ya (net − gram cut) × purity. HSN default gold 711319, chandi 711311 (Settings → GST).

**Girvi:** sirf import kiya purana record. Byaaj ka tareeka Settings → Girvi: har shuru hua mahina / din ke hisaab / saal baad byaaj mool mein. Jama (byaaj ya thoda mool), chhudana (mila + owner ki maafi = aaj ka kul), neelam (owner, note ke saath). Har rupaya day book / cash book mein bhi. Doc ke saare examples `test/calc.test.js` mein check hote hain.

## Naye kaam

- **Badlo (edit) aur Delete (sirf owner)**: bill, quotation, kharid voucher, party khate ka payment aur stock ka saamaan. Kitna bhi purana ho, **kabhi bhi** badal ya delete ho sakta hai (koi din ki limit nahi). Cancel bhi kisi bhi din ho sakta hai. Badalne par number aur tareekh wahi rehte hain, aur payment, khata aur stock naye bill ke hisaab se apne aap theek ho jaate hain; bill par "Badla gaya" likha aata hai.
- **Delete do baar puchhta hai**: pehle "Haan / Nahi", phir **DELETE** likhna padta hai. Delete ke saath us bill ka paisa, khata aur stock entry bhi hat jaati hai; poori copy Audit log mein rehti hai. Wapsi (credit note) wala bill delete nahi hota. Bill par baad mein khate se payment aaya ho to pehle wo payment hatao. Party tabhi delete hoti hai jab uski koi entry na ho (naam / mobile kabhi bhi badal sakte ho). Bika hua stock uske bill se theek hota hai.

- **Phone par chalta hai**: upar "Menu" button, bill ki har line phone par card jaisi, tables side mein scroll.
- **WhatsApp**: bill, party khata, udhaar list aur girvi par WhatsApp button. Message Settings mein badlo; {name} {total} jaise shabd apne aap bhar jaate hain. WhatsApp khulta hai, Send aapko dabana hai. Bill ka PDF: Print → Save as PDF → WhatsApp mein bhejo.
- **Wapsi / credit note**: purane bill par owner "Wapsi (credit note)" dabaye. CN/26-27/0001 number, GST report mein minus, khata aur stock wapas.
- **Stock register (HUID)**: saamaan HUID ke saath jodo; bill mein HUID daalte hi details bhar jaati hain aur bill save hote hi "bik gaya". Cancel / wapsi par stock mein wapas. Reports mein "Stock" report.
- **Settings**: cash/PAN/discount limit ab ₹ mein, GST % mein.
- **Invoice preview**: naye bill mein "Invoice preview dekho" — save se pehle wahi invoice dikhta hai jo print hoga.
- **Karigar khata**: karigar ko metal diya / gehna wapas aaya (fine weight, wastage chhoot) / majdoori di. Baaki fine gram aur majdoori apne aap; statement print. Galat entry owner hata sakta hai.
- **Approval**: stock ka gehna customer ko ghar dikhane do (naam + mobile). "Wapas aaya" se stock mein; pasand aaye to bill mein HUID daalo, apne aap "bik gaya". WhatsApp yaad dilao.
- **Stock label**: 50 x 25 mm tag par QR (HUID), weight, purity. Scanner se scan karo to HUID bill mein seedha aata hai.
- **Menu**: kaam ke hisaab se 6 hisson mein (Naya banao, Aaj, Paisa / khata, Maal, Record, Owner), har button ke saath icon. "Naya bill" peela, khula page naarangi. Udhaar par number = aaj kitni party ko yaad dilana hai.
- **Udhaar**: upar kul baaki, overdue, aaj ka kaam, aage ke vaade. Baayein grahak ki list (card: naam, baaki, kitne din, aakhri jama, vaada), daayein jis par click karo uska poora **profile**. Filter: Aaj ka kaam / Sab / Overdue / Vaada wale, naam-mobile se dhoondo. Phone par pehle list, click karne par profile alag screen par ("← Udhaar list" se wapas).
  - WhatsApp dabate hi message bhara hua khulta hai aur app "reminder bheja" apne aap likh leti hai (kab, kitni baar).
  - Overdue grahak ko har 7 din (Settings → Udhaar) par dobara yaad dilane ko kehti hai.
  - **Vaada**: grahak kahe "15 tareekh ko 5000 dunga" to Vaada likho. Us din tak wo "Aaj ka kaam" mein nahi aata; din par paisa na aaye to "Vaada toota" dikhta hai aur WhatsApp mein vaade wala message jaata hai.
- **Grahak profile** (Udhaar page par daayein, aur Grahak / party → kisi par click): ek jagah sab kuch.
  - Upar: naam, mobile, tag (Overdue, vaada), kul baaki (lena laal, dukaan par jama hara).
  - Button: **Jama karo**, + Naya bill (grahak bhara hua), + Advance / rate fix, WhatsApp, Vaada / note, Statement print, owner ke liye Badlo / Delete.
  - 4 dabbe: khule bill ka udhaar, kitna purana, aakhri jama, advance bacha.
  - Tab: Khule bill (har bill par "Is bill par jama"), Sab bill, Jama / payment (kab kitna aaya; owner Badlo / Hatao), Khata (print hone wala statement), Advance / rate fix, Diary (har reminder, vaada, note).
  - **Jama karo**: jitna aaya utna likho (thoda, aadha ya "Poora"), cash / UPI / card / bank / cheque, chaho to kis bill par. Baaki turant kam hota hai. Baaki se zyada likho to app poochti hai (zyada paisa grahak ke khate mein jama rehta hai).
- **Advance / rate fix** (menu: Paisa / khata): grahak abhi paisa deta hai, chaho to aaj ka rate kuch gram ke liye fix.
  - Naya advance: mobile (purana grahak apne aap), kitna ₹, kaise. "Rate fix" tick karo to metal, purity, rate (aaj ka board; owner doosra likh sakta hai), kitne gram (khaali = rakam ÷ rate), kab tak.
  - Save karte hi Advance Receipt (AD/26-27/0001) print / WhatsApp. Paisa cashbook aur grahak ke khate mein jama.
  - Bill banate waqt mobile daalte hi "Advance / rate fix" dabba aata hai: advance chuno, utna paisa bill mein lagta hai jitna bill ko chahiye. Same metal + purity wali line par "Rate fix" apne aap tick, us par fix rate lagta hai (bache gram tak; zyada ho to line do mein todo). Tareekh nikal gayi ho to paisa lagta hai, rate aaj ka.
  - Bill cancel / delete / badlo to advance phir se khul jata hai. Owner: advance badlo (bill mein lagne ke baad sirf note aur tareekh), **Wapas do** (bacha paisa lauta ke band), Delete (sirf jab kisi bill mein na laga ho).
  - List: Chalu / Poora laga / Wapas diya / Sab; upar kul bacha paisa aur gold / chandi ke bache fix gram.
- **Backup**: roz apne aap ek file; Owner → Backup page par "Abhi backup banao" aur Download. Data wapas laana sirf server par: `npm run restore -- backups/FILE` (pehle abhi ka backup banata hai, "RESTORE" likhne par hi chalta hai). Command se backup: `npm run backup`.
- **Search (har page ke upar)**: bill number, customer/party ka naam, mobile, GSTIN, HUID, girvi number, saamaan ka naam ya bill ka ₹ amount (jaise 71173) likho. Bills, quotation, party (kitna lena/dena), kharid voucher, girvi, stock aur karigar sab ek saath dikhte hain; click karke kholo. Enter = poora results page. Keyboard par kahin bhi `/` dabao to search khulta hai.
- **Reports**: 15 reports 6 hisson mein (Roz ka hisaab, Bikri, Purana gold, Khata, Maal, GST/CA). Nayi: Payment register, Bill register, Karigar baaki, Rate history.
  - Filter: tareekh ke shortcut (Aaj, Kal, Ye hafta, Ye mahina, Pichhla mahina, Ye FY, Pichhla FY), naam/mobile/bill no., mode, gold/chandi, staff, aur report ke hisaab se (udhaar wale bill, sirf overdue, approval wala stock...). Har report mein sirf uske kaam ke filter dikhte hain.
  - Upar bade number (kul), har bill/party/girvi number par click karke kholo, "Is report mein dhoondo" se turant chhaanto.
  - **Excel download** (CSV, Excel mein khulta hai, filter bhi likhe hote hain) aur **Print / PDF**. Report ka link (address) save karo to wahi filter dobara khulte hain.
- **Phone par app**: Chrome mein site kholo → menu → "Add to Home screen / Install app". iPhone: Safari → Share → Add to Home Screen.

## Abhi kya nahi hai (plan ka phase 2/3 ya baad mein)

- Report / reminder email apne aap bhejna (SMTP) abhi nahi hai.
- WhatsApp reminder apne aap (bina Send dabaye) bhejna: iske liye WhatsApp Business API (Meta, har message ka paisa) chahiye. Abhi WhatsApp khulta hai, Send aap dabate ho.
- Payment gateway (Razorpay jaisa account chahiye), auto email (SMTP chahiye), bina internet ke bill banana (data hamesha server par rehta hai).
- E-invoice IRN: GSP account aur turnover limit ke baad chahiye.
- Aadha bill wapsi: abhi poora bill wapas hota hai; jo gehna customer rakhe uska naya bill banao.
- Import sirf CSV leta hai (Excel se "Save as CSV").
- Naya girvi dena jaan-boojh kar nahi hai (licence chahiye).
- Cash limit aur PAN wale Income Tax niyam CA se confirm karke Settings → Niyam mein set karo.
