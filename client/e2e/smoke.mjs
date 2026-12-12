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
  env: { ...process.env, NODE_ENV: 'development', PORT: String(PORT), MONGODB_URI: rs.getUri('glgs'), BACKUP_DIR: 'test-backups' },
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
  await page.click('form button.btn.primary');
  await page.waitForTimeout(500);
});
let billUrl;
await step('bill with udhaar', async () => {
  await page.goto(B + '/new/invoice');
  await page.fill('#c-mobile', '9876543210');
  await page.fill('#c-name', 'Ramesh Kumar');
  await page.locator('input[placeholder="0.000"]').first().fill('10');
  await page.locator('[aria-label=Amount]').last().fill('50000');
  await click('Save aur print');
  await page.waitForURL(/\/bills\/[0-9a-f]{24}/);
  billUrl = page.url();
  const t = await page.locator('.doc').first().innerText();
  if (!t.includes('1,23,600.00') || !t.includes('73,600.00')) throw new Error('bill total / balance wrong');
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
await step('karigar fine weight', async () => {
  await page.goto(B + '/karigars');
  await page.fill('#kn', 'Suresh');
  await click('Karigar jodo');
  await page.waitForURL(/karigars\/[0-9a-f]{24}/);
  await page.fill('#kt-gross', '20');
  await click('Entry save karo');
  await page.waitForSelector('.kpi.dark b:has-text("19.900 g")');
});
await step('settings save', async () => {
  await page.goto(B + '/settings');
  await page.fill('#s-bill-edit_days', '7');
  await click('Settings save karo');
  await page.waitForSelector('.savebar .msg-ok');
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
await step('every screen opens', async () => {
  const bad = [];
  for (const r of [
    '/',
    '/new/quotation',
    '/new/purchase',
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

if (errs.length) console.log('\nPage errors:\n' + errs.join('\n'));
await browser.close();
srv.kill();
await rs.stop();
process.exit(failed || errs.length ? 1 : 0);
