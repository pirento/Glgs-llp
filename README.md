# GLGS JEWELLERS LLP — Jewellery billing aur hisaab

Dukaan ka apna software: gold aur chandi ka GST bill aur quotation, purana gold (exchange aur kharid voucher), ek bill mein cash + UPI + udhaar,
advance aur rate fix, bill par UPI QR, udhaar khata (yaad dilana, vaada, register print), girvi (byaaj, jama, chhudana, register print),
grahak / party list (gaon, type), stock + HUID, karigar khata (fine weight), reports (PDF / Excel), backup aur AI munim.
Owner / staff / CA login, har login par 2FA.

Live: https://pirento-blank.online (Hostinger, `main` branch se apne aap deploy).

## Structure

```
client/            React 19 + Vite + Redux Toolkit (screens, print layouts)
  src/app/         router + store
  src/pages/       one file per screen (Dashboard, BillForm, Udhaar, Girvi, Parties, ...)
  src/components/  shared parts: ui, InvoiceDoc (A4 bill), Receipt (80 mm), Register (printed lists), Profile (grahak khata)
  src/hooks/       useLoad, useSettings, usePrintMode, ...
  src/services/    api.js (axios, token refresh, idempotency key)
  src/utils/       calc.js (same maths as the server), format.js (₹, grams, dates, WhatsApp text)
  e2e/smoke.mjs    browser test: in-memory MongoDB + real server + Chromium
server/            Express 5 + Mongoose 9 (MVC + service layer)
  src/routes/      URL → controller (all under /api/v1)
  src/controllers/ read the request, call a service, send { success, data, meta }
  src/services/    all business rules (billing, khata, girvi, reports, backup, ...)
  src/models/      MongoDB collections (see docs/DATABASE_SCHEMA.md)
  src/middlewares/ login + role check, idempotency, maintenance mode, security headers, errors
  src/utils/       calc.js (GST, weights, girvi interest), dates (IST), totp, mail, offsite backup
  src/jobs/        daily backup, CLI tools (backup, reset-password, migrate-mysql)
  test/            vitest + in-memory MongoDB replica set
docs/              deployment, API, database, calculations, progress + owner decisions
```

Units everywhere: money in **paise**, weight in **mg**, purity in **basis points** (91.6 % = 9160), dates as India `YYYY-MM-DD`.

## Chalana (apne computer par)

```bash
npm install                      # root: sirf prettier
cd server && npm install && cp .env.example .env    # MONGODB_URI (replica set), JWT_SECRET bharo
npm run dev                      # API: http://localhost:3000
cd ../client && npm install && npm run dev           # app: http://localhost:5173
```

Pehli baar app khulte hi owner account banta hai (naam, email, password, phir 2FA).

## Test

```bash
cd server && npm test                                  # API flows on an in-memory MongoDB
cd client && npm run build && npm run e2e              # browser smoke test (needs Playwright + Chromium)
npm run format:check                                   # root: formatting of the whole repo
```

GitHub Actions (`.github/workflows/test.yml`) runs all of these on every push and pull request.

## Deploy

Hostinger Node.js app: build command `npm run build` (root), entry `server/src/server.js`. Environment variables in hPanel
(list in `server/.env.example`; never commit a real `.env`). Steps and checks: [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md).

## Docs

[API](docs/API_DOCUMENTATION.md) · [Database](docs/DATABASE_SCHEMA.md) · [Hisaab / calculations](docs/FINANCIAL_CALCULATIONS.md) ·
[Progress + owner decisions](docs/DEVELOPMENT_PROGRESS.md) · [Blueprint](docs/PRODUCT_DEVELOPMENT_BLUEPRINT.md)
