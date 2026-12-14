// End-to-end smoke test: empty in-memory MongoDB → real server with the built client → a browser does the daily work.
// Run from client/: npm run build && node e2e/smoke.mjs
// Needs: server dev dependencies installed (mongodb-memory-server) and Playwright with Chromium
// (npm i --no-save playwright && npx playwright install chromium). Exits 1 if any step fails or the page logs an error.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const need = createRequire(root + 'server/package.json');
const { MongoMemoryReplSet } = need('mongodb-memory-server');
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright').then(m => m.default || m);
const { totp } = await import(root + 'server/src/utils/totp.js');

const PORT = 3099,
  B = `http://localhost:${PORT}`;
const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
const srv = spawn('node', ['src/server.js'], {
  cwd: root + 'server',
  env: {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(PORT),
    MONGODB_URI: rs.getUri('glgs'),
    BACKUP_DIR: 'test-backups',
    // email on, to a closed port: the send fails in the background (logged), the screens still work
    SMTP_URL: 'smtp://127.0.0.1:1',
    APP_URL: B,
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});
for (let i = 0; i < 40; i++) {
  if (
    await fetch(B + '/api/v1/auth/status').then(
      r => r.ok,
      () => false,
    )
  )
    break;
  await new Promise(r => setTimeout(r, 500));
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errs = [];
let failed = 0;
// The first refresh (no cookie yet) and the 2FA gate are expected 401/403s.
const expected = u => /\/auth\/refresh$|\/udhaar\/summary$/.test(u);
page.on('pageerror', e => errs.push(`[pageerror ${page.url()}] ${e.message}`));
page.on('response', r => r.url().includes('/api/') && r.status() >= 400 && !expected(r.url()) && errs.push(`[http ${r.status()}] ${r.url()}`));
page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'test' : undefined));
const step = async (name, fn) => {
  try {
    await fn();
    console.log('OK  ', name);
  } catch (x) {
    failed++;
    console.log('FAIL', name, x.message.split('\n')[0]);
  }
};
const click = t => page.click(`button:has-text("${t}")`);

