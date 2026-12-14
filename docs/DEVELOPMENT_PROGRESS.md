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
| 2026-12 | Live on the new app (pirento-blank.online). **Old MySQL app removed** from the repo (`services/`, `shared/`, its tests, Docker files, root dependencies); git history (commit e8ffd2f and older) still has it. `migrate-mysql` kept (see above).                                                                                                                               |

## Phases

| #   | Phase                                                                                 | Status | Notes                                       |
| --- | ------------------------------------------------------------------------------------- | ------ | ------------------------------------------- |
| 1   | Server scaffold, config, models                                                       | DONE   | `server/`                                   |
| 2   | Auth: JWT 15 min + rotating refresh cookie, TOTP 2FA, lockout, roles, users           | DONE   | tests: `server/test/auth.test.js`           |
| 3   | Settings, rates, parties, calc port                                                   | DONE   | `src/utils/calc.js` = old `shared/calc.js`  |
| 4   | Billing: invoice, quotation, purchase voucher, return/credit note, edit/cancel/delete | DONE   |                                             |
| 5   | Khata: payments + allocation, udhaar, advances, girvi, karigar, stock, import         | DONE   |                                             |
| 6   | Reports (15), dashboard, search, AI drafts, backup/restore, audit                     | DONE   | 39/39 server tests pass                     |
| 7   | React client (design system, all screens, print)                                      | DONE   | `client/`; build in CI; smoke test below    |
| 8   | MySQL → Mongo migration, deploy guide, e2e, CI                                        | DONE   | see Phase 8 notes                           |
| 9   | Blueprint gap check and fixes                                                         | DONE   | see Phase 9 notes; 46/46 server, e2e 11/11  |
| 10  | Part return + email password reset                                                    | DONE   | see Phase 10 notes                          |
| 11  | Owner issue list (17 items)                                                           | DONE   | see Phase 11 notes                          |
| 12  | Phone layout, Excel-style lists, udhaar / girvi / grahak registers                    | DONE   | see Phase 12 notes; 51/51 server, e2e 19/19 |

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

## Phase 9 notes (blueprint gap check)

Checked every blueprint section against the app (`docs/PRODUCT_DEVELOPMENT_BLUEPRINT.md` has the map and the owner's deviations). Built what was missing:

- Bills, credit notes and kharid vouchers keep a snapshot of shop / bank / GST / terms at save time, so changing Settings later never changes an old print.
- Quotation: a rejected or expired one converts only when the owner ticks "phir bhi bill banao" (409 `quote_closed` otherwise; audit notes the override). Convert panel shows quotation rate vs today's rate per line.
- Bill register: filters for payment mode and metal; search also finds an exact rupee total.
- Stock edit needs a reason; the audit keeps before / after values.
- Payments register page (`/payments`) and Day book in the menu.
- Bill form: camera QR scan of the stock label fills a line (HUID, weight, purity). (Removed in Phase 11 at the owner's request.)
- Party statement: date range with opening balance.
- Dashboard alerts: pieces on approval over 7 days; karigar holding metal with no entry for 30 days.
- Request ID on every answer (`X-Request-Id`, also in error JSON and server error logs).
- Restore CLI makes a backup of today's data before restoring (and does not prune old backups then).
- Import batch keeps the CSV file name; offline banner when the internet drops.
- Tests: server 46/46 (new: quotation override, settings snapshot, register filters, stock edit reason); e2e 11/11 (new: payments register, quotation → bill with rate comparison).

## Phase 10 notes (owner asked: email + part return)

- **Part return:** Wapsi panel lists the bill's lines; tick what came back. Each return gets its own GST credit note (taxable = those lines, GST at the bill's rate, whole rupees); the last return takes the exact remainder so all credit notes add up to the bill. Those HUID pieces go back to stock. Money back is limited to what the customer has put in and not yet got back; the rest stays in the khata and first lowers that bill's udhaar. A bill with any credit note can no longer be edited, cancelled or deleted.
- **Email:** any SMTP service through `SMTP_URL` + `MAIL_FROM` (+ `APP_URL` for the link). Login page shows "Password bhool gaye?" only when set up. Link valid 30 minutes, once; every old login of that user ends; 2FA is still asked. Owner reset in Users and `npm run reset-password` stay as fallback.
- Fixed on the way: the server never read `server/.env` (deploy guide said to fill it). It now loads it at start (`process.loadEnvFile`; shell values win; Node 20.12+).
- Tests: server 48/48 (part return, forgot/reset); e2e 13/13 (part return screen, forgot / reset screens).

## Phase 11 notes (owner's issue list, 17 items, Dec 2026)

Decisions taken where the list left them open (owner can change each in Settings):

- **PAN (1):** asked only when the **cash** in one bill is above `rules.pan_limit` (default ₹2 lakh). Settings → Niyam → "PAN kab maange" can switch to the bill total. CA still to confirm the limit.
- **Girvi (4):** new girvi stays off until the owner turns on Settings → Girvi (licence). New field `girvi.default_rate` (% per month) fills the form; 0 = type it each time. Girvi page shows the owner a link to switch it on.
- **Jama on old udhaar (9):** money goes to the oldest open item first (bills and old udhaar entries together); "Ek bill par" / "Kai bills mein baanto" pick by hand. Old udhaar entries (imported or added by hand, `ref_type: 'opening'`) are now open items too: a payment part points at them with `opening_id`, so each one's baaki goes down. Import undo is refused once a jama sits on its udhaar.
- **Menu order (15, 17):** Dashboard alone on top, then Naya banao (one "Naya bill / quotation" button + purana gold), Roz ka kaam (rate, udhaar, grahak, bills, payments), Khata / maal, Record, Owner.

Done:

- 80 mm thermal (2): a separate one-column receipt (`components/Receipt.jsx`), paper set to 80 mm while it is on. Udhaar print (10): "Udhaar print" (A4) and "Udhaar 80mm" on the grahak page list every open bill / old udhaar with jama and the total.
- Udhaar by hand (3): "+ Udhaar jodo" on the Udhaar page and the grahak page (`POST /udhaar`); owner can remove a hand entry with no jama.
- One New button with Bill / Quotation chosen inside the form (5). Rate board: 24K fills 22K / 18K / 14K at 91.6 / 75 / 58.5 % (Settings → `rate_auto`) (6). Rate history Delete for the owner; deleting the latest entry puts the board back (7). Camera QR scan removed from bill form and stock; labels keep the QR for a USB scanner (8).
- Grahak list filters (11): gaon (new `village` field), type (new `kind`: grahak / party / karigar), udhaar baaki, chalu girvi, search also in pata.
- WhatsApp (12): bill message in the owner's format (multi-line, address, "Kripya seva ka avsar..."); a line whose field is empty is left out. Same rule for udhaar / girvi messages.
- Menu collapses to icons (13, saved per device); Light / Dark / phone setting via "Rang" in the menu (14); Dashboard key numbers above the alerts (16).
- Tests: server 51/51 (new: hand udhaar + oldest-first jama, party filters, rate history delete, PAN by cash / bill); e2e 18/18 (new: 24K auto-fill, thermal receipt, hand udhaar + jama + 80 mm print, party filters, one New button + menu collapse + theme).

## Phase 12 notes (owner: phone layout, Excel lists, register print, Dec 2026)

- **Phone:** dashboard numbers are no longer underlined links, the two big buttons stack, small dashboard tables stay tables. A table that is printed from a phone no longer turns into cards (the card layout is screen-only). Hidden screen-reader labels inside a scrolling table no longer make the page scroll sideways.
- **Excel-style lists (`table.xl`):** grahak / party, udhaar and girvi lists: boxed cells, 1-2-3 numbering, header and the #/naam columns stay in place while the sheet scrolls sideways on a phone. Grahak page has "+ Naya grahak" and "+ Nayi party / karigar" buttons (form opens on top, type pre-chosen).
- **Registers (`components/Register.jsx`):** "Print / PDF" on udhaar, girvi and grahak pages prints a proper register: shop letterhead, filter line, numbered rows, totals, signature. "Gaon-wise print" groups the rows by gaon with a total per gaon. It prints exactly the list on screen (same filter: haalat, gaon, search); the grahak register fetches every page of the filter. Girvi register is A4 landscape.
- **Gaon:** the udhaar and girvi lists now carry the grahak's gaon (`village`) and both pages have a Gaon filter. New girvi form has a Gaon field (saved on the grahak).
- **Less data per bill:** the shop details a document prints with (shop, bank, GST, terms: ~1.5 KB) were copied into every bill, purchase and credit note. Now they are saved once per version in `shopsnapshots` and the document keeps a 16-character id (`data.snap`); a bill went from about 3 KB to 1.5 KB. Old documents keep their copy and still print with it. AI munim drafts are removed after 90 days.
- **Checked:** every screen at 360 / 412 / 768 / 1024 / 1280 px wide (also with the forms and the phone menu open): no button or field lies on another, no button text is cut, nothing sticks out of the screen. Phone: all six grahak tabs show (3 per row) instead of half hidden in a sideways strip; "Menu chhota karo" hidden in the phone menu.

## Phase 13 notes (owner: audit log, overlaps, dead code, Dec 2026)

- **Audit log:** the detail is a wrapped "field value" list instead of one long JSON line; a change shows as `old → new`; a long entry (a deleted bill's copy) stays folded under "N cheezein dekho". A Settings save now logs only the fields that changed (`shop.name: { from, to }`), not the whole form; long text such as a logo picture is logged as its length only.
- **Phone menu:** "« Menu chhota karo" showed as a full-width button inside the open phone menu and did nothing there (a stronger CSS rule overrode the one that hid it). Now hidden on phone; the top button reads "✕ Band karo" while the menu is open. e2e checks both. With that button gone, Dashboard sat right under the logo; the first menu item now keeps an 18px gap.
- **Tags:** a tag next to text or another tag keeps a gap (Users page showed "4:51 pm2FA"). Karigar empty list says where to add one.
- **Dead code removed:** the old MySQL app (`services/`, `shared/`, root `test/`, `scripts/`, Docker files, old root `.env.example`), an unused validator middleware, zod, and a few unused helpers. Root `package.json` now only builds, starts and formats the new app; CI checks formatting too. `migrate-mysql` stays (owner decision).
- **Checked:** server tests 51/51, browser e2e 19/19, every screen at 412 and 1280 px (no errors, no sideways scroll), overlap audit at 360–1280 px with tags included: no issues; lint 0 warnings; prettier clean.

## Phase 14 notes (owner: invoice on one page, at most two, Dec 2026)

- Every invoice printed at least 2 pages: "Hamara Bharosa" (assurance) always had its own page. It is now one line under the bill, above the declaration (Settings label updated).
- Print is tighter than the screen: smaller cell padding, HUID on the item's own line, widest column for the terms, A4 margin 8 mm top/bottom (10 mm sides). Bills with more than 8 lines (items + old gold) use a compact layout (class `dense`).
- **Two proper pages, not a cut:** a bill longer than one page is split by the app itself (`InvoiceDoc`), not by the printer. Page 1: full shop header with "Page 1 / 2", customer, the items that fit, and a last row "Aage page 2 par jaari…". Page 2: its own shop header (invoice no., date, grahak, "Page 2 / 2"), the other items with the total, old gold, totals, bank / terms / signature. How many items go on page 1 is estimated from the text: a long name that wraps counts as two rows (one page: up to 12 rows; page 1 of two: up to 34 rows).
- Measured (A4 PDF, with one old gold line and payments): normal names 1–10 lines = 1 page, 11–40 lines = 2 pages; long names (wrapping) 1–5 = 1 page, 6–25 = 2 pages. Only bigger bills go to a 3rd page. Credit notes still print on their own page after the bill.

## Phase 15 notes (owner: one khata per grahak, Dec 2026)

- **Purana grahak sujhav (`components/PartyPick.jsx`):** in every form that takes a customer's name and mobile (naya bill / quotation, advance, nayi girvi, udhaar jodo, purana gold kharid, naya grahak), typing 3+ letters of a name or 4+ digits of a mobile lists up to 5 matching grahak (naam · mobile · gaon · baaki). "Yahi hain" fills name, mobile, pata, gaon (bill: GSTIN, PAN, state too). When the name and mobile match an old grahak exactly, a green line says "Purana grahak … Isi khate mein judega". ✕ hides the list for that search.
- On "Naya grahak" an old mobile shows "Is mobile se pehle se khata hai" with "Khata kholo" (that form refuses a duplicate mobile anyway).
- The server already keeps one khata per mobile number (`upsertParty`); the suggestions stop the same person being typed in under a second mobile or a different spelling. e2e checks the bill form.

## Phase 16 notes (owner: signature and stamp on prints, Dec 2026)

- **Signature:** Settings → Dukaan → "Signature": choose a photo of the signature on white paper. The app makes the paper clear (keeps the dark ink), crops it, sizes it to at most 600 × 240 and saves it as a PNG data URL in `shop.signature`. The server accepts only a PNG data URL up to 300 KB. It is stored in the settings (served only to logged-in users), not in the public site files. "Signature hatao" removes it.
- **Stamp:** a round seal drawn from the settings (shop name round the top, the last part of the address round the bottom, a star in the middle), stamp-ink blue. Settings → Bill → "Sign ke saath gol mohar" turns it off.
- Both print in every sign box (invoice / quotation, credit note, registers, purchase voucher, karigar and girvi prints): signature over the seal, above "Authorized Signatory". Old bills print the current signature too (it is not part of the saved shop snapshot). Invoice page counts are unchanged.
- The owner's signature photo was cleaned for upload outside the repo; it is not committed.
- Fix (owner: "stamp lag gaya par signature nahi laga"): phone photos have shaded paper. The first version used one fixed brightness cut-off, so the shade counted as ink: the "signature" became the whole grey photo with a tiny sign in the middle. Now each point is compared with the paper brightness around it (the photo shrunk in halves and stretched back), rows/columns with only a speck or two are ignored when cropping, and a see-through PNG counts as white paper. After a photo is chosen the field says to press "Settings save karo" (nothing is saved before that). The e2e uses a shaded square photo and checks the saved sign is cropped to the ink.

## Phase 17 notes (owner: dashboard redesign, "Plan B" galla view, Dec 2026)

- Three dashboard designs were shown on a design canvas (A: "aaj ka kaam" to-do list, B: galla / counter view, C: month view for the owner). The owner chose **B**. A was built first and is kept in git history (commit 5c7fa90) in case parts of it are wanted later.
- The dashboard is now one day (Aaj / Kal / any date): a dark "galla" box with the cash that should be in the drawer (morning cash + cash in − cash out), cash in, UPI / bank in (not in the drawer) and cash out with its reasons; every payment of the day in a table (time, what, cash, UPI / bank, totals); sale, gold / chandi sold, old gold bought, gold and chandi in stock, total udhaar; the rate board as tiles; "Din band karo".
- **Din band karo** (new): count the drawer and save it (`POST /dashboard/close`, model `DayClose`, one per date; counting again replaces it; CA cannot). The app shows "barabar" or the gap (kam / zyada). The next day's morning cash = the last count + the cash of any days after it that were not counted. Until the first count the box says the morning cash is not known and shows only the day's cash in − out.
- Removed from the dashboard (still in their own pages / reports): the 7-day sale chart, girvi and advance cards, the date range. The dashboard API no longer sends them.
- Brought back on the owner's ask: "Khuli quotation" (count, opens the open-quotation list), "Sabse zaroori udhaar" (top 5: name, mobile, Overdue tag, days) and "Haal ke bill" (last 6 with quotation / status tags). The two lists sit under the day's entries; the quotation card is beside them.
- **Kharcha likho** (owner: "kuch bacha hai to bana do"): today's shop expense (chai, majdoori, bijli...) with amount, mode (cash from the galla / UPI / bank) and what it was for (required). It is a payment with source `kharcha`, direction out, no party and no khata entry (`POST /kharcha`, number `KH/<FY>/n`, CA cannot), so the galla, day book, cash book and payment register count it with no report change. A wrong one: the owner presses "Hatao" on its dashboard row (the usual DELETE confirm; audit keeps a copy).
- Owner: "Kharcha likho upar theek nahi lag raha, niche kar do". The button left the top toolbar (only "+ Naya bill" and "Purana gold kharid" stay there); a "Dukaan ka kharcha" card now sits in the right column just above "Din band karo" (today only), and the form opens in that card in one column.

## Phase 18 notes (owner: draft bill, Dec 2026)

- Owner: "bill bana rahe hon aur back ho jaye to hate na, draft section mein jaye, wahan se delete kar sakein". A new bill or quotation is copied to a draft on every change once something is typed (customer, item line or purana gold line); Back, another menu item or closing the tab loses nothing. Menu "Naya banao" → **Draft bill** (`/drafts`, count badge): when, bill / quotation, grahak, gehne + gross; **Kholo** opens the same form filled back, **Hatao** deletes after a confirm. Saving the bill removes its draft. Editing a saved bill makes no draft.
- Drafts live in the browser (`localStorage`, one list per user), not in the database: no server change, nothing half-made in reports. Limit: a draft started on the shop PC is not seen on a phone. Move to the server only if the owner asks for that.

## Phase 19 notes (owner's bill list, Dec 2026)

- **Bill delete and numbers.** Owner first asked to renumber all later bills after a delete; told that printed bills and GSTR-1 would then not match, owner chose: only when the deleted bill is the newest of its series does the counter step back (next bill takes the same number, no gap). An older bill deleted keeps its gap; numbers already given out never change. Done atomically in `deleteBill` (counter `n` decremented only if it still equals that bill's number).
- **Chandi: one rate, no purity mark** (owner chose "sirf bikne wali chandi"). `SILVER_PURITIES = ['999']`; the server turns every chandi sale line into `999` (old drafts / AI / stock 925 still bill). The rate board has one "Chandi (ek rate)" box; old 925 / 800 rate rows stay in the database but are hidden. A chandi line has "Kaun si chandi / brand" (free text, `brand`, up to 40 letters) printed where gold prints its karat. Purani chandi kharid keeps its purity % (fine weight needs it). Old bills (no `brand` field) still print their purity. Stock / labels / search show plain "Chandi" for new items, old items keep "Chandi 925". Rate fix (advance) on chandi has no purity choice either.
- **Defaults** (Settings → "Naya bill"): gold making ₹/g, chandi making ₹/g, hallmark ₹ per gold line; filled into every new line (0 = empty). Purana gold line now takes the wastage/cut default from Settings → Purana gold (it was fixed at 2 % in the form).
- **Bill form:** new gold line, stock form and rate-fix form start at 18K. Naam before mobile. Discount is the last box of a line (after rate). Top row: Bill / Quotation, then Customer / B2B buyer (GSTIN box only for B2B; a customer bill sends no GSTIN), then State (all GST states, Uttar Pradesh default; replaces the "state code" box).
- **Menu:** the Udhaar and Girvi items moved up into "Naya banao" (owner: "do jaise button nahi chahiye", so no extra "Nayi girvi" / "Udhaar jodo" items; that first try was undone). CA still sees them (only the bill / kharid / draft items there are hidden for CA). Settings is the last item of the menu.
- **Discount: one for the whole bill** (owner: "sab products pe alag alag nahi"). The per-line discount box is gone; "Discount ₹ (poore bill par)" sits in the Hisaab card. The server splits it over the lines by their amount (left-over paisa on the biggest line), so each line's taxable value, GSTR-1 / HSN and the staff discount limit work as before; the print shows Sub total, Less: discount, Taxable. Calls without `discount` (quotation → invoice, AI drafts) keep their line discounts.

## Outside copy check (Dec 2026)

- Owner shared `Glgs-llp-main.zip` (said a developer is building on it). Every file matches commit `7db9496` (PR #27 merge, 13-12-2026) exactly: no new work in it. It lacks PR #28 / #29 (signature + stamp, galla dashboard, din band, kharcha). A full project write-up for that developer (screens, design, tech, issues) is the doc "GLGS Jewellers app: poora project aur zip project se tulna". Anyone working on the app must clone GitHub `main`, not the zip; pushing the zip's code to `main` would roll the live site back.

## Deploy notes (Hostinger Business hosting)

- Live site: `https://pirento-blank.online` (was the temporary `full-lightcoral-opossum-36.hostingersite.com`; Node 22, build script `build`, entry `server/src/server.js`, auto-deploy on push to `main`). The other site on the account belongs to another project; leave it alone.
- Hostinger's loader `require()`s the entry file, so `server/src/server.js` must have no top-level `await` (it failed with `ERR_REQUIRE_ASYNC_MODULE`). Startup now runs in `connectDb().then(...)`.
- The app reads only `MONGODB_URI` (user and password inside it, database `/glgs`); separate `MONGODB_USERNAME` / `MONGODB_PASSWORD` are not used. Production also needs `JWT_SECRET` (32+ chars) and `SETUP_KEY`.

## Open questions for the owner

- Installable PWA, printer + scanner models (see blueprint map).
- CA: confirm the PAN limit and cash vs bill-total rule (Settings → Niyam). Girvi licence + default byaaj dar before turning on new girvi.
- Set `APP_URL=https://pirento-blank.online` in hPanel before turning on password-reset email (`SMTP_URL`).