await step('owner setup + 2FA + backup codes', async () => {
  await page.goto(B);
  await page.fill('input[name=name]', 'Owner Test');
  await page.fill('input[name=email]', 'owner@example.com');
  await page.fill('input[name=password]', 'Sona-Chandi-2026!x');
  await page.fill('input[name=password2]', 'Sona-Chandi-2026!x');
  await click('Owner account banao');
  await click('2FA chalu karo');
  await page.fill('input[name=code]', totp((await page.textContent('code.secret')).trim()));
  await click('Pakka karo');
  await page.waitForSelector('pre.codes');
  await click('Aage badho');
  await page.waitForSelector('.dash');
});
await step('rates', async () => {
  await page.goto(B + '/rates');
  await page.fill('input[name="gold.22K"]', '12000');
  await page.fill('input[name="gold.18K"]', '9800'); // new bill lines start at 18K
  await page.click('form button.btn.primary');
  await page.waitForTimeout(500);
});
await step('rate board: 24K fills 22K / 18K / 14K', async () => {
  await page.goto(B + '/rates');
  await page.fill('input[name="gold.24K"]', '13000');
  const v = await page.inputValue('input[name="gold.22K"]');
  if (v !== '11908') throw new Error('22K = ' + v);
  if ((await page.inputValue('input[name="gold.14K"]')) !== '7605') throw new Error('14K not filled');
});
let billUrl;
await step('bill with udhaar', async () => {
  await page.goto(B + '/new/invoice');
  await page.fill('#c-mobile', '9876543210');
  await page.fill('#c-name', 'Ramesh Kumar');
  await page.locator('input[placeholder="0.000"]').first().fill('10');
  await page.selectOption('select[aria-label=Purity]', '22K'); // new lines start at 18K
  await page.locator('[aria-label=Amount]').last().fill('50000');
  await click('Save aur print');
  await page.waitForURL(/\/bills\/[0-9a-f]{24}/);
  billUrl = page.url();
  const t = await page.locator('.doc').first().innerText();
  if (!t.includes('1,23,600.00') || !t.includes('73,600.00')) throw new Error('bill total / balance wrong');
});
await step('draft: adhura bill Back par Draft bill mein; kholo; hatao', async () => {
  // in-app moves only (as the shop uses it): two page loads at once would race the login refresh
  await page.locator('a.nav:has-text("Naya bill")').click();
  await page.fill('#c-name', 'Draft Wala');
  await page.locator('input[placeholder="0.000"]').first().fill('5');
  await page.goBack();
  await page.waitForURL(/\/bills\//);
  await page.locator('a.nav:has-text("Draft bill")').click();
  await page.waitForSelector('td:has-text("Draft Wala")');
  if ((await page.locator('main tbody tr').count()) !== 1) throw new Error('the saved bill left a draft behind');
  await click('Kholo');
  await page.waitForURL(/\/new\/invoice$/);
  if ((await page.inputValue('#c-name')) !== 'Draft Wala') throw new Error('draft not filled back');
  await page.locator('a.nav:has-text("Draft bill")').click();
  await click('Hatao');
  await page.waitForSelector('text=Koi adhura bill nahi hai');
});
await step('jama against the bill', async () => {
  await page.goto(B + '/udhaar');
  await page.locator('a:has-text("Ramesh")').first().click();
  await click('Jama karo');
  await page.fill('#ja', '20000');
  await page.locator('form:has(#ja) button.btn.primary').click();
  await page.waitForSelector('text=ab baaki ₹53,600.00');
});
await step('payments register shows the jama', async () => {
  await page.goto(B + '/payments');
  await page.waitForSelector('td:has-text("Khata jama")');
  await page.waitForSelector('text=Aaya ₹70,000.00');
});
await step('quotation converts with rate comparison', async () => {
  await page.goto(B + '/new/quotation');
  await page.fill('#c-mobile', '9876543210');
  await page.fill('#c-name', 'Ramesh Kumar');
  await page.locator('input[placeholder="0.000"]').first().fill('5');
  await page.locator('button.btn.primary:has-text("Save")').first().click();
  await page.waitForURL(/\/bills\/[0-9a-f]{24}/);
  const qUrl = page.url();
  await click('Invoice banao');
  await page.waitForSelector('th:has-text("Aaj ka rate /g")');
  await page.locator('form:has(th) button.btn.primary').click();
  await page.waitForURL(u => u.href !== qUrl && /\/bills\/[0-9a-f]{24}$/.test(u.pathname));
  await page.waitForSelector('text=Tax Invoice');
});
await step('part return of one line', async () => {
  await page.goto(B + '/new/invoice');
  await page.fill('#c-mobile', '9876543210');
  await page.fill('#c-name', 'Ramesh Kumar');
  await click('+ Gold line');
  const wt = page.locator('input[placeholder="0.000"][aria-label="Gross weight"]');
  await wt.nth(0).fill('10');
  await wt.nth(1).fill('2');
  await click('Save aur print');
  await page.waitForURL(/\/bills\/[0-9a-f]{24}/);
  await click('Wapsi (credit note)');
  await page.locator('form:has(#rtr) input[type=checkbox]').first().uncheck();
  await page.fill('#rtr', 'size chhota');
  await page.locator('form:has(#rtr) button.btn.danger').click();
  await page.waitForSelector('text=KUCH SAAMAAN WAPAS');
  await page.waitForSelector('a:has-text("CN/")');
  if (!(await page.locator('.doc').last().innerText()).includes('se ye saamaan wapas liya gaya')) throw new Error('credit note lines missing');
});
await step('thermal 80mm receipt for the bill', async () => {
  await page.goto(billUrl);
  await click('80mm thermal');
  const t = await page.locator('.rcpt').innerText();
  if (!t.includes('TAX INVOICE') || !t.includes('Baaki')) throw new Error('receipt text');
  if (!(await page.evaluate(() => [...document.querySelectorAll('style')].some(x => x.textContent.includes('80mm'))))) throw new Error('no 80mm page');
});
await step('udhaar by hand, jama pays it, 80mm udhaar print', async () => {
  await page.goto(B + '/udhaar');
  await click('+ Udhaar jodo');
  await page.fill('#ua-name', 'Mohan Lal');
  await page.fill('#ua-mobile', '9812345670');
  await page.fill('#ua-village', 'Rampur');
  await page.fill('#ua-amount', '5000');
  await page.fill('#ua-bill_no', 'P-7');
  await click('Udhaar save karo');
  await page.waitForURL(/\/udhaar\/[0-9a-f]{24}/);
  await page.waitForSelector('text=purana udhaar');
  await click('Jama karo');
  await page.fill('#ja', '2000');
  await page.locator('form:has(#ja) button.btn.primary').click();
  await page.waitForSelector('text=ab baaki ₹3,000.00');
  await page.evaluate(() => (window.print = () => {}));
  await click('Udhaar 80mm');
  const t = await page.locator('.rcpt').textContent();
  if (!t.includes('P-7') || !t.includes('KUL UDHAAR') || !t.includes('3,000.00')) throw new Error('udhaar receipt');
});
await step('dashboard galla: entries of the day, din band with the expected cash shows "barabar"', async () => {
  await page.goto(B + '/');
  await page.waitForSelector('.galla');
  await page.waitForSelector('.dmain td:has-text("Udhaar jama")');
  // the three lists: open quotations, the most urgent udhaar, the latest bills
  await page.waitForSelector('a.dquote:has-text("Khuli quotation")');
  await page.waitForSelector('.dmain section:has-text("Sabse zaroori udhaar") td a:has-text("Mohan Lal")');
  await page.waitForSelector('.dmain section:has-text("Haal ke bill") tbody tr');
  // a cash kharcha shows in the entries and is part of the galla before the count
  await click('Kharcha likho');
  await page.fill('#kh-amount', '50');
  await page.fill('#kh-note', 'Chai');
  await click('Kharcha save karo');
  await page.waitForSelector('.dmain td:has-text("Kharcha") .sub:has-text("Chai")');
  const expected = (await page.locator('.galla-main b').textContent()).replace(/[₹,]/g, '');
  await page.fill('#din-cash', expected);
  await click('Hisaab milao');
  await page.waitForSelector('.dinband .ok:has-text("Hisaab barabar")');
  await click('Kal');
  await page.waitForSelector('h1:has-text("Galla:")');
  // yesterday was never counted, today's count does not change yesterday's morning cash
  await page.waitForSelector('.galla-main small:has-text("Subah ka cash abhi pata nahi")');
});
await step('party filters: gaon and udhaar baaki', async () => {
  await page.goto(B + '/parties?village=Rampur&has=udhaar');
  await page.waitForSelector('td a:has-text("Mohan Lal")');
  if ((await page.locator('tbody tr').count()) !== 1) throw new Error('filter not applied');
});
await step('naya grahak button; numbered sheet; udhaar register print with gaon filter', async () => {
  await page.goto(B + '/parties');
  await click('+ Naya grahak');
  await page.fill('#na', 'Geeta Devi');
  await page.fill('#nm', '9812345111');
  await page.fill('#nv', 'Rampur');
  await click('Save karo');
  await page.waitForURL(/\/parties\/[0-9a-f]{24}/);
  await page.goto(B + '/parties?village=Rampur');
  await page.waitForSelector('table.xl td.sn:has-text("2")');
  await page.goto(B + '/udhaar');
  await page.locator('label.pill:has-text("Sab")').click();
  await page.selectOption('#ug', 'Rampur');
  await page.evaluate(() => (window.print = () => {}));
  await click('Gaon-wise print');
  const t = await page.locator('.reg').innerText();
  if (!t.includes('Udhaar Register') || !t.includes('Mohan Lal') || !t.includes('Gaon: Rampur') || t.includes('Ramesh')) throw new Error('register');
});
await step('one New button: bill or quotation inside; menu collapse; light / dark', async () => {
  await page.goto(B + '/new/invoice');
  await page.locator('label.pill:has-text("Quotation")').click();
  await page.waitForSelector('h1:has-text("Nayi quotation")');
  await click('« Menu chhota karo');
  await page.waitForSelector('.shell.small');
  await page.locator('.collapse-btn').click();
  // phone: the menu opens and closes from one button; "Menu chhota karo" is not shown there
  await page.setViewportSize({ width: 412, height: 800 });
  await page.locator('button.menu-btn').click();
  await page.waitForSelector('button.menu-btn:has-text("Band karo")');
  if (await page.locator('.collapse-btn').isVisible()) throw new Error('collapse button on phone');
  await page.locator('button.menu-btn').click();
  await page.waitForSelector('.side a.nav', { state: 'hidden' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('button:has-text("Rang:")').click();
  if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'light') throw new Error('theme');
});
await step('karigar fine weight', async () => {
  await page.goto(B + '/karigars');
  await page.fill('#kn', 'Suresh');
  await click('Karigar jodo');
  await page.waitForURL(/karigars\/[0-9a-f]{24}/);
  await page.fill('#kt-gross', '20');
  await click('Entry save karo');
  await page.waitForSelector('.kpi.dark b:has-text("19.900 g")');
});
await step(
  'naya bill: naam pehle, Customer / B2B, state UP, chandi brand, Settings ke default; ek discount poore bill par; menu mein Udhaar / Girvi upar, ek hi baar',
  async () => {
    await page.goto(B + '/settings');
    await page.fill('#s-newbill-gold_making', '500');
    await page.fill('#s-newbill-hallmark', '45');
    await click('Settings save karo');
    await page.waitForSelector('.savebar .msg-ok');
    await page.goto(B + '/new/invoice');
    await page.waitForSelector('#c-name');
    const ids = await page.$$eval('#c-name, #c-mobile', els => els.map(e => e.id));
    if (ids.join() !== 'c-name,c-mobile') throw new Error('naam should come before mobile: ' + ids);
    if ((await page.inputValue('select[aria-label=Purity]')) !== '18K') throw new Error('default purity not 18K');
    if ((await page.inputValue('[aria-label=Making]')) !== '500.00') throw new Error('gold making default not filled');
    if ((await page.inputValue('[aria-label="Hallmark ₹"]')) !== '45.00') throw new Error('hallmark default not filled');
    if ((await page.inputValue('select[aria-label="Grahak ka state"]')) !== '09') throw new Error('state not UP');
    if (await page.locator('#c-gstin').count()) throw new Error('GSTIN shown for a customer');
    await page.locator('label.pill:has-text("B2B buyer")').click();
    await page.waitForSelector('#c-gstin');
    await click('+ Chandi line');
    await page.waitForSelector('input[aria-label="Kaun si chandi / brand"]');
    if (await page.locator('[aria-label="Discount ₹"]').count()) throw new Error('discount still on each line');
    await page.locator('input[placeholder="0.000"][aria-label="Gross weight"]').first().fill('10');
    await page.fill('#b-disc', '100');
    await page.waitForSelector('.sumbox td:has-text("Discount (−)")');
    const menu = await page.locator('nav[aria-label="Naya banao"] a.nav').allInnerTexts();
    if (!menu.some(t => t.startsWith('Udhaar')) || !menu.includes('Girvi')) throw new Error('Udhaar / Girvi not in Naya banao: ' + menu);
    if ((await page.locator('a.nav[href="/udhaar"]').count()) !== 1 || (await page.locator('a.nav[href="/girvi"]').count()) !== 1)
      throw new Error('menu item twice');
    // Settings is the last item of the menu
    if ((await page.locator('a.nav').last().innerText()).trim() !== 'Settings') throw new Error('Settings not last in menu');
  },
);
await step('settings save', async () => {
  await page.goto(B + '/settings');
  await page.fill('#s-bill-edit_days', '7');
  await click('Settings save karo');
  await page.waitForSelector('.savebar .msg-ok');
});
await step('signature upload in Settings; old bill shows signature and stamp', async () => {
  // a phone-like photo: square, paper shaded from light to grey, one pen stroke in the middle
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 300;
    c.height = 300;
    const g = c.getContext('2d');
    const shade = g.createLinearGradient(0, 0, 300, 300);
    shade.addColorStop(0, '#d8d4cc');
    shade.addColorStop(1, '#8c8780');
    g.fillStyle = shade;
    g.fillRect(0, 0, 300, 300);
    g.strokeStyle = '#1e2878';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(20, 170);
    g.bezierCurveTo(80, 100, 160, 220, 280, 130);
    g.stroke();
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.goto(B + '/settings');
  await page.setInputFiles('#s-shop-signature', { name: 'sign.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.waitForSelector('img.sign-preview');
  // cropped to the ink, not the whole shaded photo
  const [w, h] = await page.$eval('img.sign-preview', i => [i.naturalWidth, i.naturalHeight]);
  if (w < 2 * h) throw new Error(`signature not cropped to the ink: ${w}x${h}`);
  await click('Settings save karo');
  await page.waitForSelector('.savebar .msg-ok');
  await page.goto(billUrl);
  await page.waitForSelector('.signbox img.sign');
  await page.waitForSelector('.signbox svg.seal');
});
await step('user create', async () => {
  await page.goto(B + '/users');
  await page.fill('#ue', 'staff1@example.com');
  await page.fill('#up', 'Temp-Pass-9921');
  await click('User jodo');
  await page.waitForSelector('.msg-ok');
});
await step('report CSV', async () => {
  await page.goto(B + '/reports/bills');
  const [dl] = await Promise.all([page.waitForEvent('download'), click('Excel download')]);
  if (!dl.suggestedFilename().endsWith('.csv')) throw new Error('no csv');
});
await step('purana grahak: naam likhte hi sujhav, chunne par mobile bhar jata hai', async () => {
  await page.goto(B + '/new/invoice');
  await page.fill('#c-name', 'Mohan');
  await page.locator('.pp-row:has-text("Mohan Lal")').click();
  if (!/^\d{10}$/.test(await page.inputValue('#c-mobile'))) throw new Error('mobile not filled');
  await page.waitForSelector('.pp-ok:has-text("Purana grahak")');
});
await step('every screen opens', async () => {
  const bad = [];
  for (const r of [
    '/',
    '/new/quotation',
    '/new/purchase',
    '/drafts',
    '/bills',
    '/quotations',
    '/purchases',
    '/payments',
    '/parties',
    '/advances',
    '/advances/new',
    '/girvi',
    '/stock',
    '/labels',
    '/reports/gst',
    '/search?q=ram',
    '/import',
    '/audit',
    '/ai',
    '/backup',
    '/account',
    billUrl.slice(B.length),
  ]) {
    await page.goto(B + r);
    await page.waitForLoadState('networkidle');
    if (!(await page.locator('main').innerText()).trim()) bad.push(r);
  }
  if (bad.length) throw new Error('empty: ' + bad.join(' '));
});

await step('forgot password screens (logged out)', async () => {
  const p2 = await (await browser.newContext()).newPage();
  await p2.goto(B + '/');
  await p2.click('button:has-text("Password bhool gaye?")');
  await p2.fill('input[name=email]', 'nobody@example.com');
  await p2.click('button:has-text("Reset link bhejo")');
  await p2.waitForSelector('text=link bhej diya hai');
  await p2.goto(B + '/reset-password?token=wrong-token');
  await p2.fill('input[name=password]', 'Brand-new-pass-77');
  await p2.fill('input[name=password2]', 'Brand-new-pass-77');
  await p2.click('button:has-text("Password badlo")');
  await p2.waitForSelector('text=Link galat hai');
});

if (errs.length) console.log('\nPage errors:\n' + errs.join('\n'));
await browser.close();
srv.kill();
await rs.stop();
process.exit(failed || errs.length ? 1 : 0);
