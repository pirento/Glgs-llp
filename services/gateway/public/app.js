// GLGS billing app (the screen after login). Plain JavaScript, no framework.
//
// How it works:
//  - The address after # decides the page (#/udhaar, #/bill/12 ...). `routes` maps it to a function.
//  - Each page function fetches data with api(), then writes HTML into <main>.
//  - Helpers at the top: esc() makes text safe for HTML, M() shows paise as rupees, W() shows mg as grams,
//    table() draws a table, top() draws the page title with buttons.
//  - The same calculation engine as the server (shared/calc.js) runs here, so the bill total on screen
//    is exactly the total the server will save.
import { fmtMoney, fmtWt, inWords, GOLD_PURITIES, SILVER_PURITIES } from '/calc.js';
import { loadClerk, token } from '/clerk.js';

const main = document.getElementById('main');
// Make any text safe to put inside HTML (a customer called <b> stays plain text).
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Paise -> '1,23,456.00' (Indian grouping).
const M = p => fmtMoney(Number(p || 0));
// Milligram -> grams with 3 decimals.
const W = mg => fmtWt(Number(mg || 0));
// Today's date in India (YYYY-MM-DD), whatever the computer's time zone.
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const MODES = ['cash', 'upi', 'card', 'bank', 'cheque'];
const MODE_NAME = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank/NEFT', cheque: 'Cheque', advance: 'Advance' };
let ME = null,
  S = null; // logged-in user, shop settings (for WhatsApp messages)
// WhatsApp: opens the chat with the message filled in (no API, no cost). The person presses Send.
const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);
const waLink = (mobile, text) => `https://wa.me/${/^\d{10}$/.test(mobile || '') ? '91' + mobile : ''}?text=${encodeURIComponent(text)}`;
const waBtn = (mobile, text, label = 'WhatsApp') =>
  mobile ? `<a class="btn wa small" target="_blank" rel="noopener" href="${esc(waLink(mobile, text))}">${label}</a>` : '';

// Call our server with the login token. Turns every failure into an Error with a Hinglish message.
// 401 / missing 2FA -> back to the login page.
// NAV goes up on every page change. A page's read (GET) that comes back after the user has moved on stops there quietly,
// so a slow old page can never draw itself over the new one. Saves (POST/PUT/DELETE) always finish.
let NAV = 0;
async function api(url, opts = {}) {
  const nav = NAV;
  const r = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await token()) },
    body: opts.body && JSON.stringify(opts.body),
  }).catch(() => {
    throw new Error('Internet nahi chal raha. Net aane par dobara try karo (kuch save nahi hua).');
  });
  if (r.status === 401) {
    location.href = '/';
    throw new Error('Login karo');
  }
  if (nav !== NAV && !opts.method && !opts.keep) return new Promise(() => {});
  if (opts.raw && r.ok) return r;
  const d = await r.json().catch(() => ({}));
  if (r.status === 403 && ['mfa_required', 'not_invited', 'inactive'].includes(d.code)) {
    location.href = '/';
    throw new Error(d.error);
  }
  if (!r.ok) throw new Error(d.error || 'Dikkat aayi');
  return d;
}
// CSV / template downloads go through fetch too, so the login token is a header, never a cookie.
async function download(url) {
  const r = await api(url, { raw: true });
  const name = (r.headers.get('Content-Disposition') || '').match(/filename="?([^";]+)"?/)?.[1] || 'report.csv';
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await r.blob()), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
// Print buttons: data-print (no inline onclick, so the page can forbid inline scripts).
document.addEventListener('click', e => {
  if (e.target.closest('[data-print]')) print();
});
document.addEventListener('click', e => {
  const a = e.target.closest('[data-dl]');
  if (!a) return;
  e.preventDefault();
  download(a.dataset.dl).catch(x => alert(x.message));
});
// Short forms for saving.
const post = (url, body) => api(url, { method: 'POST', body });
const put = (url, body) => api(url, { method: 'PUT', body });
const del = (url, word) => api(url, { method: 'DELETE', body: { confirm: word } });
// Delete = two steps: a Yes/No box, then typing DELETE (the server checks the word again). Returns the word or null.
function sureDelete(what) {
  if (!confirm(`${what} delete karna hai?\n\nIske saath iska paisa, khata aur stock ki entry bhi hat jayegi. Ye wapas nahi aata (audit log mein copy rahegi).`))
    return null;
  const t = prompt('Dobara pakka karo: neeche DELETE likho (bade aksharon mein).');
  if (t === null) return null;
  if (t.trim() !== 'DELETE') {
    alert('DELETE nahi likha, isliye kuch delete nahi hua.');
    return null;
  }
  return 'DELETE';
}
// Who may do what: owner everything, staff no owner pages, CA read-only.
const isOwner = () => ME.role === 'owner';
const canWrite = () => ME.role !== 'ca';
// Page title row with buttons on the right.
const top = (title, actions = '') => `<div class="top"><h1>${esc(title)}</h1><div class="toolbar">${actions}</div></div>`;
// Draw a table. cols = header names, rows = ready <tr> strings, opts.num = right-aligned (number) columns.
const table = (
  cols,
  rows,
  opts = {},
) => `<div class="scroll"><table><thead><tr>${cols.map((c, i) => `<th class="${opts.num?.includes(i) ? 'n' : ''}">${esc(c)}</th>`).join('')}</tr></thead>
  <tbody>${rows.length ? rows.join('') : `<tr><td colspan="${cols.length}" style="color:var(--muted)">${esc(opts.empty || 'Abhi kuch nahi hai')}</td></tr>`}</tbody></table></div>`;
// <option> for a select, marked selected when it matches.
const opt = (v, label, sel) => `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${esc(label)}</option>`;
// All fields of a form as { name: value }.
const form = el => Object.fromEntries(new FormData(el));
// Show a success (green) or error (red) message in a small element.
function flash(el, msg, ok) {
  el.textContent = msg;
  el.className = ok ? 'msg-ok' : 'err';
}

// ---------------- router ----------------
const routes = [
  [/^\/$/, dashboard],
  [/^\/rates$/, rates],
  [/^\/new\/(invoice|quotation)$/, billForm],
  [/^\/new\/purchase$/, purchaseForm],
  [/^\/edit\/bill\/(\d+)$/, billEdit],
  [/^\/edit\/purchase\/(\d+)$/, purchaseEdit],
  [/^\/bills\/(invoice|quotation)$/, billList],
  [/^\/bill\/(\d+)$/, billView],
  [/^\/purchases$/, purchaseList],
  [/^\/purchase\/(\d+)$/, purchaseView],
  [/^\/parties$/, parties],
  [/^\/party\/(\d+)$/, partyView],
  [/^\/udhaar(?:\/(\d+))?$/, udhaar],
  [/^\/advance$/, advanceList],
  [/^\/advance\/new$/, () => advanceForm()],
  [/^\/advance\/(\d+)$/, advanceView],
  [/^\/girvi$/, girvi],
  [/^\/girvi\/(\d+)$/, girviView],
  [/^\/reports(?:\/(\w+))?$/, reports],
  [/^\/search\/(.+)$/, searchPage],
  [/^\/stock$/, stockView],
  [/^\/labels\/([\d,]+)$/, labelsView],
  [/^\/karigar$/, karigarList],
  [/^\/karigar\/(\d+)$/, karigarView],
  [/^\/import$/, importView],
  [/^\/settings$/, settings],
  [/^\/users$/, users],
  [/^\/audit$/, auditView],
  [/^\/ai$/, aiView],
  [/^\/backup$/, backupView],
];
let PARAMS = new URLSearchParams(); // filters after ? in the address, for the current page
// Detail page path prefix -> the menu item that should stay highlighted.
const NAV_PARENT = {
  '/reports/': '/reports',
  '/bill/': '/bills/invoice',
  '/edit/bill/': '/bills/invoice',
  '/purchase/': '/purchases',
  '/edit/purchase/': '/purchases',
  '/party/': '/parties',
  '/udhaar/': '/udhaar',
  '/advance/': '/advance',
  '/girvi/': '/girvi',
  '/karigar/': '/karigar',
  '/labels/': '/stock',
};
// Draw the page for the current address. Runs on every address change.
// Spinner + skeleton while a page loads; CSS shows it only after 150 ms, so fast pages never flicker.
const LOADER =
  '<div class="loading" role="status"><div class="lrow"><span class="spin" aria-hidden="true"></span>Load ho raha hai…</div><div class="sk" aria-hidden="true"><i></i><i></i><i></i><i></i></div></div>';

async function route() {
  NAV++;
  // "#/reports/bills?from=...&q=..." -> path "/reports/bills", filters in PARAMS
  const [path, query = ''] = (location.hash.slice(1) || '/').split('?');
  PARAMS = new URLSearchParams(query);
  closeSearch();
  document.body.classList.remove('thermal', 'colour');
  main.oninput = main.onchange = main.onclick = null;
  document.querySelector('.side').classList.remove('open');
  document.getElementById('menu').setAttribute('aria-expanded', 'false');
  // Highlight the menu item of this page. Detail pages light up their list page (bill 12 -> Bills).
  const menuPath = Object.entries(NAV_PARENT).find(([prefix]) => path.startsWith(prefix))?.[1] || path;
  document.querySelectorAll('a.nav').forEach(a => {
    const on = a.getAttribute('href') === '#' + menuPath;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) {
      main.innerHTML = LOADER;
      try {
        await fn(...m.slice(1));
      } catch (e) {
        main.innerHTML = `<p class="err">${esc(e.message)}</p>`;
      }
      main.focus({ preventScroll: true });
      return;
    }
  }
  main.innerHTML = '<p>Page nahi mila.</p>';
}

// ---------------- dashboard ----------------
// Short rupees for chart labels: ₹4.67L, ₹38.1K, ₹950.
const shortRs = p => {
  const v = Number(p || 0) / 100;
  if (!v) return '';
  if (v >= 1e5) return '₹' + +(v / 1e5).toFixed(2) + 'L';
  if (v >= 1e3) return '₹' + +(v / 1e3).toFixed(1) + 'K';
  return '₹' + Math.round(v);
};
async function dashboard() {
  const d = await api('/api/dashboard');
  const modeIn = m => d.modes.filter(x => x.mode === m && x.direction === 'in').reduce((s, x) => s + Number(x.amt), 0);
  const paidOut = d.modes.filter(x => x.direction === 'out').reduce((s, x) => s + Number(x.amt), 0);
  const rate = (metal, p) => d.rates.find(r => r.metal === metal && r.purity === p);
  const hr = new Date().getHours(),
    hello = hr < 12 ? 'Suprabhat' : hr < 17 ? 'Namaste' : 'Shubh sandhya';
  const stale = !rate('gold', '22K') || rate('gold', '22K').updated_at.slice(0, 10) !== d.date;
  const days = Array.from({ length: 7 }, (_, i) => new Date(new Date(d.date).getTime() - (6 - i) * 864e5).toISOString().slice(0, 10));
  const week = days.map(x => ({ date: x, ...(d.week.find(w => w.date === x) || { n: 0, total: 0 }) }));
  const max = Math.max(1, ...week.map(w => Number(w.total)));
  const weekTotal = week.reduce((s, w) => s + Number(w.total), 0),
    weekBills = week.reduce((s, w) => s + Number(w.n), 0);
  const wd = x => new Date(x + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' });
  const order = r => (r.metal === 'gold' ? 0 : 10) + [...GOLD_PURITIES, ...SILVER_PURITIES].indexOf(r.purity);
  const lastRate = d.rates
    .map(r => String(r.updated_at))
    .sort()
    .pop();
  const otherIn = modeIn('upi') + modeIn('card') + modeIn('bank') + modeIn('cheque'),
    a = d.advance;
  const stat = (label, value, small, cls = '') => `<div class="dstat ${cls}"><span>${label}</span><b>${value}</b><small>${small}</small></div>`;
  main.innerHTML = `<div class="dash">
    <div class="top"><div><p class="muted" style="margin:0">${hello}, ${esc(ME.name)} · ${new Date(d.date).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
      <h1>Aaj ka hisaab</h1></div><div class="toolbar">${canWrite() ? '<a class="btn primary" href="#/new/invoice">+ Naya bill</a><a class="btn" href="#/new/quotation">Quotation</a><a class="btn" href="#/new/purchase">Purana gold kharid</a>' : ''}</div></div>
    ${stale ? `<div class="banner">Aaj ka rate abhi update nahi hua. ${isOwner() ? '<a class="btn small primary" href="#/rates">Rate daalo</a>' : 'Owner se rate daalne ko kaho.'}</div>` : ''}
    <div class="dstats">
      ${stat(`Aaj ki sale · ${d.sale.n} bill`, '₹' + M(d.sale.total), Number(d.sale.udhaar) ? `Udhaar mein gaya ₹${M(d.sale.udhaar)}` : 'Koi udhaar nahi', 'sale')}
      ${stat('Aaj paisa aaya', '₹' + M(modeIn('cash') + otherIn), `Cash ₹${M(modeIn('cash'))} · UPI/bank ₹${M(otherIn)}`, 'cash')}
      ${stat('Purana gold / chandi aaya', `${W(d.old.gold_mg)} g`, `chandi ${W(d.old.silver_mg)} g · ₹${M(d.old.total)}`, 'old')}
      ${stat('Kul udhaar baaki', '₹' + M(d.udhaarTotal), d.overdue ? `<a href="#/udhaar">${d.overdue} grahak overdue →</a>` : 'Koi overdue nahi', d.overdue ? 'due' : '')}
    </div>
    <div class="dgrid">
      <section class="card"><div class="dhead"><h2>Aaj ka rate</h2>${lastRate ? `<small class="muted">${dmy(lastRate)} ${lastRate.slice(11, 16)}</small>` : ''}</div>
        ${
          d.rates.length
            ? `<div class="rlist">${[...d.rates]
                .sort((x, y) => order(x) - order(y))
                .map(
                  r =>
                    `<div><span><i class="dot ${r.metal}"></i>${r.metal === 'gold' ? 'Gold' : 'Chandi'} ${esc(r.purity)}</span><b>₹${M(r.paise_per_g)}</b><small>/g</small></div>`,
                )
                .join('')}</div>
          ${isOwner() ? '<p class="dlink"><a href="#/rates">Rate badlo →</a></p>' : ''}`
            : `<p>Rate board khaali hai. ${isOwner() ? '<a href="#/rates">Aaj ka rate daalo</a>' : 'Owner se rate daalne ko kaho.'}</p>`
        }</section>
      <section class="card"><div class="dhead"><h2>Pichhle 7 din ki sale</h2><small class="muted">₹${M(weekTotal)} · ${weekBills} bill</small></div>
        <div class="wk" role="list">${week
          .map(
            (w, i) => `<div class="wk-col ${i === 6 ? 'on' : ''}" role="listitem" title="${wd(w.date)} ${dmy(w.date)}: ₹${M(w.total)} · ${w.n} bill">
          <span class="wk-amt">${shortRs(w.total)}</span><i style="height:${Math.max(Number(w.total) ? 4 : 1, Math.round((Number(w.total) / max) * 100))}%"></i>
          <small>${i === 6 ? 'Aaj' : wd(w.date)}</small><span class="sr">${dmy(w.date)}: ₹${M(w.total)}, ${w.n} bill</span></div>`,
          )
          .join('')}</div></section>
      <div class="dside">
        <section class="card"><div class="dhead"><h2>Advance / rate fix</h2><a class="muted" href="#/advance">Kholo →</a></div>
          <div class="mini"><div><span>Chalu advance</span><b>${a.n}</b></div><div><span>Bacha paisa</span><b>₹${M(a.left)}</b></div>
            <div><span>Gold fix bacha</span><b>${W(a.gold_mg)} g</b></div><div><span>Chandi fix bacha</span><b>${W(a.silver_mg)} g</b></div></div>
          ${a.expired ? `<p class="dlink"><span class="tag bad">${a.expired} ki rate fix tareekh nikli</span></p>` : ''}</section>
        <section class="card"><div class="dhead"><h2>Girvi</h2><a class="muted" href="#/girvi">Kholo →</a></div>
          <div class="mini"><div><span>Chalu</span><b>${d.girvi.n}</b></div><div><span>Mool</span><b>₹${M(d.girvi.principal)}</b></div>
            <div><span>Byaaj baaki</span><b>₹${M(d.girvi.interest)}</b></div><div><span>Purani (overdue)</span><b class="${d.girvi.old ? 'bad' : ''}">${d.girvi.old}</b></div></div></section>
      </div>
    </div>
    <div class="grid g2">
      <section class="card"><div class="dhead"><h2>Sabse zaroori udhaar</h2><a class="muted" href="#/udhaar">Poori list →</a></div>
        ${table(
          ['Grahak', 'Mobile', 'Baaki', 'Din'],
          d.topUdhaar.map(
            u =>
              `<tr><td><a href="#/udhaar/${u.id}">${esc(u.name)}</a>${u.overdue ? ' <span class="tag bad">Overdue</span>' : ''}</td><td>${esc(u.mobile)}</td><td class="n">₹${M(u.balance)}</td><td class="n">${u.oldestDays ?? ''}</td></tr>`,
          ),
          { num: [2, 3], empty: 'Kisi ka udhaar baaki nahi' },
        )}</section>
      <section class="card"><div class="dhead"><h2>Haal ke bill</h2><small class="muted">Khuli quotation ${d.openQuotes} · aaj dukaan se gaya ₹${M(paidOut)}</small></div>
        ${table(
          ['Number', 'Customer', 'Total', ''],
          d.recent.map(
            b =>
              `<tr><td><a href="#/bill/${b.id}">${esc(b.number)}</a></td><td>${esc(b.customer_name || 'Cash')}</td><td class="n">₹${M(b.total)}</td><td>${b.kind === 'quotation' ? '<span class="tag">quotation</span>' : ''}${b.status !== 'active' ? ` <span class="tag">${esc(b.status)}</span>` : ''}</td></tr>`,
          ),
          { num: [2] },
        )}</section>
    </div></div>`;
}

// ---------------- rates ----------------
async function rates() {
  const d = await api('/api/rates');
  const cur = (m, p) => d.rates.find(r => r.metal === m && r.purity === p);
  const ro = isOwner() ? '' : 'disabled';
  const row = (m, p, mult = 1) => {
    const r = cur(m, p);
    return `<div><label for="r-${m}-${p}">${m === 'gold' ? p : p.replace(/(\d)(\d\d)$/, '$1$2') + ' touch'}</label>
    <input id="r-${m}-${p}" name="${m}.${p}" inputmode="decimal" ${ro} value="${r ? ((Number(r.paise_per_g) * mult) / 100).toFixed(2) : ''}"></div>`;
  };
  main.innerHTML =
    top('Rate board') +
    `<form id="rf" class="card">
    <h2><span class="tag gold">Gold</span> ₹ per gram</h2><div class="grid g4">${GOLD_PURITIES.map(p => row('gold', p)).join('')}</div>
    <h2 style="margin-top:18px"><span class="tag silver">Chandi</span> <select name="silver_unit" id="su" ${ro} style="width:auto;display:inline-block"><option value="g">₹ per gram</option><option value="kg">₹ per kg</option></select></h2>
    <div class="grid g4" id="silverRow">${SILVER_PURITIES.map(p => row('silver', p)).join('')}</div>
    <p style="color:var(--muted)">Purane gold ki value 24K rate se, purani chandi ki 999 rate se nikalti hai.</p>
    ${isOwner() ? '<button class="btn primary">Rate save karo</button>' : '<p>Rate sirf owner badal sakta hai.</p>'} <span id="rmsg"></span></form>`;
  const f = document.getElementById('rf');
  document.getElementById('su').onchange = e => {
    for (const p of SILVER_PURITIES) {
      const r = cur('silver', p),
        i = document.getElementById(`r-silver-${p}`);
      if (r) i.value = ((Number(r.paise_per_g) * (e.target.value === 'kg' ? 1000 : 1)) / 100).toFixed(2);
    }
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const body = { gold: {}, silver: {}, silver_unit: f.silver_unit.value };
    for (const [k, v] of new FormData(f))
      if (k.includes('.')) {
        const [m, p] = k.split('.');
        body[m][p] = v;
      }
    try {
      await put('/api/rates', body);
      flash(document.getElementById('rmsg'), 'Rate save ho gaya', true);
    } catch (x) {
      flash(document.getElementById('rmsg'), x.message);
    }
  };
}

// ---------------- bill / quotation form ----------------
const newLine = metal => ({
  metal,
  desc: '',
  purity: metal === 'gold' ? '22K' : '925',
  huid: '',
  gross: '',
  less: '',
  makingType: 'per_g',
  making: '',
  stone: '',
  hallmark: '',
  discount: '',
  rate: '',
  pcs: 1,
});
const newOld = metal => ({ metal, desc: '', gross: '', less: '', purity: metal === 'gold' ? '91.6' : '92.5', cutType: 'pct', cut: '2', rate: '' });

// New bill or quotation: item lines, purana gold lines, customer, payments, live total, preview and save.
// Owner: open a saved bill / quotation in the same form, filled in, with its own rates.
async function billEdit(id) {
  if (!isOwner()) throw new Error('Sirf owner bill badal sakta hai');
  const { bill } = await api('/api/bills/' + id);
  return billForm(bill.kind, bill);
}
// The form's state from a saved bill: what was typed, plus the rate the bill was made at.
function billState(b) {
  const d = b.data,
    rs = p => (p / 100).toFixed(2);
  return {
    kind: b.kind,
    customer: { name: '', mobile: '', address: '', gstin: '', pan: '', state_code: '', ...d.input.customer },
    lines: d.input.lines.map((l, i) => ({ ...newLine(l.metal), ...l, rate: d.calc.lines[i] ? rs(d.calc.lines[i].rate) : '' })),
    oldLines: (d.input.oldLines || []).map((o, i) => ({ ...newOld(o.metal), ...o, rate: d.calc.oldLines?.[i] ? rs(d.calc.oldLines[i].rate) : '' })),
    payments: d.calc.payments?.some(p => p.mode !== 'advance')
      ? d.calc.payments.filter(p => p.mode !== 'advance').map(p => ({ mode: p.mode, amount: rs(p.amount) }))
      : [{ mode: 'cash', amount: '' }],
    advance: d.input.advance || null,
    due_date: b.due_date || '',
  };
}
// New bill / quotation, or (edit = a saved bill) changing one.
async function billForm(kind, edit = null) {
  if (!canWrite()) throw new Error('CA bill nahi bana sakta');
  const st = edit
    ? billState(edit)
    : {
        kind,
        customer: { name: '', mobile: '', address: '', gstin: '', pan: '', state_code: '' },
        lines: [newLine('gold')],
        oldLines: [],
        payments: [{ mode: 'cash', amount: '' }],
        advance: null,
        due_date: '',
      };
  const pre = !edit && sessionStorage.getItem('prefill');
  let preAdv = null;
  if (pre) {
    sessionStorage.removeItem('prefill');
    const p = JSON.parse(pre);
    Object.assign(st.customer, p.customer || {});
    if (p.line) st.lines = [{ ...newLine(p.line.metal), ...p.line }];
    preAdv = p.advance?.id;
  }
  const rt = await api('/api/rates');
  const board = (m, p) => rt.rates.find(r => r.metal === m && r.purity === p);
  let preview = null,
    timer;
  // Advances this customer can use in this bill (invoice only). An edited bill sees its own use as still free.
  let advs = [];
  const loadAdvs = async () => {
    const m = st.customer.mobile;
    advs =
      kind === 'invoice' && /^\d{10}$/.test(m || '')
        ? await api(`/api/advances?status=sab&q=${m}&mobile=${m}${edit ? '&except=' + edit.id : ''}`).catch(() => [])
        : [];
    advs = advs.filter(a => a.status === 'chalu' || a.id === st.advance?.id);
    if (st.advance && !advs.some(a => a.id === Number(st.advance.id))) useAdv(null);
  };
  const advOf = () => st.advance && advs.find(a => a.id === Number(st.advance.id));
  // The fixed rate fits a line of the same metal and purity, while there are grams left and the date has not passed.
  const fits = (a, l) => a && a.rate && a.metal === l.metal && a.purity === l.purity && a.left_mg > 0 && !expired(a);
  // Choose an advance: money to use = what is left of it (capped later by what the bill needs); tick the lines it fits.
  function useAdv(id) {
    const a = advs.find(x => x.id === Number(id));
    st.advance = a ? { id: a.id, amount: (a.left / 100).toFixed(2), auto: true } : null; // auto: preview sets the amount to what the bill needs
    st.lines.forEach(l => {
      l.fixed = !!fits(a, l);
    });
  }

  const lineRows = metal =>
    st.lines
      .map((l, i) =>
        l.metal !== metal
          ? ''
          : `<tr>
    <td><input data-p="lines.${i}.desc" value="${esc(l.desc)}" placeholder="Haar, payal…" aria-label="Description"></td>
    <td><select data-p="lines.${i}.purity" aria-label="Purity">${(metal === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).map(p => opt(p, p, l.purity)).join('')}</select></td>
    <td class="wide"><input data-p="lines.${i}.huid" value="${esc(l.huid)}" maxlength="6" aria-label="HUID" placeholder="HUID"></td>
    <td><input data-p="lines.${i}.gross" value="${esc(l.gross)}" inputmode="decimal" aria-label="Gross weight" placeholder="0.000"></td>
    <td><input data-p="lines.${i}.less" value="${esc(l.less)}" inputmode="decimal" aria-label="Less weight" placeholder="0.000"></td>
    <td><select data-p="lines.${i}.makingType" aria-label="Making type">${opt('per_g', '₹/g', l.makingType)}${opt('pct', '%', l.makingType)}${opt('fixed', '₹/piece', l.makingType)}</select></td>
    <td><input data-p="lines.${i}.making" value="${esc(l.making)}" inputmode="decimal" aria-label="Making"></td>
    <td><input data-p="lines.${i}.pcs" value="${esc(l.pcs)}" inputmode="numeric" aria-label="Pieces" style="width:50px"></td>
    <td><input data-p="lines.${i}.stone" value="${esc(l.stone)}" inputmode="decimal" aria-label="Stone ₹"></td>
    <td><input data-p="lines.${i}.hallmark" value="${esc(l.hallmark)}" inputmode="decimal" aria-label="Hallmark ₹"></td>
    <td><input data-p="lines.${i}.discount" value="${esc(l.discount)}" inputmode="decimal" aria-label="Discount ₹"></td>
    <td>${l.fixed && advOf() ? `<span class="fixrate">₹${M(advOf().rate)}</span>` : `<input data-p="lines.${i}.rate" value="${esc(l.rate)}" inputmode="decimal" aria-label="Rate" ${isOwner() ? '' : 'disabled'} placeholder="${board(metal, l.purity) ? M(board(metal, l.purity).paise_per_g) : 'rate nahi'}">`}
      ${fits(advOf(), l) || (l.fixed && advOf()) ? `<label class="fixchk"><input type="checkbox" data-p="lines.${i}.fixed" ${l.fixed ? 'checked' : ''}> Rate fix</label>` : ''}</td>
    <td class="n" id="amt-${i}">—</td>
    <td><button type="button" class="btn small danger" data-act="rm-line" data-i="${i}" aria-label="Line hatao">×</button></td></tr>`,
      )
      .join('');
  const lineHead =
    '<tr><th>Gehna</th><th>Purity</th><th class="wide">HUID</th><th>Gross g</th><th>Stone/less g</th><th>Making</th><th>Making kitna</th><th>Pcs</th><th>Stone ₹</th><th>Hallmark ₹</th><th>Discount ₹</th><th>Rate ₹/g</th><th class="n">Amount</th><th></th></tr>';
  const oldRows = () =>
    st.oldLines
      .map(
        (o, i) => `<tr>
    <td><select data-p="oldLines.${i}.metal" aria-label="Metal">${opt('gold', 'Gold', o.metal)}${opt('silver', 'Chandi', o.metal)}</select></td>
    <td><input data-p="oldLines.${i}.desc" value="${esc(o.desc)}" aria-label="Description"></td>
    <td><input data-p="oldLines.${i}.gross" value="${esc(o.gross)}" inputmode="decimal" aria-label="Gross"></td>
    <td><input data-p="oldLines.${i}.less" value="${esc(o.less)}" inputmode="decimal" aria-label="Less"></td>
    <td><input data-p="oldLines.${i}.purity" value="${esc(o.purity)}" inputmode="decimal" aria-label="Purity %"></td>
    <td><select data-p="oldLines.${i}.cutType" aria-label="Cut type">${opt('pct', '% wastage', o.cutType)}${opt('g', 'gram wastage', o.cutType)}</select></td>
    <td><input data-p="oldLines.${i}.cut" value="${esc(o.cut)}" inputmode="decimal" aria-label="Cut"></td>
    <td><input data-p="oldLines.${i}.rate" value="${esc(o.rate)}" inputmode="decimal" aria-label="Rate" ${isOwner() ? '' : 'disabled'} placeholder="board"></td>
    <td class="n" id="ofine-${i}">—</td><td class="n" id="oval-${i}">—</td>
    <td><button type="button" class="btn small danger" data-act="rm-old" data-i="${i}" aria-label="Line hatao">×</button></td></tr>`,
      )
      .join('');
  const payRows = () =>
    st.payments
      .map(
        (p, i) => `<div class="row" style="margin-bottom:6px">
    <select data-p="payments.${i}.mode" aria-label="Mode">${MODES.map(m => opt(m, MODE_NAME[m], p.mode)).join('')}</select>
    <input data-p="payments.${i}.amount" value="${esc(p.amount)}" inputmode="decimal" placeholder="₹" aria-label="Amount">
    <button type="button" class="btn small danger" style="flex:0 0 auto" data-act="rm-pay" data-i="${i}" aria-label="Hatao">×</button></div>`,
      )
      .join('');

  function render() {
    const c = st.customer;
    main.innerHTML =
      top(
        edit ? `${kind === 'invoice' ? 'Bill' : 'Quotation'} ${edit.number} badlo` : kind === 'invoice' ? 'Naya bill (tax invoice)' : 'Nayi quotation',
        edit ? `<a class="btn" href="#/bill/${edit.id}">Rehne do</a>` : '',
      ) +
      `
    ${edit ? `<p class="card noprint">Number aur tareekh (${esc(edit.date.split('-').reverse().join('-'))}) wahi rahenge. Rate wahi bhare hain jo bill mein the. Save karte hi payment, khata aur stock naye bill ke hisaab se ho jayenge.</p>` : ''}
    <div id="bf" class="grid bill-grid">
      <div>
        <div class="card"><h2>Customer</h2><div class="grid g3">
          <div><label for="c-mobile">Mobile</label><input id="c-mobile" data-p="customer.mobile" value="${esc(c.mobile)}" inputmode="numeric" maxlength="10"></div>
          <div><label for="c-name">Naam</label><input id="c-name" data-p="customer.name" value="${esc(c.name)}"></div>
          <div><label for="c-address">Pata</label><input id="c-address" data-p="customer.address" value="${esc(c.address)}"></div>
          <div><label for="c-gstin">GSTIN (B2B)</label><input id="c-gstin" data-p="customer.gstin" value="${esc(c.gstin)}" maxlength="15"></div>
          <div><label for="c-pan">PAN (₹2 lakh se upar)</label><input id="c-pan" data-p="customer.pan" value="${esc(c.pan)}" maxlength="10"></div>
          <div><label for="c-state">State code (khaali = apna state)</label><input id="c-state" data-p="customer.state_code" value="${esc(c.state_code)}" maxlength="2"></div>
        </div><p style="margin:8px 0 0;color:var(--muted);font-size:13px">Naye gehne par wastage nahi lagta (sirf making, stone, hallmark). Wastage/cut sirf purane gold par. Udhaar ke liye naam + mobile zaroori. Purani party mobile se apne aap bhar jayegi.</p></div>
        <div class="card"><h2><span class="tag gold">Gold</span> gehne</h2><div class="scroll"><table class="lines"><thead>${lineHead}</thead><tbody>${lineRows('gold')}</tbody></table></div>
          <button type="button" class="btn small" data-act="add-gold">+ Gold line</button></div>
        <div class="card"><h2><span class="tag silver">Chandi</span> gehne</h2><div class="scroll"><table class="lines"><thead>${lineHead}</thead><tbody>${lineRows('silver')}</tbody></table></div>
          <button type="button" class="btn small" data-act="add-silver">+ Chandi line</button></div>
        <div class="card"><h2>Purana gold / chandi (exchange, minus)</h2>
          ${st.oldLines.length ? `<div class="scroll"><table class="lines"><thead><tr><th>Metal</th><th>Gehna</th><th>Gross g</th><th>Less g</th><th>Purity %</th><th>Wastage/cut</th><th>Kitna</th><th>Rate (24K/999)</th><th class="n">Fine g</th><th class="n">Value</th><th></th></tr></thead><tbody>${oldRows()}</tbody></table></div>` : ''}
          <button type="button" class="btn small" data-act="add-old">+ Purana gold/chandi</button></div>
        ${
          kind === 'invoice' && (advs.length || st.advance)
            ? `<div class="card advcard"><h2>Advance / rate fix</h2><div class="row">
          <div><label for="adv-id">Grahak ka advance</label><select id="adv-id">${opt('', 'Advance mat lagao')}${advs.map(a => opt(a.id, `${a.number} · bacha ₹${M(a.left)}${a.rate ? ` · ${a.purity} ₹${M(a.rate)}/g · ${W(a.left_mg)} g${expired(a) ? ' (rate fix ki tareekh nikli)' : ''}` : ''}`, st.advance?.id)).join('')}</select></div>
          ${st.advance ? `<div><label for="adv-amt">Bill mein kitna ₹ lagana hai</label><input id="adv-amt" data-p="advance.amount" value="${esc(st.advance.amount)}" inputmode="decimal"></div>` : ''}</div>
          <p class="muted" style="margin:8px 0 0">${advOf()?.rate ? `Jis line par "Rate fix" tick hai us par ₹${M(advOf().rate)}/g lagega (${W(advOf().left_mg)} g tak). Zyada weight ho to line do mein todo.` : 'Advance ka paisa bill mein jud jayega; baaki paisa niche payment mein.'}</p></div>`
            : ''
        }
        ${
          kind === 'invoice'
            ? `<div class="card"><h2>Payment</h2>${payRows()}
          <button type="button" class="btn small" data-act="add-pay">+ Mode</button>
          <div class="row" style="margin-top:10px"><div><label for="due">Udhaar ki due date (khaali = settings wale din)</label><input id="due" type="date" data-p="due_date" value="${esc(st.due_date)}"></div></div></div>`
            : ''
        }
      </div>
      <div class="card sumcard"><h2>Hisaab</h2><div id="sum"><p style="color:var(--muted)">Weight bharo…</p></div>
        <p class="err" id="ferr" role="alert"></p>
        <button type="button" class="btn" id="pvw" style="width:100%;margin-bottom:8px">${kind === 'invoice' ? 'Invoice' : 'Quotation'} preview dekho</button>
        <button class="btn primary" id="save" style="width:100%">${edit ? 'Badlav save karo' : kind === 'invoice' ? 'Save aur print' : 'Quotation save karo'}</button></div>
    </div>`;
    schedule();
  }

  const setPath = (path, v) => {
    const k = path.split('.');
    let o = st;
    while (k.length > 1) o = o[k.shift()];
    o[k[0]] = v;
  };
  const body = () => ({
    kind,
    customer: st.customer,
    lines: st.lines.filter(l => l.gross),
    oldLines: st.oldLines.filter(o => o.gross),
    payments: st.payments,
    due_date: st.due_date || undefined,
    advance: kind === 'invoice' && st.advance ? st.advance : undefined,
    edit_id: edit?.id,
  });
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(runPreview, 250);
  };
  async function runPreview() {
    const sum = document.getElementById('sum'),
      ferr = document.getElementById('ferr');
    if (!sum) return;
    const b = body();
    if (!b.lines.length) {
      preview = null;
      sum.innerHTML = '<p style="color:var(--muted)">Weight bharo…</p>';
      return;
    }
    try {
      if (b.advance?.auto) {
        // use as much of the advance as the bill needs, never more than is left
        const first = await post('/api/bills/preview', { ...b, advance: { id: b.advance.id, amount: 0 } }),
          a = advOf();
        st.advance.amount = (Math.min(a ? a.left : 0, Math.max(0, first.payable - first.paid)) / 100).toFixed(2);
        const inp = document.getElementById('adv-amt');
        if (inp) inp.value = st.advance.amount;
        b.advance = st.advance;
      }
      preview = await post('/api/bills/preview', b);
      ferr.textContent = '';
      let li = 0;
      st.lines.forEach((l, i) => {
        const cell = document.getElementById('amt-' + i);
        if (cell) cell.textContent = l.gross ? M(preview.lines[li++].amount) : '—';
      });
      let oi = 0;
      st.oldLines.forEach((o, i) => {
        if (!o.gross) return;
        const x = preview.oldLines[oi++];
        document.getElementById('ofine-' + i).textContent = W(x.fine_mg);
        document.getElementById('oval-' + i).textContent = M(x.value);
      });
      const p = preview,
        r = (k, v, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="n">${v}</td></tr>`;
      sum.innerHTML = `<table class="sumbox">${r('Gold', M(p.goldSubtotal))}${r('Chandi', M(p.silverSubtotal))}${r('Taxable', M(p.taxable))}
        ${p.igst ? r('IGST 3%', M(p.igst)) : r('CGST 1.5%', M(p.cgst)) + r('SGST 1.5%', M(p.sgst))}${r('Round off', (p.roundOff >= 0 ? '+' : '') + M(p.roundOff))}
        ${r('Total', '₹' + M(p.total), 'big')}${p.oldValue ? r('Purana gold (−)', M(p.oldValue)) + r('Dena hai', '₹' + M(p.payable), 'big') : ''}
        ${p.advance?.amount ? r(`Advance se (${esc(p.advance.number)})`, M(p.advance.amount)) : ''}${p.advance?.fixedMg ? r('Rate fix gram', W(p.advance.fixedMg)) : ''}
        ${kind === 'invoice' ? r(p.advance?.amount ? 'Abhi mila' : 'Mila', M(p.paid - (p.advance?.amount || 0))) + r('Udhaar', `<b style="color:${p.udhaar ? 'var(--accent)' : 'inherit'}">₹${M(p.udhaar)}</b>`) : ''}</table>`;
    } catch (x) {
      preview = null;
      ferr.textContent = x.message;
    }
  }

  main.oninput = e => {
    const p = e.target.dataset.p;
    if (!p) return;
    setPath(p, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
    if (p.endsWith('.purity') && p.startsWith('lines.')) {
      const l = st.lines[p.split('.')[1]];
      l.fixed = !!fits(advOf(), l);
      render();
      return;
    } // refresh rate placeholder / rate fix
    if (p.endsWith('.fixed')) {
      render();
      return;
    }
    if (p === 'advance.amount') st.advance.auto = false;
    schedule();
  };
  main.onchange = async e => {
    if (e.target.id === 'adv-id') {
      useAdv(e.target.value);
      render();
      return;
    }
    const hp = e.target.dataset.p;
    if (hp && /^lines\.\d+\.huid$/.test(hp) && /^[A-Za-z0-9]{6}$/.test(e.target.value)) {
      // fill the line from the stock register
      const it = await api('/api/stock/huid/' + e.target.value).catch(x => {
        document.getElementById('ferr').textContent = x.message;
        return null;
      });
      if (!it) return;
      const i = Number(hp.split('.')[1]);
      Object.assign(st.lines[i], {
        metal: it.metal,
        purity: it.purity,
        desc: st.lines[i].desc || it.item,
        gross: W(it.gross_mg),
        less: it.less_mg ? W(it.less_mg) : '',
        pcs: it.pcs,
        huid: it.huid,
      });
      render();
      return;
    }
    if (e.target.id !== 'c-mobile') return;
    const had = advs.length || st.advance;
    await loadAdvs();
    if (!/^\d{10}$/.test(e.target.value)) {
      if (had) render();
      return;
    }
    const ps = await api('/api/parties?q=' + e.target.value).catch(() => []);
    const p = ps.find(x => x.mobile === e.target.value);
    if (p) Object.assign(st.customer, { name: p.name, address: p.address, gstin: p.gstin, pan: p.pan, state_code: p.state_code });
    if (p || had || advs.length) render();
    if (p && Number(p.balance) > 0) document.getElementById('ferr').textContent = `Dhyan do: ${p.name} ka pehle se ₹${M(p.balance)} baaki hai.`;
    else if (advs.length && !st.advance)
      document.getElementById('ferr').textContent = `${st.customer.name || 'Is grahak'} ka advance pada hai: upar "Advance / rate fix" mein chuno.`;
  };
  main.onclick = async e => {
    const a = e.target.dataset.act,
      i = Number(e.target.dataset.i);
    if (a === 'add-gold') st.lines.push(newLine('gold'));
    else if (a === 'add-silver') st.lines.push(newLine('silver'));
    else if (a === 'add-old') st.oldLines.push(newOld('gold'));
    else if (a === 'add-pay') st.payments.push({ mode: 'upi', amount: '' });
    else if (a === 'rm-line') st.lines.splice(i, 1);
    else if (a === 'rm-old') st.oldLines.splice(i, 1);
    else if (a === 'rm-pay') st.payments.splice(i, 1);
    else if (e.target.id === 'pvw') {
      await runPreview();
      if (!preview) {
        document.getElementById('ferr').textContent ||= 'Pehle gehne ka weight bharo';
        return;
      }
      showPreview();
      return;
    } else if (e.target.id === 'save') {
      e.target.disabled = true;
      if (st.advance?.auto) await runPreview();
      try {
        const r = edit ? await put('/api/bills/' + edit.id, body()) : await post('/api/bills', body());
        location.hash = '#/bill/' + r.id;
      } catch (x) {
        document.getElementById('ferr').textContent = x.message;
        e.target.disabled = false;
      }
      return;
    } else return;
    render();
  };
  // Unsaved bill shown exactly as it will print; number and date fill in on save.
  function showPreview() {
    const c = st.customer,
      p = preview,
      d = today();
    const b = {
      kind,
      number: edit ? edit.number : '(save par milega)',
      date: edit ? edit.date : d,
      staff: ME.name,
      status: 'active',
      valid_days: S.bill.quotation_valid_days,
      customer_name: c.name,
      mobile: c.mobile,
      address: c.address,
      gstin: c.gstin.toUpperCase(),
      pan: c.pan.toUpperCase(),
      state_code: c.state_code || (c.gstin ? c.gstin.slice(0, 2) : ''),
      data: { calc: p },
      taxable: p.taxable,
      cgst: p.cgst,
      sgst: p.sgst,
      igst: p.igst,
      round_off: p.roundOff,
      total: p.total,
      old_value: p.oldValue,
      payable: p.payable,
    };
    const payments = kind === 'invoice' ? p.payments.map(x => ({ ...x, date: d })) : [];
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', 'Invoice preview');
    ov.innerHTML = `<div class="overlay-bar noprint"><b>Preview · abhi save nahi hua</b><span class="toolbar">
        <button class="btn" data-x="close">← Wapas, badlo</button><button class="btn primary" data-x="save">Theek hai, save karo</button></span></div>
      <div class="overlay-body"><div class="stamp soft preview-stamp">PREVIEW</div>${invoiceDoc({ b, payments, open: kind === 'invoice' ? p.udhaar : p.payable, qr: null, words: inWords(p.total), s: S, cn: null, copy: kind === 'invoice' ? COPIES[0] : '' })}</div>`;
    const close = () => {
      ov.remove();
      document.body.classList.remove('has-overlay');
      document.getElementById('pvw')?.focus();
    };
    ov.onclick = e => {
      const x = e.target.dataset.x;
      if (x === 'close') close();
      else if (x === 'save') {
        close();
        document.getElementById('save').click();
      }
    };
    ov.onkeydown = e => {
      if (e.key === 'Escape') close();
    };
    document.body.append(ov);
    document.body.classList.add('has-overlay');
    ov.querySelector('[data-x=close]').focus();
  }
  await loadAdvs();
  if (preAdv && advs.some(a => a.id === Number(preAdv))) useAdv(preAdv);
  render();
}

// ---------------- bill list & view ----------------
async function billList(kind) {
  const draw = async (qs = '') => {
    const rows = await api(`/api/bills?kind=${kind}${qs}`);
    document.getElementById('list').innerHTML = table(
      ['Number', 'Date', 'Customer', 'Mobile', 'Total', 'Udhaar', 'Staff', 'Status'],
      rows.map(
        b =>
          `<tr><td><a href="#/bill/${b.id}">${esc(b.number)}</a></td><td>${dmy(b.date)}</td><td>${esc(b.customer_name)}</td><td>${esc(b.mobile)}</td>
      <td class="n">${M(b.total)}</td><td class="n">${Number(b.udhaar) ? M(b.udhaar) : ''}</td><td>${esc(b.staff)}</td><td>${b.status === 'active' ? '' : `<span class="tag">${esc(b.status)}</span>`}</td></tr>`,
      ),
      { num: [4, 5] },
    );
  };
  main.innerHTML =
    top(kind === 'invoice' ? 'Bills' : 'Quotations', canWrite() ? `<a class="btn primary" href="#/new/${kind}">+ Naya</a>` : '') +
    `<form id="sf" class="card row"><div><label for="q">Dhoondo (number, naam, mobile)</label><input id="q" name="q"></div>
     <div><label for="f">Se</label><input id="f" type="date" name="from"></div><div><label for="t">Tak</label><input id="t" type="date" name="to"></div>
     <button class="btn" style="flex:0 0 auto">Dhoondo</button></form><div class="card" id="list"></div>`;
  document.getElementById('sf').onsubmit = e => {
    e.preventDefault();
    const f = form(e.target);
    draw('&' + new URLSearchParams(Object.entries(f).filter(([, v]) => v)));
  };
  await draw();
}

// Letterhead for every printed document: title line, then one boxed frame (like the shop's old bills).
// pairs: [label, value] cells on the right (invoice no, date, ...).
function docHeader(s, title, copy = '', pairs = []) {
  const sh = s.shop,
    cells = pairs.filter(([k]) => k);
  return `<div class="tx-title"><span></span><h2>${esc(title)}</h2><span class="copy">${esc(copy)}</span></div>
    <div class="box cols head">
      <div class="shop"><img src="${esc(sh.logo || '/logo.svg')}" alt="">
        <div><h1>${esc(sh.name)}</h1><div>${esc(sh.address)}</div>
          ${sh.phone || sh.email ? `<div>${[sh.phone && 'Phone: ' + esc(sh.phone), sh.email && esc(sh.email)].filter(Boolean).join(' · ')}</div>` : ''}
          ${sh.gstin ? `<div>GSTIN: <b>${esc(sh.gstin)}</b>${sh.pan ? ' · PAN: ' + esc(sh.pan) : ''}${sh.llpin ? ' · LLPIN: ' + esc(sh.llpin) : ''}</div>` : ''}
          <div>State: ${esc(sh.state_code)}-${esc(sh.state_name)}</div></div></div>
      <div class="meta ${cells.length % 2 ? 'odd' : ''}">${cells.map(([k, v], i) => `<div class="${cells.length % 2 && i === cells.length - 1 ? 'wide' : ''}"><span>${esc(k)}</span><b>${v}</b></div>`).join('')}</div>
    </div>`;
}
const lines2list = t =>
  String(t || '')
    .split('\n')
    .map(x => x.trim())
    .filter(Boolean);
const COPIES = ['Original for recipient', 'Duplicate', 'Office copy'];

// The printed invoice (+ assurance page and credit note). Also used for the unsaved preview.
function invoiceDoc({ b, payments, open, qr, words, s, cn, copy }) {
  const c = b.data.calc,
    isInv = b.kind === 'invoice',
    L = c.lines;
  const sum = k => L.reduce((x, l) => x + Number(l[k] || 0), 0);
  const value = l => l.metal + (l.wastage || 0); // bills made before wastage was removed still add up
  const extra = l => l.stone + l.hallmark;
  const hasExtra = L.some(extra),
    hasDisc = L.some(l => l.discount);
  const grossValue = L.reduce((x, l) => x + value(l) + l.making + extra(l), 0);
  const gstPct = (Number(s.gst.rate_bp) || 300) / 100;
  const rates = [...new Map(L.map(l => [l.metal_type + l.purity, `${esc(l.purity)} ₹${M(l.rate)}/g`])).values()].join(', ');
  const validTill = !isInv && b.valid_days ? new Date(new Date(b.date).getTime() + b.valid_days * 864e5).toISOString().slice(0, 10) : '';
  const cols = [
    '#',
    'Item',
    'HSN',
    'Gross wt',
    'Net wt',
    'Rate/g',
    'Metal value',
    'Making',
    ...(hasExtra ? ['Stone + HM'] : []),
    ...(hasDisc ? ['Discount'] : []),
    'Amount',
  ];
  const num = i => i >= 3;
  const items = L.map(
    (l, i) => `<tr><td>${i + 1}</td>
    <td class="item"><b>${esc(l.desc || (l.metal_type === 'gold' ? 'Gold jewellery' : 'Silver article'))} ${esc(l.purity)}</b>${l.pcs > 1 ? ` · ${l.pcs} pcs` : ''}
      ${l.huid || l.less_mg ? `<div class="sub">${[l.huid && 'HUID ' + esc(l.huid), l.less_mg && 'stone/less ' + W(l.less_mg) + ' g'].filter(Boolean).join(' · ')}</div>` : ''}</td>
    <td>${esc(l.hsn)}</td><td class="n">${W(l.gross_mg)}</td><td class="n">${W(l.net_mg)}</td><td class="n">${M(l.rate)}</td><td class="n">${M(value(l))}</td>
    <td class="n">${M(l.making)}${l.making_type === 'pct' ? `<div class="sub">${esc(l.making_in)}%</div>` : ''}</td>
    ${hasExtra ? `<td class="n">${extra(l) ? M(extra(l)) : '—'}</td>` : ''}${hasDisc ? `<td class="n">${l.discount ? M(l.discount) : '—'}</td>` : ''}<td class="n"><b>${M(l.amount)}</b></td></tr>`,
  ).join('');
  const itemTotal = `<tr class="total"><td></td><td>Total${sum('pcs') > L.length ? ` · ${sum('pcs')} pcs` : ''}</td><td></td><td class="n">${W(sum('gross_mg'))}</td><td class="n">${W(sum('net_mg'))}</td><td></td>
    <td class="n">${M(sum('metal') + sum('wastage'))}</td><td class="n">${M(sum('making'))}</td>${hasExtra ? `<td class="n">${M(sum('stone') + sum('hallmark'))}</td>` : ''}${hasDisc ? `<td class="n">${M(sum('discount'))}</td>` : ''}<td class="n">${M(c.taxable)}</td></tr>`;
  const oldT = c.oldLines.length
    ? `<div class="box"><div class="band">Purana gold / chandi (exchange)</div><table class="items"><thead><tr><th>#</th><th>Item</th><th class="n">Gross wt</th><th class="n">Net wt</th><th class="n">Purity</th><th class="n">Wastage/cut</th><th class="n">Fine wt</th><th class="n">Rate/g (24K/999)</th><th class="n">Value</th></tr></thead><tbody>
    ${c.oldLines
      .map(
        (
          o,
          i,
        ) => `<tr><td>${i + 1}</td><td>${esc(o.desc || 'Purana gehna')} (${o.metal_type === 'gold' ? 'gold' : 'chandi'})</td><td class="n">${W(o.gross_mg)}</td><td class="n">${W(o.net_mg)}</td>
      <td class="n">${(o.purity_bp / 100).toFixed(2)}%</td><td class="n">${o.cut_type === 'g' ? W(o.cut) + ' g' : o.cut / 100 + '%'}</td><td class="n">${W(o.fine_mg)}</td><td class="n">${M(o.rate)}</td><td class="n">${M(o.value)}</td></tr>`,
      )
      .join('')}
    <tr class="total"><td></td><td>Total (round)</td><td class="n">${W(c.oldLines.reduce((x, o) => x + o.gross_mg, 0))}</td><td class="n">${W(c.oldLines.reduce((x, o) => x + o.net_mg, 0))}</td><td></td><td></td>
      <td class="n">${W(c.oldLines.reduce((x, o) => x + o.fine_mg, 0))}</td><td></td><td class="n">${M(b.old_value)}</td></tr></tbody></table></div>`
    : '';
  const r = (k, v, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="n">${v}</td></tr>`;
  const terms = lines2list(s.bill.terms),
    assurance = lines2list(s.bill.assurance);
  const stamp =
    b.status === 'cancelled'
      ? `<div class="stamp">CANCELLED</div>`
      : b.status === 'converted'
        ? `<div class="stamp soft">INVOICE BAN CHUKA</div>`
        : b.status === 'returned'
          ? `<div class="stamp soft">WAPSI · ${esc(cn?.number || '')}</div>`
          : '';
  return `<article class="doc inv">${stamp}
      ${docHeader(s, isInv ? 'Tax Invoice' : 'Quotation', isInv ? copy : validTill ? 'Valid till ' + validTill : '', [
        [isInv ? 'Invoice No.' : 'Quotation No.', esc(b.number)],
        ['Date', esc(b.date.split('-').reverse().join('-'))],
        ['Place of supply', `${esc(b.state_code || s.shop.state_code)}${Number(b.igst) ? ' (other state)' : ''}`],
        ['Sales person', esc(b.staff)],
        ['Rate today', rates],
      ])}
      <div class="box cols bill-to"><div><span class="lbl">Bill To</span><div class="cust">${esc(b.customer_name || 'Cash customer')}</div>
          <div>${[b.mobile && 'Mobile: ' + esc(b.mobile), b.address && esc(b.address)].filter(Boolean).join(' · ')}</div></div>
        <div>${[b.gstin && 'GSTIN: <b>' + esc(b.gstin) + '</b>', b.pan && 'PAN: ' + esc(b.pan), 'State code: ' + esc(b.state_code || s.shop.state_code)].filter(Boolean).join('<br>')}</div></div>
      <div class="box"><table class="items"><thead><tr>${cols.map((h, i) => `<th class="${num(i) ? 'n' : ''}">${h}</th>`).join('')}</tr></thead>
        <tbody>${items}${itemTotal}</tbody></table><div class="unit">Weight gram mein · HM = hallmark charge</div></div>
      ${oldT}
      <div class="box cols sum">
        <div><span class="lbl">Invoice amount in words</span><p class="words">${esc(words)}</p>
          ${isInv && payments.length ? `<span class="lbl">Payment</span><div>${payments.map(p => `${p.mode === 'advance' ? `Advance${p.number ? ' ' + esc(p.number) : ''}` : MODE_NAME[p.mode]} ₹${M(p.amount)}${Number(p.fixed_mg) ? ` (${W(p.fixed_mg)} g rate fix ${esc(p.purity)} @ ₹${M(p.rate)}/g)` : ''}${p.date !== b.date ? ' (' + esc(p.date) + ')' : ''}`).join(' · ')}</div>` : ''}</div>
        <div class="amounts"><table><tbody>
          ${r('Sub total', M(grossValue))}${hasDisc ? r('Less: discount', '− ' + M(sum('discount'))) : ''}${hasDisc ? r('Taxable value', M(c.taxable)) : ''}
          ${Number(b.igst) ? r(`IGST ${gstPct}%`, M(b.igst)) : r(`CGST ${gstPct / 2}%`, M(b.cgst)) + r(`SGST ${gstPct / 2}%`, M(b.sgst))}
          ${Number(b.round_off) ? r('Round off', (Number(b.round_off) > 0 ? '+ ' : '− ') + M(Math.abs(b.round_off))) : ''}
          ${r('Total', '₹ ' + M(b.total), 'big')}
          ${Number(b.old_value) ? r('Less: purana gold/chandi', '− ' + M(b.old_value)) + r('Net payable', '₹ ' + M(b.payable), 'mid') : ''}
          ${isInv ? r('Received', M(Number(b.payable) - open)) + r('Balance', '₹ ' + M(open), 'mid') : ''}
        </tbody></table></div></div>
      <div class="box cols bottom">
        <div><span class="lbl">Bank details</span>
          <div class="bank">${qr ? `<img src="${qr}" alt="UPI QR ₹${M(isInv ? open : b.payable)}" width="92" height="92">` : ''}
            <div>${s.bank.bank ? `Name: ${esc(s.bank.bank)}${s.bank.branch ? ', ' + esc(s.bank.branch) : ''}<br>` : ''}${s.bank.account_no ? `Account No.: <b>${esc(s.bank.account_no)}</b><br>` : ''}
              ${s.bank.ifsc ? `IFSC code: <b>${esc(s.bank.ifsc)}</b><br>` : ''}${s.bank.account_name ? `Account holder: ${esc(s.bank.account_name)}` : ''}${qr ? `<br>UPI: ${esc(s.upi.id)}` : ''}</div></div></div>
        <div><span class="lbl">Terms and conditions</span><ol class="terms">${terms.map(t => `<li>${esc(t)}</li>`).join('')}</ol></div>
        <div class="signbox">For: ${esc(s.shop.name)}<div class="signspace"></div><b>Authorized Signatory</b></div>
      </div>
      <p class="decl">${esc(s.bill.declaration)}</p>
    </article>
    ${
      assurance.length
        ? `<article class="doc inv page2">
      ${docHeader(s, 'Hamara Bharosa', '', [
        ['Invoice No.', esc(b.number)],
        ['Date', esc(b.date.split('-').reverse().join('-'))],
      ])}
      <div class="box" style="padding:10px 14px"><ul class="terms big">${assurance.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div></article>`
        : ''
    }
    ${
      cn
        ? `<article class="doc inv page2">
      ${docHeader(s, 'Credit Note', 'Sales return', [
        ['Credit note No.', esc(cn.number)],
        ['Date', esc(cn.date.split('-').reverse().join('-'))],
        ['Original invoice', esc(b.number)],
        ['Invoice date', esc(b.date.split('-').reverse().join('-'))],
      ])}
      <div class="box cols bill-to"><div><span class="lbl">Customer</span><div class="cust">${esc(b.customer_name || 'Cash customer')}</div><div>${esc(b.mobile)}</div></div>
        <div>${b.gstin ? 'GSTIN: <b>' + esc(b.gstin) + '</b><br>' : ''}Kaaran: ${esc(cn.reason)}</div></div>
      <div class="box cols sum"><div><span class="lbl">Wapas</span><p>Poora bill ${esc(b.number)} wapas liya gaya. Gehne stock mein wapas.</p></div>
        <div class="amounts"><table><tbody>${r('Taxable value', M(cn.taxable))}${Number(cn.igst) ? r(`IGST ${gstPct}%`, M(cn.igst)) : r(`CGST ${gstPct / 2}%`, M(cn.cgst)) + r(`SGST ${gstPct / 2}%`, M(cn.sgst))}
          ${r('Credit note total', '₹ ' + M(cn.total), 'big')}${r('Customer ko wapas diya', M(cn.refund), 'mid')}${Number(cn.total) - Number(cn.refund) > 0 && b.party_id ? r('Khate mein jama (dukaan ko dena)', M(Number(cn.total) - Number(cn.refund))) : ''}</tbody></table></div></div>
      <div class="box cols bottom two"><div>Customer signature<div class="signspace"></div></div><div class="signbox">For: ${esc(s.shop.name)}<div class="signspace"></div><b>Authorized Signatory</b></div></div></article>`
        : ''
    }`;
}

// One bill: printable invoice (3 copies), WhatsApp, cancel / return / convert buttons.
async function billView(id) {
  const { bill: b, payments, open, qr, words, settings: s, creditNote: cn } = await api('/api/bills/' + id);
  const isInv = b.kind === 'invoice';
  const copy = isInv ? sessionStorage.getItem('copy') || COPIES[0] : '';
  const waText = fill(s.bill.whatsapp, {
    name: b.customer_name || '',
    shop: s.shop.name,
    number: b.number,
    date: b.date.split('-').reverse().join('-'),
    total: M(b.total),
    paid: M(Number(b.payable) - open),
    balance: M(isInv ? open : b.payable),
    upi: s.upi.id || '',
  });

  main.innerHTML =
    top(
      isInv ? 'Bill ' + b.number : 'Quotation ' + b.number,
      `
      ${isInv ? `<label class="sr" for="copy">Copy</label><select id="copy" style="width:auto">${COPIES.map(x => opt(x, x, copy)).join('')}</select>` : ''}
      <button class="btn dark" data-print>Print / PDF</button>
      <button class="btn" id="cprint">Colour print</button>
      <button class="btn" id="thermal">80mm thermal</button>
      ${waBtn(b.mobile, waText)}
      ${isInv && b.status === 'active' && isOwner() ? '<button class="btn danger" id="cancel">Cancel</button>' + '<button class="btn danger" id="return">Wapsi (credit note)</button>' : ''}
      ${!isInv && b.status === 'active' && canWrite() ? '<button class="btn primary" id="convert">Invoice banao</button>' : ''}
      ${b.status === 'active' && isOwner() ? `<a class="btn" href="#/edit/bill/${b.id}">Badlo (edit)</a>` : ''}
      ${b.status !== 'returned' && isOwner() ? '<button class="btn danger" id="bdel">Delete</button>' : ''}`,
    ) +
    `
    ${b.edited_at ? `<p class="muted noprint">Badla gaya: ${esc(String(b.edited_at).slice(0, 16))} (purana roop Audit log mein)</p>` : ''}
    <div id="extra" class="noprint"></div>
    ${invoiceDoc({ b, payments, open, qr, words, s, cn, copy })}`;
  document.getElementById('thermal').onclick = () => document.body.classList.toggle('thermal');
  document.getElementById('cprint').onclick = () => {
    document.body.classList.add('colour');
    addEventListener('afterprint', () => document.body.classList.remove('colour'), { once: true });
    print();
  };
  const cp = document.getElementById('copy');
  if (cp)
    cp.onchange = e => {
      sessionStorage.setItem('copy', e.target.value);
      document.querySelector('.inv .copy').textContent = e.target.value;
    };
  const ex = document.getElementById('extra');
  const bd = document.getElementById('bdel');
  if (bd)
    bd.onclick = async () => {
      const word = sureDelete(`${isInv ? 'Bill' : 'Quotation'} ${b.number}`);
      if (!word) return;
      try {
        await del('/api/bills/' + id, word);
        location.hash = `#/bills/${b.kind}`;
      } catch (x) {
        alert(x.message);
      }
    };
  const cb = document.getElementById('cancel');
  if (cb)
    cb.onclick = () => {
      ex.innerHTML = `<form class="card row" id="cf"><div><label for="cr">Cancel ka kaaran</label><input id="cr" name="reason" required></div><button class="btn danger" style="flex:0 0 auto">Pakka cancel</button><span class="err" id="cerr"></span></form>`;
      document.getElementById('cf').onsubmit = async e => {
        e.preventDefault();
        try {
          await post(`/api/bills/${id}/cancel`, form(e.target));
          route();
        } catch (x) {
          document.getElementById('cerr').textContent = x.message;
        }
      };
    };
  const rb = document.getElementById('return');
  if (rb)
    rb.onclick = () => {
      const given = Number(b.payable) - open + Number(b.old_value);
      ex.innerHTML = `<form class="card" id="rtf"><h2>Bill wapsi (credit note)</h2>
      <p>Poora bill wapas hoga: GST credit note banega, gehne stock mein wapas, udhaar khatam. Customer ne is bill par kul <b>₹${M(given)}</b> diya hai${Number(b.old_value) ? ' (purana gold milakar)' : ''}.</p>
      <div class="row"><div><label for="rtr">Kaaran</label><input id="rtr" name="reason" required></div>
      ${['cash', 'upi', 'bank'].map(m => `<div><label for="rt-${m}">${MODE_NAME[m]} wapas ₹</label><input id="rt-${m}" name="${m}" inputmode="decimal"></div>`).join('')}</div>
      <p class="muted">${b.party_id ? 'Jo wapas nahi diya, wo party ke khate mein "dukaan ko dena" rahega.' : 'Is bill mein party nahi hai, isliye poora paisa wapas dena hoga.'}</p>
      <button class="btn danger">Pakka wapsi</button> <span class="err" id="rterr"></span></form>`;
      document.getElementById('rtf').onsubmit = async e => {
        e.preventDefault();
        const f = form(e.target);
        if (!confirm('Bill ki wapsi pakki karni hai? Ye ulta nahi hota.')) return;
        try {
          await post(`/api/bills/${id}/return`, {
            reason: f.reason,
            payments: ['cash', 'upi', 'bank'].filter(m => f[m]).map(m => ({ mode: m, amount: f[m] })),
          });
          route();
        } catch (x) {
          document.getElementById('rterr').textContent = x.message;
        }
      };
    };
  const cv = document.getElementById('convert');
  if (cv)
    cv.onclick = () => {
      ex.innerHTML = `<form class="card" id="vf"><h2>Quotation se invoice</h2>
      ${isOwner() ? '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="keep" style="width:auto;min-height:0"> Quotation wala rate rakho (warna aaj ka rate)</label>' : '<p>Aaj ke rate se invoice banega.</p>'}
      <div class="row">${['cash', 'upi', 'card', 'bank'].map(m => `<div><label for="v-${m}">${MODE_NAME[m]} ₹</label><input id="v-${m}" name="${m}" inputmode="decimal"></div>`).join('')}</div>
      <p style="color:var(--muted)">Jo baaki bachega wo party ke udhaar mein jayega.</p><button class="btn primary">Invoice banao</button> <span class="err" id="verr"></span></form>`;
      document.getElementById('vf').onsubmit = async e => {
        e.preventDefault();
        const f = form(e.target);
        try {
          const r = await post(`/api/bills/${id}/convert`, {
            keepQuotationRate: !!f.keep,
            payments: ['cash', 'upi', 'card', 'bank'].filter(m => f[m]).map(m => ({ mode: m, amount: f[m] })),
          });
          location.hash = '#/bill/' + r.id;
        } catch (x) {
          document.getElementById('verr').textContent = x.message;
        }
      };
    };
}

// ---------------- purchase voucher ----------------
// Owner: open a saved kharid voucher in the same form, filled in, with its own rates.
async function purchaseEdit(id) {
  if (!isOwner()) throw new Error('Sirf owner voucher badal sakta hai');
  return purchaseForm((await api('/api/purchases/' + id)).purchase);
}
// New kharid voucher, or (edit = a saved voucher) changing one.
async function purchaseForm(edit = null) {
  if (!canWrite()) throw new Error('CA voucher nahi bana sakta');
  const v = edit || {},
    rs = p => (p / 100).toFixed(2);
  const paid = m => (edit ? edit.data.payments.filter(x => x.mode === m).reduce((t, x) => t + x.amount, 0) : 0);
  const st = {
    lines: edit
      ? edit.data.lines.map(o => ({
          metal: o.metal_type,
          desc: o.desc,
          gross: W(o.gross_mg),
          less: o.less_mg ? W(o.less_mg) : '',
          purity: String(o.purity_bp / 100),
          cutType: o.cut_type,
          cut: o.cut_type === 'g' ? W(o.cut) : String(o.cut / 100),
          rate: rs(o.rate),
        }))
      : [newOld('gold')],
  };
  let timer;
  main.innerHTML =
    top(
      edit ? `Voucher ${edit.number} badlo` : 'Purana gold / chandi kharid (purchase voucher)',
      edit ? `<a class="btn" href="#/purchase/${edit.id}">Rehne do</a>` : '',
    ) +
    `<form id="pf">
    ${edit ? '<p class="card">Number aur tareekh wahi rahenge. Rate wahi hai jo voucher mein tha. Save karte hi payment aur khata naye voucher ke hisaab se ho jayenge.</p>' : ''}
    <div class="card"><h2>Bechne wala</h2><div class="grid g3">
      <div><label for="pn">Naam</label><input id="pn" name="name" required value="${esc(v.name)}"></div>
      <div><label for="pm">Mobile</label><input id="pm" name="mobile" inputmode="numeric" maxlength="10" required value="${esc(v.mobile)}"></div>
      <div><label for="pa">Pata</label><input id="pa" name="address" value="${esc(v.address)}"></div>
      <div><label for="pi">ID proof (sirf aakhri 4 ank)</label><input id="pi" name="id_last4" inputmode="numeric" maxlength="4" value="${esc(v.id_last4)}"></div>
      <div><label for="pt">Test ka tareeka</label><select id="pt" name="test_method">${['XRF', 'Kasauti', 'Fire assay'].map(t => opt(t, t, v.test_method)).join('')}</select></div>
    </div></div>
    <div class="card"><h2>Saamaan</h2><div id="pl"></div><button type="button" class="btn small" id="padd">+ Line</button></div>
    <div class="card"><h2>Payment (dukaan se gaya)</h2><div class="row">${['cash', 'upi', 'bank'].map(m => `<div><label for="pp-${m}">${MODE_NAME[m]} ₹</label><input id="pp-${m}" name="pay_${m}" inputmode="decimal" value="${paid(m) ? rs(paid(m)) : ''}"></div>`).join('')}</div>
      <p style="color:var(--muted)">Jo nahi diya wo party ke khate mein "dukaan ko dena" ban jayega.</p>
      <p><b>Kul value: ₹<span id="ptotal">0.00</span></b></p><p class="err" id="perr" role="alert"></p><button class="btn primary">${edit ? 'Badlav save karo' : 'Voucher save karo'}</button></div></form>`;
  const rt = await api('/api/rates');
  const r24 = rt.rates.find(r => r.metal === 'gold' && r.purity === '24K'),
    r999 = rt.rates.find(r => r.metal === 'silver' && r.purity === '999');
  const draw = () => {
    document.getElementById('pl').innerHTML =
      `<div class="scroll"><table class="lines"><thead><tr><th>Metal</th><th>Gehna</th><th>Gross g</th><th>Less g</th><th>Purity %</th><th>Wastage/cut</th><th>Kitna</th><th class="n">Value</th><th></th></tr></thead><tbody>
      ${st.lines
        .map(
          (
            o,
            i,
          ) => `<tr><td><select data-k="metal" data-i="${i}" aria-label="Metal">${opt('gold', 'Gold', o.metal)}${opt('silver', 'Chandi', o.metal)}</select></td>
      <td><input data-k="desc" data-i="${i}" value="${esc(o.desc)}" aria-label="Gehna"></td><td><input data-k="gross" data-i="${i}" value="${esc(o.gross)}" inputmode="decimal" aria-label="Gross"></td>
      <td><input data-k="less" data-i="${i}" value="${esc(o.less)}" inputmode="decimal" aria-label="Less"></td><td><input data-k="purity" data-i="${i}" value="${esc(o.purity)}" inputmode="decimal" aria-label="Purity"></td>
      <td><select data-k="cutType" data-i="${i}" aria-label="Cut type">${opt('pct', '% wastage', o.cutType)}${opt('g', 'gram wastage', o.cutType)}</select></td><td><input data-k="cut" data-i="${i}" value="${esc(o.cut)}" inputmode="decimal" aria-label="Cut"></td>
      <td class="n" id="pv-${i}">—</td><td><button type="button" class="btn small danger" data-rm="${i}" aria-label="Hatao">×</button></td></tr>`,
        )
        .join('')}</tbody></table></div>
      <p style="color:var(--muted);font-size:13px">Rate: gold 24K ₹${r24 ? M(r24.paise_per_g) : '—'}/g, chandi 999 ₹${r999 ? M(r999.paise_per_g) : '—'}/g</p>`;
  };
  const calc = async () => {
    const { oldLine } = await import('/calc.js');
    let t = 0;
    st.lines.forEach((o, i) => {
      const cell = document.getElementById('pv-' + i);
      try {
        const r = o.metal === 'gold' ? r24 : r999;
        const v = oldLine({ ...o, rate: o.rate ? Math.round(Number(o.rate) * 100) : r && Number(r.paise_per_g) }).value;
        t += v;
        cell.textContent = M(v);
      } catch {
        cell.textContent = '—';
      }
    });
    document.getElementById('ptotal').textContent = M(Math.round(t / 100) * 100);
  };
  const pf = document.getElementById('pf');
  pf.oninput = e => {
    const { k, i } = e.target.dataset;
    if (k) {
      st.lines[i][k] = e.target.value;
      clearTimeout(timer);
      timer = setTimeout(calc, 200);
    }
  };
  pf.onclick = e => {
    if (e.target.id === 'padd') {
      st.lines.push(newOld('gold'));
      draw();
    } else if (e.target.dataset.rm) {
      st.lines.splice(e.target.dataset.rm, 1);
      draw();
      calc();
    }
  };
  pf.onsubmit = async e => {
    e.preventDefault();
    const f = form(pf);
    try {
      const b = {
        ...f,
        lines: st.lines.filter(l => l.gross),
        payments: ['cash', 'upi', 'bank'].filter(m => f['pay_' + m]).map(m => ({ mode: m, amount: f['pay_' + m] })),
      };
      if (edit) {
        await put('/api/purchases/' + edit.id, b);
        location.hash = '#/purchase/' + edit.id;
        route();
      } else location.hash = '#/purchase/' + (await post('/api/purchases', b)).id;
    } catch (x) {
      document.getElementById('perr').textContent = x.message;
    }
  };
  draw();
  if (edit) calc();
}
// List of kharid vouchers.
async function purchaseList() {
  const rows = await api('/api/purchases');
  main.innerHTML =
    top('Kharid vouchers', canWrite() ? '<a class="btn primary" href="#/new/purchase">+ Naya voucher</a>' : '') +
    `<div class="card">${table(
      ['Number', 'Date', 'Naam', 'Mobile', 'Total', ''],
      rows.map(
        p =>
          `<tr><td><a href="#/purchase/${p.id}">${esc(p.number)}</a></td><td>${dmy(p.date)}</td><td>${esc(p.name)}</td><td>${esc(p.mobile)}</td><td class="n">${M(p.total)}</td><td>${p.status === 'cancelled' ? '<span class="tag">cancelled</span>' : ''}</td></tr>`,
      ),
      { num: [4] },
    )}</div>`;
}
// One kharid voucher, printable.
async function purchaseView(id) {
  const { purchase: p, settings: s, words } = await api('/api/purchases/' + id);
  const cancelled = p.status === 'cancelled';
  main.innerHTML =
    top(
      'Voucher ' + p.number,
      `<button class="btn dark" data-print>Print / PDF</button>
    ${!cancelled && isOwner() ? '<button class="btn danger" id="pcancel">Cancel</button>' : ''}
    ${!cancelled && isOwner() ? `<a class="btn" href="#/edit/purchase/${p.id}">Badlo (edit)</a>` : ''}${isOwner() ? '<button class="btn danger" id="pdel">Delete</button>' : ''}`,
    ) +
    `
    ${p.edited_at ? `<p class="muted noprint">Badla gaya: ${esc(String(p.edited_at).slice(0, 16))} (purana roop Audit log mein)</p>` : ''}<div id="extra" class="noprint"></div><article class="doc inv">
    ${cancelled ? '<div class="stamp">CANCELLED</div>' : ''}
    ${docHeader(s, 'Purchase Voucher', '', [
      ['Voucher No.', esc(p.number)],
      ['Date', esc(p.date.split('-').reverse().join('-'))],
      ['Test', esc(p.test_method)],
    ])}
    <div class="box cols bill-to"><div><span class="lbl">Bechne wala (seller)</span><div class="cust">${esc(p.name)}</div><div>Mobile: ${esc(p.mobile)}</div></div>
      <div>${p.id_last4 ? 'ID proof: xxxx' + esc(p.id_last4) : ''}</div></div>
    <div class="box">    <table class="items"><thead><tr><th>#</th><th>Item</th><th>Metal</th><th class="n">Gross wt</th><th class="n">Less wt</th><th class="n">Net wt</th><th class="n">Purity %</th><th class="n">Wastage/cut</th><th class="n">Fine wt</th><th class="n">Rate ₹/g</th><th class="n">Value ₹</th></tr></thead><tbody>
    ${p.data.lines
      .map(
        (
          o,
          i,
        ) => `<tr><td>${i + 1}</td><td>${esc(o.desc)}</td><td>${o.metal_type === 'gold' ? 'Gold' : 'Silver'}</td><td class="n">${W(o.gross_mg)}</td><td class="n">${W(o.less_mg)}</td><td class="n">${W(o.net_mg)}</td>
      <td class="n">${(o.purity_bp / 100).toFixed(2)}</td><td class="n">${o.cut_type === 'g' ? W(o.cut) + ' g' : o.cut / 100 + '%'}</td><td class="n">${W(o.fine_mg)}</td><td class="n">${M(o.rate)}</td><td class="n">${M(o.value)}</td></tr>`,
      )
      .join('')}
    <tr class="total"><td></td><td colspan="9">Total (round)</td><td class="n">₹ ${M(p.total)}</td></tr></tbody></table></div>
    <div class="box cols sum"><div><span class="lbl">Amount in words</span><p class="words">${esc(words)}</p></div>
      <div class="amounts"><table><tbody>${p.data.payments.map(x => `<tr><td>Paid: ${MODE_NAME[x.mode]}</td><td class="n">${M(x.amount)}</td></tr>`).join('') || '<tr><td>Paid</td><td class="n">abhi nahi</td></tr>'}</tbody></table></div></div>
    <div class="box cols bottom two"><div>Maine upar likha saamaan apni marzi se becha hai aur ye mera apna hai.<div class="signspace"></div><b>Bechne wale ka sign</b></div>
      <div class="signbox">For: ${esc(s.shop.name)}<div class="signspace"></div><b>Authorized Signatory</b></div></div>
    <p class="decl">GST: aam aadmi se purana gehna kharid par RCM nahi.</p></article>`;
  const pdel = document.getElementById('pdel');
  if (pdel)
    pdel.onclick = async () => {
      const word = sureDelete(`Voucher ${p.number}`);
      if (!word) return;
      try {
        await del('/api/purchases/' + id, word);
        location.hash = '#/purchases';
      } catch (x) {
        alert(x.message);
      }
    };
  const pc = document.getElementById('pcancel');
  if (pc)
    pc.onclick = () => {
      const ex = document.getElementById('extra');
      ex.innerHTML = `<form class="card row" id="pcf"><div><label for="pcr">Cancel ka kaaran</label><input id="pcr" name="reason" required></div><button class="btn danger" style="flex:0 0 auto">Pakka cancel</button><span class="err" id="pcerr"></span></form>`;
      document.getElementById('pcf').onsubmit = async e => {
        e.preventDefault();
        try {
          await post(`/api/purchases/${id}/cancel`, form(e.target));
          route();
        } catch (x) {
          document.getElementById('pcerr').textContent = x.message;
        }
      };
    };
}

// ---------------- parties ----------------
async function parties() {
  main.innerHTML =
    top('Grahak / party') +
    `<div class="grid g2 split" style="align-items:start">
    <div class="card"><form id="ps" class="row"><div><label for="pq">Naam ya mobile</label><input id="pq" name="q"></div><button class="btn" style="flex:0 0 auto">Dhoondo</button></form><div id="plist" style="margin-top:10px"></div></div>
    ${
      canWrite()
        ? `<form class="card" id="pa"><h2>Nayi party</h2><div class="grid g2">
      <div><label for="na">Naam</label><input id="na" name="name" required></div><div><label for="nm">Mobile</label><input id="nm" name="mobile" required maxlength="10" inputmode="numeric"></div>
      <div><label for="nd">Pata</label><input id="nd" name="address"></div><div><label for="ng">GSTIN</label><input id="ng" name="gstin" maxlength="15"></div></div>
      <p id="pam"></p><button class="btn primary">Party jodo</button></form>`
        : ''
    }</div>`;
  const draw = async q => {
    const rows = await api('/api/parties?q=' + encodeURIComponent(q || ''));
    document.getElementById('plist').innerHTML = table(
      ['Naam', 'Mobile', 'Balance'],
      rows.map(
        p => `<tr><td><a href="#/party/${p.id}">${esc(p.name)}</a></td><td>${esc(p.mobile)}</td>
      <td class="n">${Number(p.balance) > 0 ? '₹' + M(p.balance) + ' lena' : Number(p.balance) < 0 ? '₹' + M(-p.balance) + ' dena' : '—'}</td></tr>`,
      ),
      { num: [2] },
    );
  };
  document.getElementById('ps').onsubmit = e => {
    e.preventDefault();
    draw(e.target.q.value);
  };
  const pa = document.getElementById('pa');
  if (pa)
    pa.onsubmit = async e => {
      e.preventDefault();
      try {
        const r = await post('/api/parties', form(pa));
        location.hash = '#/party/' + r.id;
      } catch (x) {
        flash(document.getElementById('pam'), x.message);
      }
    };
  await draw('');
}
// ---------------- grahak profile (party page, and the right side of the udhaar page) ----------------
// One place for everything about a customer: who, how much, the actions (jama, bill, advance, WhatsApp, vaada),
// then tabs: khule bill, sab bill, jama / payment, khata statement, advance / rate fix, diary.
const initials = n =>
  String(n || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0] || '')
    .join('')
    .toUpperCase();
const PTABS = { open: 'Khule bill', bills: 'Sab bill', jama: 'Jama / payment', khata: 'Khata', adv: 'Advance / rate fix', diary: 'Diary' };
const ADV_STATUS = { chalu: ['Chalu', 'ok'], poora: ['Poora laga', ''], wapas: ['Wapas diya', 'bad'] };
const advTag = a =>
  `<span class="tag ${ADV_STATUS[a.status][1]}">${ADV_STATUS[a.status][0]}</span>${expired(a) ? ' <span class="tag bad">Rate fix ki tareekh nikli</span>' : ''}`;
const expired = a => !!(a.rate && a.valid_till && a.status === 'chalu' && String(a.valid_till).slice(0, 10) < today());
const metalName = m => (m === 'gold' ? 'Gold' : 'Chandi');
const advFix = a => (a.rate ? `${metalName(a.metal)} ${esc(a.purity)} · ₹${M(a.rate)}/g · ${W(a.weight_mg)} g` : '—');
const advLeft = a => (a.status === 'wapas' ? '—' : `₹${M(a.left)}${a.rate ? `<br><small class="muted">${W(a.left_mg)} g rate fix</small>` : ''}`);
const BILL_STATUS = { cancelled: ['Cancel', 'bad'], returned: ['Wapsi', 'bad'], converted: ['Invoice bani', 'ok'] };
const JAMA_KIND = { payment: 'Khata jama', bill_paid: 'Bill ke saath', advance: 'Advance' };

// Draw the profile of party `id` into `el`. Returns the party (or null).
async function renderProfile(el, id) {
  const [d, ud] = await Promise.all([api('/api/parties/' + id), api('/api/udhaar?party=' + Number(id))]);
  const p = d.party,
    u = ud.find(x => x.id === p.id);
  const diary = await udhaarDiary(p, u);
  const net = d.balance,
    openTotal = d.openBills.reduce((s, b) => s + Number(b.open_amount), 0);
  const overdueBills = d.openBills.filter(b => b.due_date && String(b.due_date).slice(0, 10) < today());
  const chalu = d.advances.filter(a => a.status === 'chalu'),
    advMoney = chalu.reduce((s, a) => s + a.left, 0),
    advMg = chalu.reduce((s, a) => s + a.left_mg, 0);
  const money = d.ledger.filter(l => JAMA_KIND[l.ref_type] && (Number(l.credit) || (l.ref_type !== 'bill_paid' && Number(l.debit))));
  const last = [...money].reverse().find(l => Number(l.credit) > 0);
  const advByNo = Object.fromEntries(d.advances.map(a => [a.number, a.id]));
  const counts = { open: d.openBills.length, bills: d.bills.length, jama: money.length, adv: d.advances.length };
  // The open tab is remembered for this grahak only; another grahak starts on khule bill (or jama if none).
  const saved = JSON.parse(sessionStorage.getItem('ptab') || '{}');
  let tab = saved.id === p.id && PTABS[saved.tab] ? saved.tab : d.openBills.length ? 'open' : 'jama';
  const [netLabel, netCls] = net > 0 ? ['Lena hai (kul baaki)', 'due'] : net < 0 ? ['Dukaan par jama (advance)', 'plus'] : ['Hisaab barabar', ''];

  const panels = {
    open: table(
      ['Bill', 'Date', 'Due', 'Udhaar', 'Abhi baaki', ''],
      d.openBills.map(
        b => `<tr><td><a href="#/bill/${b.id}">${esc(b.number)}</a></td><td>${dmy(b.date)}</td>
      <td>${dmy(b.due_date)}${b.due_date && String(b.due_date).slice(0, 10) < today() ? ' <span class="tag bad">Overdue</span>' : ''}</td><td class="n">${M(b.udhaar)}</td><td class="n"><b>${M(b.open_amount)}</b></td>
      <td>${canWrite() ? `<button class="btn small primary" data-jbill="${b.id}">Is bill par jama</button>` : ''}</td></tr>`,
      ),
      { num: [3, 4], empty: 'Koi khula bill nahi' },
    ),
    bills: table(
      ['Bill / quotation', 'Date', 'Total', 'Udhaar', 'Haalat'],
      d.bills.map(
        b => `<tr><td><a href="#/bill/${b.id}">${esc(b.number)}</a>${b.kind === 'quotation' ? ' <span class="tag">quotation</span>' : ''}</td>
      <td>${dmy(b.date)}</td><td class="n">${M(b.total)}</td><td class="n">${Number(b.udhaar) ? M(b.udhaar) : ''}</td><td>${BILL_STATUS[b.status] ? `<span class="tag ${BILL_STATUS[b.status][1]}">${BILL_STATUS[b.status][0]}</span>` : ''}</td></tr>`,
      ),
      { num: [2, 3], empty: 'Abhi koi bill nahi' },
    ),
    jama: table(
      ['Date', 'Kya', 'Ref', 'Mode / note', 'Aaya ₹', 'Gaya ₹', ''],
      [...money].reverse().map(
        l => `<tr><td>${dmy(l.date)}</td><td>${JAMA_KIND[l.ref_type]}</td>
      <td>${l.invoice_id ? `<a href="#/bill/${l.invoice_id}">${esc(l.ref_no)}</a>` : l.ref_type === 'advance' && advByNo[l.ref_no] ? `<a href="#/advance/${advByNo[l.ref_no]}">${esc(l.ref_no)}</a>` : esc(l.ref_no)}</td>
      <td>${esc(l.note)}</td><td class="n">${Number(l.credit) ? M(l.credit) : ''}</td><td class="n">${Number(l.debit) ? M(l.debit) : ''}</td>
      <td>${l.ref_type === 'payment' && isOwner() ? `<span class="toolbar"><button class="btn small" data-payedit="${l.id}">Badlo</button><button class="btn small danger" data-paydel="${l.id}">Hatao</button></span>` : ''}</td></tr>`,
      ),
      { num: [4, 5], empty: 'Abhi koi paisa nahi aaya' },
    ),
    khata: `<div class="doc inv">${docHeader(S, 'Party Statement', '', [
      ['Date', esc(dmy(today()))],
      [net >= 0 ? 'Baaki (lena)' : 'Dukaan ko dena', '₹ ' + M(Math.abs(net))],
    ])}
      <div class="box cols bill-to"><div><span class="lbl">Party</span><div class="cust">${esc(p.name)}</div><div>${[esc(p.mobile), esc(p.address), p.gstin && 'GSTIN ' + esc(p.gstin)].filter(Boolean).join(' · ')}</div></div>
        <div>${d.aging.overdue ? '<span class="tag bad">Overdue</span><br>' : ''}Kitna purana: ${
          Object.entries(d.aging.buckets)
            .filter(([, v]) => v)
            .map(([k, v]) => `${k} din ₹${M(v)}`)
            .join(' · ') || '—'
        }</div></div>
      <div class="box" style="padding:8px 12px">
      ${table(
        ['Date', 'Type', 'Ref', 'Note', 'Debit (lena)', 'Credit (jama)', 'Balance'],
        d.ledger.map(
          l => `<tr><td>${dmy(l.date)}</td><td>${esc(l.ref_type)}</td>
        <td>${l.invoice_id ? `<a href="#/bill/${l.invoice_id}">${esc(l.ref_no)}</a>` : esc(l.ref_no)}</td><td>${esc(l.note)}</td><td class="n">${Number(l.debit) ? M(l.debit) : ''}</td>
        <td class="n">${Number(l.credit) ? M(l.credit) : ''}</td><td class="n">${M(l.balance)}</td></tr>`,
        ),
        { num: [4, 5, 6] },
      )}</div></div>`,
    adv: `${canWrite() ? '<p><button class="btn small" data-pa="adv">+ Naya advance / rate fix</button></p>' : ''}
      ${table(
        ['Advance', 'Date', 'Rakam', 'Rate fix', 'Bacha', 'Kab tak', 'Haalat'],
        d.advances.map(
          a => `<tr><td><a href="#/advance/${a.id}">${esc(a.number)}</a></td><td>${dmy(a.date)}</td>
        <td class="n">${M(a.amount)}</td><td>${advFix(a)}</td><td class="n">${advLeft(a)}</td><td>${dmy(a.valid_till) || '—'}</td><td>${advTag(a)}</td></tr>`,
        ),
        { num: [2, 4], empty: 'Koi advance nahi' },
      )}`,
    diary,
  };
  const kpi = (label, value, small, cls = '') => `<div class="kpi ${cls}"><span>${label}</span><b>${value}</b><small>${small}</small></div>`;

  el.innerHTML = `<div class="card prof-head noprint">
      <div class="who"><span class="avatar" aria-hidden="true">${esc(initials(p.name))}</span>
        <div><h2 class="pname">${esc(p.name)}</h2>
          <div class="muted"><a href="tel:${esc(p.mobile)}">${esc(p.mobile)}</a>${p.address ? ' · ' + esc(p.address) : ''}${p.gstin ? ' · GSTIN ' + esc(p.gstin) : ''}</div>
          <div class="tags">${d.aging.overdue ? '<span class="tag bad">Overdue</span>' : ''}${u && NEXT[u.next][0] ? `<span class="tag ${NEXT[u.next][1]}">${NEXT[u.next][0]}</span>` : ''}${u?.promise && u.next !== 'ok' ? `<span class="tag">Vaada ${vaadaText(u)}</span>` : ''}</div></div></div>
      <div class="bal ${netCls}"><span>${netLabel}</span><b>₹${M(Math.abs(net))}</b></div>
      <div class="acts toolbar">${canWrite() ? '<button class="btn primary" data-pa="jama">Jama karo</button><button class="btn" data-pa="bill">+ Naya bill</button><button class="btn" data-pa="adv">+ Advance / rate fix</button>' : ''}
        ${u && u.balance > 0 ? remindBtn(u, 'WhatsApp yaad') : waBtn(p.mobile, `${S.shop.name}: Namaste ${p.name} ji`)}${canWrite() ? '<button class="btn" data-pa="vaada">Vaada / note</button>' : ''}
        <button class="btn" data-pa="print">Statement print</button>${isOwner() ? '<button class="btn" data-pa="edit">Badlo</button><button class="btn danger" data-pa="delete">Delete</button>' : ''}</div>
    </div>
    <p id="pmsg" role="status" class="noprint"></p>
    <div id="pbox" class="noprint"></div>
    <div class="grid g4 pk noprint">
      ${kpi('Khule bill ka udhaar', '₹' + M(openTotal), `${d.openBills.length} bill${net > openTotal ? ` · purana baaki ₹${M(net - openTotal)}` : ''}`, openTotal ? 'dark' : '')}
      ${kpi('Kitna purana', net > 0 ? `${u?.oldestDays ?? 0} din` : '—', overdueBills.length ? `${overdueBills.length} bill overdue · ₹${M(overdueBills.reduce((s, b) => s + Number(b.open_amount), 0))}` : d.aging.overdue ? 'due date nikal gayi' : 'overdue nahi')}
      ${kpi('Aakhri jama', last ? '₹' + M(last.credit) : '—', last ? `${dmy(last.date)} · ${JAMA_KIND[last.ref_type]}` : 'abhi kuch nahi')}
      ${kpi('Advance bacha', '₹' + M(advMoney), advMg ? `${W(advMg)} g rate fix` : `${chalu.length} chalu advance`)}
    </div>
    <div class="ptabs noprint" role="tablist" aria-label="Grahak ki jaankari">${Object.entries(PTABS)
      .map(
        ([k, l]) =>
          `<button type="button" role="tab" class="ptab" id="tab-${k}" aria-controls="panel-${k}" data-tab="${k}" aria-selected="${k === tab}">${l}${counts[k] != null ? ` <b>${counts[k]}</b>` : ''}</button>`,
      )
      .join('')}</div>
    ${Object.keys(PTABS)
      .map(
        k =>
          `<div class="ppanel ${k === 'diary' ? '' : 'card'}" role="tabpanel" id="panel-${k}" aria-labelledby="tab-${k}" data-panel="${k}" ${k === tab ? '' : 'hidden'}>${panels[k]}</div>`,
      )
      .join('')}`;
  wireDiary(p.id);

  const box = el.querySelector('#pbox');
  const show = t => {
    tab = t;
    sessionStorage.setItem('ptab', JSON.stringify({ id: p.id, tab: t }));
    el.querySelectorAll('.ptab').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
    el.querySelectorAll('.ppanel').forEach(x => {
      x.hidden = x.dataset.panel !== t;
    });
  };
  const done = async msg => {
    await route();
    flash(document.getElementById('pmsg'), msg, true);
  };

  // Jama (or money given by the shop): optional bill, "Poora" fills what is due.
  const jamaForm = (billId = '') => {
    box.innerHTML = `<form class="card" id="jf"><h2>Jama karo: ${esc(p.name)}</h2>
      <p class="muted" style="margin-top:0">Jitna aaya utna likho: thoda, aadha ya poora. Baaki turant kam hoga aur "Jama / payment" mein date ke saath dikhega.</p>
      <div class="grid g3 jgrid">
        <div><label for="ja">Kitna ₹</label><input id="ja" name="amount" inputmode="decimal" required></div>
        <div><label for="jm">Kaise</label><select id="jm" name="mode">${MODES.map(m => opt(m, MODE_NAME[m])).join('')}</select></div>
        <div class="jdir"><label for="jb">Kis bill par</label><select id="jb" name="invoice_id">${opt('', 'Kul baaki par')}${d.openBills.map(b => opt(b.id, `${b.number} · baaki ₹${M(b.open_amount)}`, String(billId))).join('')}</select></div>
        <div class="jdir"><label for="jd">Kaunsa</label><select id="jd" name="direction">${opt('in', 'Grahak ne diya (jama)')}${opt('out', 'Dukaan ne diya')}</select></div>
        <div class="span2"><label for="jn">Note</label><input id="jn" name="note" placeholder="jaise: beta de gaya"></div>
      </div>
      <div class="toolbar" style="margin-top:10px"><button class="btn primary">Save</button><button type="button" class="btn" id="jfull"></button><button type="button" class="btn" id="jfx">Band karo</button></div>
      <p id="jfm"></p></form>`;
    const f = box.querySelector('#jf'),
      due = () => {
        const b = d.openBills.find(x => String(x.id) === f.invoice_id.value);
        return b ? Number(b.open_amount) : Math.max(net, 0);
      };
    const label = () => {
      const v = due();
      box.querySelector('#jfull').textContent = `Poora ₹${M(v)}`;
      box.querySelector('#jfull').hidden = !v || f.direction.value !== 'in';
    };
    f.invoice_id.onchange = f.direction.onchange = label;
    label();
    box.querySelector('#jfull').onclick = () => {
      f.amount.value = (due() / 100).toFixed(2);
    };
    box.querySelector('#jfx').onclick = () => {
      box.innerHTML = '';
    };
    f.onsubmit = async e => {
      e.preventDefault();
      const v = form(f),
        paise = Math.round(Number(v.amount) * 100);
      if (
        v.direction === 'in' &&
        paise > Math.max(net, 0) &&
        !confirm(`₹${M(paise)} kul baaki (₹${M(Math.max(net, 0))}) se zyada hai. Zyada paisa grahak ke khate mein jama (advance) rahega. Theek hai?`)
      )
        return;
      try {
        await post('/api/payments', { ...v, party_id: p.id, invoice_id: v.invoice_id ? Number(v.invoice_id) : null });
        refreshBadge();
        sessionStorage.setItem('ptab', JSON.stringify({ id: p.id, tab: 'jama' }));
        const left = v.direction === 'in' ? net - paise : net + paise;
        await done(
          `₹${M(paise)} ${v.direction === 'in' ? 'jama ho gaya' : 'diya likh liya'}. ${p.name}: ${left > 0 ? 'ab baaki ₹' + M(left) : left < 0 ? 'advance ₹' + M(-left) : 'hisaab barabar'}.`,
        );
      } catch (x) {
        flash(box.querySelector('#jfm'), x.message);
      }
    };
    f.amount.focus();
    box.scrollIntoView({ block: 'nearest' });
  };

  el.onclick = async e => {
    const t = e.target.closest('[data-tab],[data-pa],[data-jbill],[data-payedit],[data-paydel]');
    if (!t) return;
    const { tab: tb, pa, jbill, payedit, paydel } = t.dataset;
    if (tb) return show(tb);
    if (jbill) return jamaForm(jbill);
    if (pa === 'jama') return jamaForm();
    if (pa === 'bill') {
      sessionStorage.setItem(
        'prefill',
        JSON.stringify({ customer: { name: p.name, mobile: p.mobile, address: p.address, gstin: p.gstin, pan: p.pan, state_code: p.state_code } }),
      );
      location.hash = '#/new/invoice';
      return;
    }
    if (pa === 'adv') {
      sessionStorage.setItem('advprefill', JSON.stringify({ name: p.name, mobile: p.mobile, address: p.address }));
      location.hash = '#/advance/new';
      return;
    }
    if (pa === 'vaada') {
      box.innerHTML = '';
      show('diary');
      document.getElementById('dk')?.focus();
      return;
    }
    if (pa === 'print') {
      box.innerHTML = '';
      show('khata');
      print();
      return;
    }
    if (pa === 'edit') {
      box.innerHTML = `<form class="card" id="pef"><h2>Grahak badlo</h2><div class="grid g3">
        ${[
          ['name', 'Naam'],
          ['mobile', 'Mobile'],
          ['address', 'Pata'],
          ['gstin', 'GSTIN'],
          ['pan', 'PAN'],
          ['state_code', 'State code'],
        ]
          .map(([k, l]) => `<div><label for="pe-${k}">${l}</label><input id="pe-${k}" name="${k}" value="${esc(p[k])}"></div>`)
          .join('')}</div>
        <p class="muted">Purane bill par jo naam chhapa hai wo nahi badlega; khata aur naye bill naye naam se.</p>
        <button class="btn primary">Save</button> <button type="button" class="btn" id="pex">Rehne do</button> <span id="pem"></span></form>`;
      box.querySelector('#pex').onclick = () => {
        box.innerHTML = '';
      };
      box.querySelector('#pef').onsubmit = async ev => {
        ev.preventDefault();
        try {
          await put('/api/parties/' + p.id, form(ev.target));
          await done('Grahak ki jaankari badal di');
        } catch (x) {
          flash(box.querySelector('#pem'), x.message);
        }
      };
      return;
    }
    if (pa === 'delete') {
      const word = sureDelete(`Grahak ${p.name} (${p.mobile})`);
      if (!word) return;
      try {
        await del('/api/parties/' + p.id, word);
        refreshBadge();
        location.hash = location.hash.startsWith('#/udhaar') ? '#/udhaar' : '#/parties';
      } catch (x) {
        alert(x.message);
      }
      return;
    }
    const l = d.ledger.find(x => String(x.id) === (payedit || paydel));
    if (!l) return;
    const payId = l.ref_no.slice(3); // ref RC-<payment id>
    if (paydel) {
      const word = sureDelete(`Payment ${l.ref_no} (₹${M(Number(l.credit) || Number(l.debit))})`);
      if (!word) return;
      try {
        await del('/api/payments/' + payId, word);
        await done('Payment hata diya');
      } catch (x) {
        alert(x.message);
      }
      return;
    }
    const [mode, ...rest] = String(l.note).split(' · ');
    box.innerHTML = `<form class="card" id="pyf"><h2>Payment ${esc(l.ref_no)} badlo (${dmy(l.date)})</h2><div class="row">
      <div><label for="py-a">Amount ₹</label><input id="py-a" name="amount" inputmode="decimal" required value="${(Number(l.credit) || Number(l.debit)) / 100}"></div>
      <div><label for="py-m">Mode</label><select id="py-m" name="mode">${MODES.map(m => opt(m, MODE_NAME[m], mode)).join('')}</select></div>
      <div><label for="py-n">Note</label><input id="py-n" name="note" value="${esc(rest.join(' · '))}"></div>
      <button class="btn primary" style="flex:0 0 auto">Save</button><button type="button" class="btn" style="flex:0 0 auto" id="pyx">Rehne do</button></div><p id="pym"></p></form>`;
    box.scrollIntoView({ block: 'nearest' });
    box.querySelector('#pyx').onclick = () => {
      box.innerHTML = '';
    };
    box.querySelector('#pyf').onsubmit = async ev => {
      ev.preventDefault();
      try {
        await put('/api/payments/' + payId, form(ev.target));
        await done('Payment badal diya');
      } catch (x) {
        flash(box.querySelector('#pym'), x.message);
      }
    };
  };
  return p;
}

// Party page = the profile on its own.
async function partyView(id) {
  main.innerHTML = '<div class="top noprint"><a class="btn small" href="#/parties">← Sab grahak</a></div><div id="prof"></div>';
  await renderProfile(document.getElementById('prof'), id);
}

// ---------------- udhaar ----------------
// The server tells us, per party, what to do next (`next`, see udhaarNext in shared/calc.js).
// Here: the label and colour for each of those.
const NEXT = {
  promise_broken: ['Vaada toota', 'bad'],
  promise_today: ['Aaj vaade ka din', 'gold'],
  remind: ['Yaad dilana hai', 'gold'],
  wait: ['Vaada diya hai', 'ok'],
  ok: ['', ''],
};
const TODO = ['promise_broken', 'promise_today', 'remind']; // these show in "Aaj ka kaam"
const dmy = d => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');
const daysSince = d => Math.round((new Date(today()) - new Date(String(d).slice(0, 10))) / 864e5);

// The WhatsApp text for one udhaar row. If a vaada was broken or is due today, the vaada message is used.
function udhaarMsg(u) {
  const promised = u.promise && ['promise_broken', 'promise_today'].includes(u.next);
  return fill(promised ? S.udhaar.promise_reminder : S.udhaar.reminder, {
    name: u.name,
    amount: M(u.balance),
    days: u.oldestDays ?? 0,
    shop: S.shop.name,
    upi: S.upi.id || '',
    promise_date: promised ? dmy(u.promise.promise_date) : '',
    promise_amount: promised ? M(u.promise.promise_amount) : '',
  });
}
// WhatsApp button that also writes "reminder bheja" in the party's udhaar diary (see the click handler below).
const remindBtn = (u, label = 'WhatsApp') => {
  const b = waBtn(u.mobile, udhaarMsg(u), label);
  return b && canWrite() ? b.replace('<a ', `<a data-remind="${u.id}" `) : b;
};
// One click handler for every reminder button on every page: log it, mark the button, refresh the menu badge.
// The WhatsApp chat still opens normally (we do not stop the link).
document.addEventListener('click', e => {
  const a = e.target.closest('[data-remind]');
  if (!a) return;
  post(`/api/udhaar/${a.dataset.remind}/followup`, { kind: 'reminder', note: 'WhatsApp' })
    .then(() => {
      a.textContent = 'Bheja ✓';
      a.closest('tr')?.classList.add('done');
      refreshBadge();
    })
    .catch(() => {});
});
// Last reminder as "aaj" / "3 din pehle", with how many reminders in total.
const lastSent = u => (u.lastReminder ? `${daysSince(u.lastReminder) ? daysSince(u.lastReminder) + ' din pehle' : 'aaj'} · ${u.reminders} baar` : '—');
const vaadaText = u => (u.promise ? `${dmy(u.promise.promise_date)}${u.promise.promise_amount ? ' · ₹' + M(u.promise.promise_amount) : ''}` : '—');

// Menu badge: how many udhaar parties need something today.
async function refreshBadge() {
  const b = document.getElementById('udhaar-badge');
  try {
    const s = await api('/api/udhaar/summary', { keep: true });
    b.textContent = s.todo;
    b.hidden = !s.todo;
    b.title = `${s.todo} party ko aaj yaad dilana / vaada dekhna hai`;
  } catch {
    b.hidden = true;
  }
}

// Udhaar page (#/udhaar): totals on top, then one register (bahi) of every grahak with baaki.
// A line opens that grahak's full profile on its own page (#/udhaar/<party id>).
async function udhaar(sel) {
  if (sel) {
    main.innerHTML = `<a class="btn small noprint" href="#/udhaar" style="margin-bottom:12px">← Udhaar register</a><div id="uprof"></div>`;
    await renderProfile(document.getElementById('uprof'), Number(sel));
    // "Jama" in the register: open the jama form right away
    if (sessionStorage.getItem('uopen') === sel) {
      sessionStorage.removeItem('uopen');
      document.querySelector('.prof-head [data-pa=jama]')?.click();
    }
    return;
  }
  const all = (await api('/api/udhaar')).filter(u => u.balance > 0);
  const todo = all.filter(u => TODO.includes(u.next));
  const sum = list => list.reduce((x, u) => x + u.balance, 0);
  const FILTERS = {
    todo: ['Aaj ka kaam', u => TODO.includes(u.next)],
    all: ['Sab', () => true],
    overdue: ['Overdue', u => u.overdue],
    vaada: ['Vaada wale', u => u.promise && u.next !== 'ok'],
  };
  let f = sessionStorage.getItem('uf');
  if (!FILTERS[f]) f = todo.length ? 'todo' : 'all';
  main.innerHTML =
    top('Udhaar', '<button class="btn" data-dl="/api/reports/udhaar?format=csv">Excel</button><button class="btn" data-print>Print</button>') +
    `
    <h2 class="print-only">${esc(S.shop.name)}: Udhaar register · ${dmy(today())}</h2>
    <div class="grid g4 ukpi" style="margin-bottom:16px">
      <div class="kpi dark"><span>Kul udhaar baaki</span><b>₹${M(sum(all))}</b><small>${all.length} grahak</small></div>
      <div class="kpi"><span>Overdue (due date nikal gayi)</span><b>₹${M(sum(all.filter(u => u.overdue)))}</b><small>${all.filter(u => u.overdue).length} grahak</small></div>
      <div class="kpi"><span>Aaj ka kaam</span><b>${todo.length} grahak</b><small>Yaad dilana ${all.filter(u => u.next === 'remind').length} · vaada ${all.filter(u => u.next.startsWith('promise')).length}</small></div>
      <div class="kpi"><span>Vaade aage ke</span><b>${all.filter(u => u.next === 'wait').length} grahak</b><small>₹${M(sum(all.filter(u => u.next === 'wait')))} aane wala</small></div>
    </div>
    <div class="card">
      <div class="ubar noprint">
        <div class="toolbar" role="radiogroup" aria-label="Kaunse dikhayein">${Object.entries(FILTERS)
          .map(
            ([k, [label, fn]]) =>
              `<label class="pill"><input type="radio" name="uf" value="${k}" ${k === f ? 'checked' : ''}> ${label} (${all.filter(fn).length})</label>`,
          )
          .join('')}</div>
        <div class="only-stack"><label for="usort" class="sr">Kram</label><select id="usort">${opt('', 'Kram: jaisa hai')}${opt('balance:-1', 'Baaki: zyada pehle')}${opt('balance:1', 'Baaki: kam pehle')}${opt('days:-1', 'Din: purana pehle')}${opt('name:1', 'Naam: A-Z')}${opt('vaada:1', 'Vaada: jaldi wala pehle')}${opt('paid:-1', 'Aakhri jama: naya pehle')}</select></div>
        <div><label for="uq" class="sr">Naam ya mobile</label><input id="uq" type="search" placeholder="Naam ya mobile se dhoondo" value="${esc(sessionStorage.getItem('uq') || '')}"></div>
      </div>
      <p class="muted noprint" style="margin:8px 0 0">Line par click karo: grahak ka poora khata khulega. Paisa aaye to <b>Jama</b> dabao.<span class="hide-stack"> Column ka naam (Baaki, Din…) dabao to us hisaab se line lagengi.</span></p>
      <div id="ureg"></div>
    </div>`;

  // Column sort: key -> [value of a line, first direction]. Empty values (no vaada / no jama) always go last.
  const SORTS = {
    name: [u => u.name.toLowerCase(), 1],
    balance: [u => u.balance, -1],
    days: [u => u.oldestDays ?? 0, -1],
    vaada: [u => (u.promise && u.next !== 'ok' ? String(u.promise.promise_date).slice(0, 10) : null), 1],
    paid: [u => (u.lastPaid ? String(u.lastPaid.date).slice(0, 10) : null), -1],
  };
  let [sk, sd] = (sessionStorage.getItem('us') || '').split(':');
  sd = Number(sd);
  if (!SORTS[sk]) sk = '';
  const th = (k, label, cls = '') =>
    `<th class="${cls}" aria-sort="${sk === k ? (sd > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="sortb" data-sort="${k}">${label}</button></th>`;
  // Only the first lines are drawn (a shop can have thousands with udhaar); totals, filters, search and sort use all of them.
  const PAGE = 200;
  let shown = PAGE;
  const draw = (more = false) => {
    shown = more ? shown + PAGE : PAGE;
    const s = document.getElementById('uq').value.trim().toLowerCase();
    const rows = all.filter(FILTERS[f][1]).filter(u => !s || u.name.toLowerCase().includes(s) || String(u.mobile).includes(s));
    const us = document.getElementById('usort');
    us.value = sk + ':' + sd;
    if (us.selectedIndex < 0) us.value = '';
    if (sk) {
      const v = SORTS[sk][0];
      rows.sort((a, b) => {
        const x = v(a),
          y = v(b);
        return x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? -sd : sd;
      });
    }
    document.getElementById('ureg').innerHTML = `<div class="scroll"><table class="ureg"><thead><tr>
      ${th('name', 'Grahak')}${th('balance', 'Baaki ₹', 'n')}${th('days', 'Din', 'n')}<th>Haalat</th>${th('vaada', 'Vaada', 'opt')}${th('paid', 'Aakhri jama', 'opt')}<th class="noprint"><span class="sr">Kaam</span></th></tr></thead>
      <tbody>${
        rows
          .slice(0, shown)
          .map(u => {
            const [label, cls] = NEXT[u.next];
            return `<tr data-go="${u.id}"><td><a href="#/udhaar/${u.id}"><b>${esc(u.name)}</b></a><br><small class="muted">${esc(u.mobile)}</small></td>
          <td class="n"><b>${M(u.balance)}</b></td><td class="n">${u.oldestDays ?? 0}</td>
          <td>${u.overdue ? '<span class="tag bad">Overdue</span> ' : ''}${label ? `<span class="tag ${cls}">${label}</span>` : ''}</td>
          <td class="opt">${u.promise && u.next !== 'ok' ? vaadaText(u) : '—'}</td>
          <td class="opt">${u.lastPaid ? `₹${M(u.lastPaid.amount)}<br><small class="muted">${dmy(u.lastPaid.date)}</small>` : '<span class="muted">kuch nahi</span>'}</td>
          <td class="noprint"><div class="uacts">${remindBtn(u)}${canWrite() ? `<a class="btn small" href="#/udhaar/${u.id}" data-jama="${u.id}">Jama</a>` : ''}</div></td></tr>`;
          })
          .join('') || `<tr><td colspan="7" class="muted">${f === 'todo' ? 'Aaj kisi ko yaad dilana nahi hai' : 'Koi grahak nahi mila'}</td></tr>`
      }</tbody>
      ${rows.length ? `<tfoot><tr><th>Kul (${rows.length} grahak)</th><th class="n">${M(sum(rows))}</th><th colspan="5"></th></tr></tfoot>` : ''}</table></div>
      ${
        rows.length > shown
          ? `<p class="umore">${shown} / ${rows.length} grahak dikh rahe hain. <button type="button" class="btn noprint" data-more>Aur ${Math.min(PAGE, rows.length - shown)} dikhao</button>
        <span class="muted">Poori list: Excel. Kisi ko dhoondna ho to upar naam ya mobile likho.</span></p>`
          : ''
      }`;
  };
  main.onchange = e => {
    if (e.target.name === 'uf') {
      f = e.target.value;
      sessionStorage.setItem('uf', f);
      draw();
    }
    if (e.target.id === 'usort') {
      [sk, sd] = e.target.value.split(':');
      sd = Number(sd);
      sessionStorage.setItem('us', e.target.value);
      draw();
    }
  };
  main.oninput = e => {
    if (e.target.id === 'uq') {
      sessionStorage.setItem('uq', e.target.value);
      draw();
    }
  };
  // A click anywhere on a line opens that grahak (links and buttons keep their own job).
  document.getElementById('ureg').onclick = e => {
    const j = e.target.closest('[data-jama]');
    if (j) {
      sessionStorage.setItem('uopen', j.dataset.jama);
      return;
    }
    if (e.target.closest('[data-more]')) {
      draw(true);
      document.querySelector('[data-more]')?.focus();
      return;
    }
    const so = e.target.closest('[data-sort]');
    if (so) {
      const k = so.dataset.sort;
      sd = sk === k ? -sd : SORTS[k][1];
      sk = k;
      sessionStorage.setItem('us', sk + ':' + sd);
      draw();
      document.querySelector(`[data-sort="${k}"]`).focus();
      return;
    }
    const r = e.target.closest('[data-go]');
    if (!r || e.target.closest('a, button')) return;
    location.hash = '#/udhaar/' + r.dataset.go;
  };
  draw();
}

// ---------------- advance (jama) and rate fix ----------------
// Customer gives money now; the rate of some grams can be fixed today. A later bill uses the money and the fixed rate.
async function advanceList() {
  const st = sessionStorage.getItem('advf') || 'chalu',
    qs = sessionStorage.getItem('advq') || '';
  const [rows, open] = await Promise.all([api(`/api/advances?status=${st}&q=${encodeURIComponent(qs)}`), api('/api/advances?status=chalu')]);
  const mg = m => open.filter(a => a.metal === m).reduce((s, a) => s + a.left_mg, 0);
  main.innerHTML =
    top('Advance / rate fix', canWrite() ? '<a class="btn primary" href="#/advance/new">+ Naya advance</a>' : '') +
    `
    <p class="muted" style="margin-top:-6px">Grahak abhi paisa deta hai, aur chahe to aaj ka rate kuch gram ke liye fix ho jata hai. Bill banate waqt "Advance / rate fix" chuno: paisa bill mein jud jata hai aur fix wale gram par wahi rate lagta hai.</p>
    <div class="grid g4" style="margin-bottom:16px">
      <div class="kpi dark"><span>Chalu advance</span><b>${open.length}</b><small>${new Set(open.map(a => a.party_id)).size} grahak</small></div>
      <div class="kpi"><span>Kul bacha paisa (grahak ka)</span><b>₹${M(open.reduce((s, a) => s + a.left, 0))}</b><small>bill mein lagna baaki</small></div>
      <div class="kpi"><span>Gold rate fix bacha</span><b>${W(mg('gold'))} g</b><small>${open.filter(a => a.metal === 'gold' && a.left_mg).length} booking</small></div>
      <div class="kpi"><span>Chandi rate fix bacha</span><b>${W(mg('silver'))} g</b><small>${open.filter(a => expired(a)).length} ki tareekh nikal gayi</small></div>
    </div>
    <div class="card"><form id="advf" class="row noprint" style="align-items:end;margin-bottom:10px">
      <div class="toolbar" role="radiogroup" aria-label="Haalat" style="flex:3 1 380px">${[
        ['chalu', 'Chalu'],
        ['poora', 'Poora laga'],
        ['wapas', 'Wapas diya'],
        ['sab', 'Sab'],
      ]
        .map(([k, l]) => `<label class="pill"><input type="radio" name="status" value="${k}" ${k === st ? 'checked' : ''}> ${l}</label>`)
        .join('')}</div>
      <div><label for="advq">Naam, mobile ya number</label><input id="advq" name="q" type="search" value="${esc(qs)}"></div></form>
      ${table(
        ['Advance', 'Date', 'Grahak', 'Rakam', 'Rate fix', 'Bacha', 'Kab tak', 'Haalat'],
        rows.map(
          a => `<tr><td><a href="#/advance/${a.id}">${esc(a.number)}</a></td><td>${dmy(a.date)}</td>
        <td><a href="#/party/${a.party_id}">${esc(a.name)}</a><br><small class="muted">${esc(a.mobile)}</small></td><td class="n">${M(a.amount)}</td><td>${advFix(a)}</td>
        <td class="n">${advLeft(a)}</td><td>${dmy(a.valid_till) || '—'}</td><td>${advTag(a)}</td></tr>`,
        ),
        { num: [3, 5], empty: 'Is haalat mein koi advance nahi' },
      )}</div>`;
  const af = document.getElementById('advf');
  af.onchange = () => {
    sessionStorage.setItem('advf', af.status.value);
    route();
  };
  af.onsubmit = e => {
    e.preventDefault();
    sessionStorage.setItem('advq', af.q.value);
    route();
  };
}

// New advance (or, with `edit`, the owner changing one). Rate fix: metal, purity, rate (board; owner may type another),
// grams (blank = what the money buys), till when.
async function advanceForm(edit = null) {
  if (!canWrite()) throw new Error('CA advance nahi le sakta');
  const pre = JSON.parse(sessionStorage.getItem('advprefill') || 'null');
  sessionStorage.removeItem('advprefill');
  const rt = await api('/api/rates'),
    board = (m, p) => Number(rt.rates.find(r => r.metal === m && r.purity === p)?.paise_per_g || 0);
  const used = edit && (edit.used || edit.used_mg);
  const v = edit
    ? {
        name: edit.name,
        mobile: edit.mobile,
        amount: (edit.amount / 100).toFixed(2),
        mode: edit.mode,
        note: edit.note || '',
        fix: !!edit.rate,
        metal: edit.metal || 'gold',
        purity: edit.purity || '22K',
        rate: edit.rate ? (edit.rate / 100).toFixed(2) : '',
        weight: edit.rate ? W(edit.weight_mg) : '',
        valid_till: String(edit.valid_till || '').slice(0, 10),
      }
    : {
        name: pre?.name || '',
        mobile: pre?.mobile || '',
        address: pre?.address || '',
        amount: '',
        mode: 'cash',
        note: '',
        fix: false,
        metal: 'gold',
        purity: '22K',
        rate: '',
        weight: '',
        valid_till: '',
      };
  const purities = m => (m === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).map(p => opt(p, p, v.purity)).join('');
  main.innerHTML =
    top(
      edit ? `Advance ${edit.number} badlo` : 'Naya advance / rate fix',
      `<a class="btn" href="${edit ? '#/advance/' + edit.id : '#/advance'}">${edit ? 'Rehne do' : '← Advance list'}</a>`,
    ) +
    `
    <form id="af" class="grid bill-grid">
      <div>
        <div class="card"><h2>Grahak</h2><div class="grid g3">
          <div><label for="af-mobile">Mobile</label><input id="af-mobile" name="mobile" value="${esc(v.mobile)}" inputmode="numeric" maxlength="10" required ${edit ? 'disabled' : ''}></div>
          <div><label for="af-name">Naam</label><input id="af-name" name="name" value="${esc(v.name)}" required ${edit ? 'disabled' : ''}></div>
          <div><label for="af-address">Pata</label><input id="af-address" name="address" value="${esc(v.address || '')}" ${edit ? 'disabled' : ''}></div>
        </div><p class="muted" style="margin:8px 0 0">Purana grahak mobile se apne aap bhar jayega.</p></div>
        ${used ? `<p class="card">Is advance ko bill mein lagaya ja chuka hai, isliye ab sirf "Kab tak" aur note badlega. Rakam ya rate badalna ho to pehle bill se advance hatao.</p>` : ''}
        <div class="card"><h2>Paisa</h2><div class="grid g3">
          <div><label for="af-amount">Kitna ₹ diya</label><input id="af-amount" name="amount" value="${esc(v.amount)}" inputmode="decimal" required ${used ? 'disabled' : ''}></div>
          <div><label for="af-mode">Kaise</label><select id="af-mode" name="mode" ${used ? 'disabled' : ''}>${MODES.map(m => opt(m, MODE_NAME[m], v.mode)).join('')}</select></div>
          <div><label for="af-note">Note</label><input id="af-note" name="note" value="${esc(v.note)}" placeholder="jaise: shaadi ka set"></div>
        </div></div>
        <div class="card"><h2><label class="pill"><input type="checkbox" id="af-fix" name="fix" ${v.fix ? 'checked' : ''} ${used ? 'disabled' : ''}> Rate fix karna hai</label></h2>
          <div id="af-fixbox" ${v.fix ? '' : 'hidden'}><div class="grid g3">
            <div><label for="af-metal">Metal</label><select id="af-metal" name="metal" ${used ? 'disabled' : ''}>${opt('gold', 'Gold', v.metal)}${opt('silver', 'Chandi', v.metal)}</select></div>
            <div><label for="af-purity">Purity</label><select id="af-purity" name="purity" ${used ? 'disabled' : ''}>${purities(v.metal)}</select></div>
            <div><label for="af-rate">Rate ₹/g ${isOwner() ? '(khaali = aaj ka board)' : '(aaj ka board)'}</label><input id="af-rate" name="rate" value="${esc(v.rate)}" inputmode="decimal" ${isOwner() && !used ? '' : 'disabled'}></div>
            <div><label for="af-weight">Kitne gram ka rate fix</label><input id="af-weight" name="weight" value="${esc(v.weight)}" inputmode="decimal" ${used ? 'disabled' : ''}></div>
          </div><p class="muted" style="margin:8px 0 0">Gram khaali chhodo to rakam ÷ rate jitne gram fix honge.</p></div>
          <div class="grid g3" style="margin-top:10px"><div><label for="af-valid">Kab tak (rate fix ki aakhri tareekh)</label><input id="af-valid" name="valid_till" type="date" value="${esc(v.valid_till)}"></div></div></div>
      </div>
      <div class="card sumcard"><h2>Saar</h2><div id="af-sum"></div><p class="err" id="af-err" role="alert"></p>
        <button class="btn primary" style="width:100%">${edit ? 'Badlav save karo' : 'Advance save karo'}</button></div>
    </form>`;
  const f = document.getElementById('af');
  const rateNow = () => (f.rate.value ? Math.round(Number(f.rate.value) * 100) : board(f.metal.value, f.purity.value));
  const summary = () => {
    document.getElementById('af-fixbox').hidden = !f.fix.checked;
    if (!f.rate.value || f.rate.disabled) f.rate.placeholder = board(f.metal.value, f.purity.value) ? M(board(f.metal.value, f.purity.value)) : 'rate nahi';
    const amt = Math.round(Number(f.amount.value || 0) * 100),
      r = rateNow();
    const mgs = f.weight.value ? Math.round(Number(f.weight.value) * 1000) : r ? Math.floor((amt * 1000) / r) : 0;
    document.getElementById('af-sum').innerHTML =
      `<table class="sumbox"><tr><td>Advance</td><td class="n">₹${M(amt)}</td></tr><tr><td>Mode</td><td class="n">${MODE_NAME[f.mode.value]}</td></tr>
      ${
        f.fix.checked
          ? `<tr><td>Rate fix</td><td class="n">${metalName(f.metal.value)} ${esc(f.purity.value)}</td></tr><tr><td>Rate</td><td class="n">${r ? '₹' + M(r) + '/g' : '—'}</td></tr>
      <tr class="big"><td>Fix gram</td><td class="n">${W(mgs)} g</td></tr>${mgs && r ? `<tr><td>In gram ki keemat</td><td class="n">₹${M(Math.round((mgs * r) / 1000))}</td></tr>` : ''}`
          : '<tr><td>Rate fix</td><td class="n">nahi</td></tr>'
      }
      ${f.valid_till.value ? `<tr><td>Kab tak</td><td class="n">${dmy(f.valid_till.value)}</td></tr>` : ''}</table>`;
  };
  f.oninput = summary;
  f.metal.onchange = () => {
    f.purity.innerHTML = (f.metal.value === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).map(p => opt(p, p)).join('');
    summary();
  };
  f.mobile.onchange = async () => {
    if (!/^\d{10}$/.test(f.mobile.value)) return;
    const p = (await api('/api/parties?q=' + f.mobile.value).catch(() => [])).find(x => x.mobile === f.mobile.value);
    if (p) {
      f.name.value = p.name;
      f.address.value = p.address || '';
    }
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const x = form(f);
    const b = {
      customer: { name: x.name, mobile: x.mobile, address: x.address },
      amount: x.amount ?? v.amount,
      mode: x.mode ?? v.mode,
      note: x.note,
      valid_till: x.valid_till || null,
      fix: f.fix.checked,
      metal: f.metal.value,
      purity: f.purity.value,
      rate: f.rate.disabled ? '' : f.rate.value,
      weight: f.weight.value,
    };
    try {
      if (edit) {
        await put('/api/advances/' + edit.id, b);
        location.hash = '#/advance/' + edit.id;
        route();
      } else location.hash = '#/advance/' + (await post('/api/advances', b)).id;
    } catch (x2) {
      flash(document.getElementById('af-err'), x2.message);
    }
  };
  summary();
}

// One advance: printable receipt, where it was used, what is left; WhatsApp, bill with it, edit, give back, delete.
async function advanceView(id) {
  const a = await api('/api/advances/' + id);
  if (sessionStorage.getItem('advedit') === String(a.id)) {
    sessionStorage.removeItem('advedit');
    return advanceForm(a);
  }
  const waText =
    `${S.shop.name}: ${a.name} ji, aapka advance ₹${M(a.amount)} mila (${a.number}, ${dmy(a.date)}).` +
    (a.rate
      ? ` ${metalName(a.metal)} ${a.purity} ₹${M(a.rate)}/g par ${W(a.weight_mg)} g ka rate fix${a.valid_till ? ', ' + dmy(a.valid_till) + ' tak' : ''}.`
      : '') +
    ` Abhi bacha: ₹${M(a.left)}. Dhanyavaad.`;
  const unused = !a.uses.length;
  main.innerHTML =
    top(
      'Advance ' + a.number,
      `<button class="btn dark" data-print>Receipt print / PDF</button>${waBtn(a.mobile, waText)}
      ${a.status === 'chalu' && canWrite() ? '<button class="btn primary" id="advbill">Bill banao (is advance se)</button>' : ''}
      ${isOwner() && !a.refund_date ? '<button class="btn" id="advedit">Badlo</button>' : ''}
      ${isOwner() && a.status === 'chalu' ? '<button class="btn danger" id="advback">Wapas do</button>' : ''}
      ${isOwner() && unused && !a.refund_date ? '<button class="btn danger" id="advdel">Delete</button>' : ''}`,
    ) +
    `
    ${a.edited_at ? `<p class="muted noprint">Badla gaya: ${esc(String(a.edited_at).slice(0, 16))} (purana roop Audit log mein)</p>` : ''}
    <div id="advbox" class="noprint"></div>
    <div class="doc inv">${docHeader(S, 'Advance Receipt', '', [
      ['Receipt No.', esc(a.number)],
      ['Date', dmy(a.date)],
    ])}
      <div class="box cols bill-to"><div><span class="lbl">Grahak</span><div class="cust"><a href="#/party/${a.party_id}">${esc(a.name)}</a></div><div>${[esc(a.mobile), esc(a.party?.address)].filter(Boolean).join(' · ')}</div></div>
        <div><span class="lbl">Rate fix</span>${a.rate ? `<div class="cust">${metalName(a.metal)} ${esc(a.purity)} · ₹${M(a.rate)}/g</div><div>${W(a.weight_mg)} g${a.valid_till ? ' · ' + dmy(a.valid_till) + ' tak' : ''}</div>` : '<div>Nahi (sirf advance)</div>'}
          <div style="margin-top:4px">${advTag(a)}</div></div></div>
      <div class="box" style="padding:8px 12px">
        ${table(
          ['Date', 'Kya', 'Gram (rate fix)', 'Rakam ₹'],
          [
            `<tr><td>${dmy(a.date)}</td><td>Advance mila (${MODE_NAME[a.mode] || esc(a.mode)})${a.note ? ' · ' + esc(a.note) : ''}</td><td class="n">${a.rate ? W(a.weight_mg) : ''}</td><td class="n">${M(a.amount)}</td></tr>`,
            ...a.uses.map(
              x => `<tr><td>${dmy(x.date)}</td><td>Bill <a href="#/bill/${x.invoice_id}">${esc(x.number)}</a> mein laga${x.cancelled ? ' <span class="tag bad">bill cancel, wapas khula</span>' : ''}</td>
      <td class="n">${Number(x.fixed_mg) ? '− ' + W(x.fixed_mg) : ''}</td><td class="n">${Number(x.amount) ? '− ' + M(x.amount) : ''}</td></tr>`,
            ),
            ...(a.refund_date
              ? [
                  `<tr><td>${dmy(a.refund_date)}</td><td>Wapas diya (${MODE_NAME[a.refund_mode] || esc(a.refund_mode)})</td><td class="n"></td><td class="n">− ${M(a.refunded)}</td></tr>`,
                ]
              : []),
            `<tr class="total"><td></td><td><b>Bacha</b></td><td class="n"><b>${a.rate ? W(a.left_mg) : ''}</b></td><td class="n"><b>${M(Math.max(a.left, 0))}</b></td></tr>`,
          ],
          { num: [2, 3] },
        )}
        <p class="sub" style="margin:8px 0 0">Rate fix sirf upar likhe gram${a.valid_till ? ' aur tareekh' : ''} tak. Bill banate waqt ye advance bill mein jud jayega.</p></div>
      <div class="box cols" style="grid-template-columns:1fr 1fr"><div class="sub">Grahak ke sign</div><div style="text-align:right">For ${esc(S.shop.name)}<br><br><b>Authorized Signatory</b></div></div>
    </div>`;
  const on = (bid, fn) => {
    const b = document.getElementById(bid);
    if (b) b.onclick = fn;
  };
  on('advbill', () => {
    sessionStorage.setItem('prefill', JSON.stringify({ customer: { name: a.name, mobile: a.mobile, address: a.party?.address || '' }, advance: { id: a.id } }));
    location.hash = '#/new/invoice';
  });
  on('advedit', () => advanceForm(a));
  on('advdel', async () => {
    const word = sureDelete(`Advance ${a.number} (₹${M(a.amount)}, ${a.name})`);
    if (!word) return;
    try {
      await del('/api/advances/' + a.id, word);
      location.hash = '#/advance';
    } catch (x) {
      alert(x.message);
    }
  });
  on('advback', () => {
    const box = document.getElementById('advbox');
    box.innerHTML = `<form class="card" id="rbf"><h2>Advance wapas do: ₹${M(a.left)}</h2>
      <p class="muted" style="margin-top:0">Bacha hua poora paisa grahak ko wapas jayega aur ye advance band ho jayega${a.rate ? ' (rate fix bhi khatam)' : ''}.</p>
      <div class="row"><div><label for="rb-m">Kaise diya</label><select id="rb-m" name="mode">${MODES.map(m => opt(m, MODE_NAME[m])).join('')}</select></div>
      <button class="btn danger" style="flex:0 0 auto">Wapas diya</button><button type="button" class="btn" id="rbx" style="flex:0 0 auto">Rehne do</button></div><p id="rbm"></p></form>`;
    document.getElementById('rbx').onclick = () => {
      box.innerHTML = '';
    };
    document.getElementById('rbf').onsubmit = async e => {
      e.preventDefault();
      if (!confirm(`${a.name} ko ₹${M(a.left)} wapas dena pakka? Advance band ho jayega.`)) return;
      try {
        await post(`/api/advances/${a.id}/refund`, form(e.target));
        route();
      } catch (x) {
        flash(document.getElementById('rbm'), x.message);
      }
    };
  });
}

// Udhaar diary inside the party page: write a vaada or a note, see every reminder / vaada / note.
async function udhaarDiary(p, u) {
  const list = await api(`/api/udhaar/${p.id}/followups`);
  const KIND = { reminder: 'WhatsApp yaad', promise: 'Vaada', note: 'Note' };
  return `<div class="card noprint"><h2>Udhaar diary ${u && NEXT[u.next][0] ? `<span class="tag ${NEXT[u.next][1]}">${NEXT[u.next][0]}</span>` : ''}</h2>
    ${
      canWrite()
        ? `<form id="df" class="row">
      <div><label for="dk">Kya likhna hai</label><select id="dk" name="kind">${opt('promise', 'Vaada (kab dega)')}${opt('note', 'Note')}</select></div>
      <div data-pf><label for="dd">Kab tak</label><input id="dd" name="promise_date" type="date" min="${today()}"></div>
      <div data-pf><label for="da">Kitna ₹</label><input id="da" name="promise_amount" inputmode="decimal"></div>
      <div><label for="dn">Note</label><input id="dn" name="note"></div>
      <button class="btn primary" style="flex:0 0 auto">Save</button></form><p id="dm"></p>`
        : ''
    }
    ${table(
      ['Date', 'Kya', 'Vaada', 'Note', 'Kisne'],
      list.map(
        f => `<tr><td>${dmy(f.date)}</td><td>${KIND[f.kind]}</td>
      <td>${f.kind === 'promise' ? `${dmy(f.promise_date)}${Number(f.promise_amount) ? ' · ₹' + M(f.promise_amount) : ''}` : ''}</td><td>${esc(f.note)}</td><td>${esc(f.staff)}</td></tr>`,
      ),
      { empty: 'Abhi kuch nahi likha' },
    )}</div>`;
}
// Make the diary form work: show date/amount only for a vaada, save, redraw.
function wireDiary(partyId) {
  const df = document.getElementById('df');
  if (!df) return;
  const showPromise = () =>
    df.querySelectorAll('[data-pf]').forEach(el => {
      el.hidden = df.kind.value !== 'promise';
    });
  df.kind.onchange = showPromise;
  showPromise();
  df.onsubmit = async e => {
    e.preventDefault();
    try {
      await post(`/api/udhaar/${partyId}/followup`, form(df));
      refreshBadge();
      route();
    } catch (x) {
      flash(document.getElementById('dm'), x.message);
    }
  };
}

// ---------------- girvi ----------------
const G_STATUS = { chalu: 'Chalu', chhuda: 'Chhuda', neelam: 'Neelam' };
// Girvi list (only old girvi brought in by import) with interest due today.
async function girvi() {
  const qs = new URLSearchParams(sessionStorage.getItem('gq') || 'status=chalu');
  const rows = await api('/api/girvi?' + qs);
  const chalu = rows.filter(g => g.status === 'chalu');
  const tot = k => chalu.reduce((s, g) => s + Number(g[k]), 0);
  main.innerHTML =
    top(
      'Girvi',
      '<button class="btn" data-dl="/api/reports/girvi?format=csv">Excel</button>' +
        (isOwner() ? '<a class="btn" href="#/import">Purani girvi import</a>' : ''),
    ) +
    `
    <div class="grid g4" style="margin-bottom:16px">
      <div class="kpi dark"><span>Chalu girvi (is list mein)</span><b>${chalu.length}</b></div>
      <div class="kpi"><span>Kul mool</span><b>₹${M(tot('principal'))}</b></div>
      <div class="kpi"><span>Aaj tak byaaj</span><b>₹${M(tot('interest'))}</b></div>
      <div class="kpi"><span>Aaj chhudane par kul</span><b>₹${M(tot('due'))}</b></div>
    </div>
    <form id="gf" class="card row"><div><label for="gq">Dhoondo (number, naam, mobile, saamaan)</label><input id="gq" name="q" value="${esc(qs.get('q') || '')}"></div>
      <div><label for="gs">Haalat</label><select id="gs" name="status">${opt('', 'Sab')}${Object.entries(G_STATUS)
        .map(([k, v]) => opt(k, v, qs.get('status') || ''))
        .join('')}</select></div>
      <button class="btn" style="flex:0 0 auto">Dhoondo</button></form>
    <div class="card">${table(
      ['No', 'Naam', 'Date', 'Saamaan', 'Net g', 'Mool', 'Byaaj %', 'Mahine', 'Byaaj', 'Jama', 'Aaj baaki', 'Haalat'],
      rows.map(
        g => `<tr>
      <td><a href="#/girvi/${g.id}">${esc(g.old_no)}</a></td><td>${esc(g.name)}<div class="sub">${esc(g.mobile)}</div></td><td>${dmy(g.date)}</td><td>${esc(g.item)}<div class="sub">${esc(g.metal)}</div></td>
      <td class="n">${W(g.net_mg)}</td><td class="n">${M(g.principal)}</td><td class="n">${(g.rate_bp / 100).toFixed(2)}</td><td class="n">${g.months}</td><td class="n">${M(g.interest)}</td><td class="n">${M(g.paid)}</td>
      <td class="n"><b>${g.status === 'chalu' ? M(g.due) : '—'}</b></td><td><span class="tag ${g.status === 'chalu' ? 'ok' : ''}">${G_STATUS[g.status]}</span>${g.old ? ' <span class="tag bad">Purani</span>' : ''}
        ${g.status === 'chalu' ? waBtn(g.mobile, fill(S.girvi.reminder, { name: g.name, no: g.old_no, item: g.item, due: M(g.due), interest: M(g.interest), shop: S.shop.name })) : ''}</td></tr>`,
      ),
      { num: [4, 5, 6, 7, 8, 9, 10], empty: 'Koi girvi nahi mili. Purana record Import se laao.' },
    )}
    <p class="muted" style="margin:10px 0 0">Naya girvi dena is software mein nahi hai (licence chahiye). Byaaj ka tareeka Settings → Girvi mein.</p></div>`;
  document.getElementById('gf').onsubmit = e => {
    e.preventDefault();
    sessionStorage.setItem('gq', new URLSearchParams(form(e.target)));
    route();
  };
}

// One girvi: interest till today, jama, chhudana (release), neelam, printable receipt.
async function girviView(id) {
  const { girvi: g, payments, settings: s } = await api('/api/girvi/' + id);
  const chalu = g.status === 'chalu';
  const method =
    { month: 'har shuru hua mahina', day: 'din ke hisaab se', compound: 'saal par byaaj judta hai (chakravriddhi)' }[s.girvi.method] || s.girvi.method;
  const kv = rows => `<div class="kv">${rows.map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('')}</div>`;
  const gMsg = fill(s.girvi.reminder, { name: g.name, no: g.old_no, item: g.item, due: M(g.due), interest: M(g.interest), shop: s.shop.name });
  main.innerHTML =
    top(
      'Girvi ' + g.old_no,
      (chalu ? waBtn(g.mobile, gMsg) : '') + '<button class="btn dark" data-print>Receipt print</button><a class="btn" href="#/girvi">← Sab girvi</a>',
    ) +
    `
    ${
      chalu && canWrite()
        ? `<div class="grid g2 noprint" style="align-items:start">
      <form class="card" id="gj"><h2>Jama (byaaj / thoda mool)</h2><div class="row">
        <div><label for="ja">Amount ₹</label><input id="ja" name="amount" inputmode="decimal" required></div>
        <div><label for="jm">Mode</label><select id="jm" name="mode">${MODES.map(m => opt(m, MODE_NAME[m])).join('')}</select></div>
        <div><label for="jn">Note</label><input id="jn" name="note"></div></div><p id="jmsg"></p><button class="btn primary">Jama karo</button></form>
      <form class="card" id="gr"><h2>Chhudao (poora hisaab)</h2><p>Aaj kul banta hai: <b>₹${M(g.due)}</b></p><div class="row">
        <div><label for="ra">Mila ₹</label><input id="ra" name="amount" inputmode="decimal" value="${(g.due / 100).toFixed(2)}"></div>
        <div><label for="rm">Mode</label><select id="rm" name="mode">${MODES.map(m => opt(m, MODE_NAME[m])).join('')}</select></div>
        ${isOwner() ? '<div><label for="rw">Maafi ₹ (owner)</label><input id="rw" name="waive" inputmode="decimal" value="0"></div>' : ''}</div>
        <p id="rmsg"></p><button class="btn primary">Saamaan wapas do · chhuda</button>
        ${isOwner() ? ' <button type="button" class="btn danger" id="gn">Neelam</button>' : ''}</form></div>`
        : ''
    }
    <article class="doc inv">${docHeader(s, 'Girvi Statement', '', [
      ['Girvi No.', esc(g.old_no)],
      ['Date', dmy(g.date)],
      ['Haalat', G_STATUS[g.status] + (g.released_on ? ' · ' + esc(g.released_on) : '')],
      ['Aaj', esc(today())],
    ])}
      <div class="box cols bill-to"><div><span class="lbl">Girvi rakhne wala</span><div class="cust">${esc(g.name)}</div><div>${[g.mobile && 'Mobile: ' + esc(g.mobile), esc(g.address)].filter(Boolean).join(' · ')}</div></div>
        <div>Saamaan: <b>${esc(g.item)}</b><br>Metal: ${esc(g.metal)}<br>Weight: ${W(g.gross_mg)} g gross · ${W(g.net_mg)} g net</div></div>
      <div class="box" style="padding:10px">
      <table class="sumbox" style="max-width:420px;margin-left:auto"><tbody>
        <tr><td>Mool (principal)</td><td class="n">${M(g.principal)}</td></tr>
        <tr><td>Byaaj ${(g.rate_bp / 100).toFixed(2)}% mahina · ${g.months} mahine (${g.days} din)<div class="sub">${esc(method)}</div></td><td class="n">${M(g.interest)}</td></tr>
        <tr><td>Ab tak jama</td><td class="n">− ${M(g.paid)}</td></tr>
        <tr class="big"><td>${chalu ? 'Aaj chhudane par' : 'Baaki'}</td><td class="n">₹ ${M(chalu ? g.due : 0)}</td></tr></tbody></table></div>
      <div class="sec">Len-den</div>
      ${table(
        ['Date', 'Kya', 'Mode', 'Amount', 'Note', 'Kisne'],
        payments.map(
          p =>
            `<tr><td>${dmy(p.date)}</td><td>${esc(p.kind)}</td><td>${esc(MODE_NAME[p.mode] || '')}</td><td class="n">${M(p.amount)}</td><td>${esc(p.note)}</td><td>${esc(p.user)}</td></tr>`,
        ),
        { num: [3], empty: Number(g.paid) ? 'Import se pehle ka jama upar "Ab tak jama" mein hai.' : 'Abhi koi len-den nahi' },
      )}
      ${g.note ? `<p><b>Note:</b> ${esc(g.note)}</p>` : ''}
      <div class="box cols bottom two"><div>Girvi rakhne wale ka sign<div class="signspace"></div></div><div class="signbox">For: ${esc(s.shop.name)}<div class="signspace"></div><b>Authorized Signatory</b></div></div></article>`;
  const done = () => route();
  refreshBadge();
  const gj = document.getElementById('gj');
  if (gj)
    gj.onsubmit = async e => {
      e.preventDefault();
      try {
        await post(`/api/girvi/${id}/payment`, form(gj));
        done();
      } catch (x) {
        flash(document.getElementById('jmsg'), x.message);
      }
    };
  const gr = document.getElementById('gr');
  if (gr)
    gr.onsubmit = async e => {
      e.preventDefault();
      if (!confirm('Saamaan wapas dena hai aur girvi band karni hai?')) return;
      try {
        await post(`/api/girvi/${id}/release`, form(gr));
        done();
      } catch (x) {
        flash(document.getElementById('rmsg'), x.message);
      }
    };
  const gn = document.getElementById('gn');
  if (gn)
    gn.onclick = async () => {
      const note = prompt('Neelami ka note (kab, kisko, kitne mein):');
      if (!note) return;
      try {
        await post(`/api/girvi/${id}/neelam`, { note });
        done();
      } catch (x) {
        alert(x.message);
      }
    };
}

// ---------------- reports ----------------
// Date shortcuts for the filter. Financial year starts on 1 April.
function datePresets() {
  const t = today(),
    d = n => new Date(Date.parse(t) + n * 864e5).toISOString().slice(0, 10);
  const [y, m] = t.split('-').map(Number),
    monthStart = t.slice(0, 8) + '01';
  const prevMonthEnd = d(-Number(t.slice(8, 10))),
    fyY = m >= 4 ? y : y - 1;
  const weekStart = d(-((new Date(t).getUTCDay() + 6) % 7)); // Monday
  return [
    ['Aaj', t, t],
    ['Kal', d(-1), d(-1)],
    ['Ye hafta', weekStart, t],
    ['Ye mahina', monthStart, t],
    ['Pichhla mahina', prevMonthEnd.slice(0, 8) + '01', prevMonthEnd],
    ['Ye saal (FY)', `${fyY}-04-01`, t],
    ['Pichhla FY', `${fyY - 1}-04-01`, `${fyY}-03-31`],
  ];
}
const isMoney = c => /^-?₹?[\d,]+\.\d{2,3}( g)?$/.test(String(c)); // numbers go to the right

// Reports page. Everything chosen (report + filters) is kept in the address, e.g.
// #/reports/bills?from=2026-12-01&to=2026-12-31&q=ram&status=udhaar - so Back works and a link can be saved.
async function reports(name = 'daybook') {
  const { reports: LIST, staff } = await api('/api/reports');
  const meta = LIST.find(r => r.name === name) || LIST[0];
  const has = f => meta.filters.includes(f);
  const p = k => PARAMS.get(k) || '';
  const t = today(),
    from = p('from') || t.slice(0, 8) + '01',
    to = p('to') || t;
  const groups = [...new Set(LIST.map(r => r.group))];
  const link = (n, extra = {}) => '#/reports/' + n + '?' + new URLSearchParams(Object.fromEntries(Object.entries({ from, to, ...extra }).filter(([, v]) => v)));

  main.innerHTML =
    top('Reports', `<button class="btn" id="csv">Excel download</button><button class="btn dark" data-print>Print / PDF</button>`) +
    `
    <div class="card noprint rep-pick"><h2>Kaunsi report</h2>
      <select class="rep-select" aria-label="Kaunsi report">${groups
        .map(
          g =>
            `<optgroup label="${esc(g)}">${LIST.filter(r => r.group === g)
              .map(r => `<option value="${esc(link(r.name))}" ${r.name === meta.name ? 'selected' : ''}>${esc(r.title)}</option>`)
              .join('')}</optgroup>`,
        )
        .join('')}</select>
      ${groups
        .map(
          g =>
            `<div class="rep-grp"><span>${esc(g)}</span><div class="toolbar">${LIST.filter(r => r.group === g)
              .map(
                r =>
                  `<a class="pill ${r.name === meta.name ? 'on' : ''}" href="${link(r.name)}" title="${esc(r.about)}"${r.name === meta.name ? ' aria-current="page"' : ''}>${esc(r.title)}</a>`,
              )
              .join('')}</div></div>`,
        )
        .join('')}
    </div>
    <form id="rf" class="card noprint"><h2>${esc(meta.title)} <small class="muted" style="font:400 14px var(--font)">· ${esc(meta.about)}</small></h2>
      ${
        has('date')
          ? `<div class="toolbar" style="margin-bottom:10px">${datePresets()
              .map(([l, a, b]) => `<button type="button" class="pill ${a === from && b === to ? 'on' : ''}" data-from="${a}" data-to="${b}">${l}</button>`)
              .join('')}</div>`
          : ''
      }
      <div class="row">
        ${has('date') ? `<div><label for="rfrom">Se</label><input id="rfrom" type="date" name="from" value="${from}"></div><div><label for="rto">Tak</label><input id="rto" type="date" name="to" value="${to}"></div>` : ''}
        ${has('q') ? `<div><label for="rq">Naam / mobile / bill no.</label><input id="rq" name="q" type="search" value="${esc(p('q'))}"></div>` : ''}
        ${has('mode') ? `<div><label for="rmode">Mode</label><select id="rmode" name="mode">${opt('', 'Sab mode')}${MODES.map(m => opt(m, MODE_NAME[m], p('mode'))).join('')}</select></div>` : ''}
        ${has('metal') ? `<div><label for="rmetal">Metal</label><select id="rmetal" name="metal">${opt('', 'Gold + chandi')}${opt('gold', 'Gold', p('metal'))}${opt('silver', 'Chandi', p('metal'))}</select></div>` : ''}
        ${has('staff') ? `<div><label for="rstaff">Staff</label><select id="rstaff" name="staff">${opt('', 'Sab staff')}${staff.map(u => opt(u.id, u.name || 'User ' + u.id, p('staff'))).join('')}</select></div>` : ''}
        ${has('status') ? `<div><label for="rstatus">Kaunse</label><select id="rstatus" name="status">${meta.statuses.map(([v, l]) => opt(v, l, PARAMS.has('status') ? p('status') : meta.statuses[0][0])).join('')}</select></div>` : ''}
        <button class="btn primary" style="flex:0 0 auto">Dikhao</button><a class="btn" style="flex:0 0 auto" href="#/reports/${meta.name}">Saaf karo</a>
      </div></form>
    <div id="rout"><p class="muted">Report ban rahi hai…</p></div>`;

  main.querySelector('.rep-select').onchange = e => (location.hash = e.target.value);
  // Apply = put the filters in the address; route() then draws the page again with them.
  const rf = document.getElementById('rf');
  const go = () => {
    const f = Object.fromEntries(Object.entries(form(rf)).filter(([, v]) => v));
    location.hash = '#/reports/' + meta.name + '?' + new URLSearchParams(f);
  };
  rf.onsubmit = e => {
    e.preventDefault();
    go();
  };
  rf.onclick = e => {
    const b = e.target.closest('[data-from]');
    if (!b) return;
    rf.from.value = b.dataset.from;
    rf.to.value = b.dataset.to;
    go();
  };
  rf.onchange = e => {
    if (e.target.tagName === 'SELECT') go();
  }; // dropdowns apply at once

  const qs = new URLSearchParams(Object.fromEntries([...PARAMS].filter(([, v]) => v)));
  if (has('date')) {
    qs.set('from', from);
    qs.set('to', to);
  }
  document.getElementById('csv').onclick = () => download(`/api/reports/${meta.name}?${qs}&format=csv`).catch(x => alert(x.message));
  const r = await api(`/api/reports/${meta.name}?${qs}`);

  // Which filters are on, in words, printed under the title (so a printed report says what it shows).
  const on = [
    p('q') && `"${p('q')}"`,
    p('mode') && MODE_NAME[p('mode')],
    p('metal') && (p('metal') === 'gold' ? 'Gold' : 'Chandi'),
    p('staff') && 'Staff: ' + (staff.find(u => String(u.id) === p('staff'))?.name || ''),
    has('status') && meta.statuses.find(([v]) => v === (PARAMS.has('status') ? p('status') : meta.statuses[0][0]))?.[1],
  ].filter(Boolean);
  const cellHtml = (c, i, href) => `<td class="${isMoney(c) ? 'n' : ''}">${i === 0 && href ? `<a href="${href}">${esc(c)}</a>` : esc(c)}</td>`;
  const rows = r.sections.reduce((n, s) => n + s.rows.length, 0);
  // A year of bills is tens of thousands of lines: the screen shows the first CAP of each section (totals are of all of them).
  // "Is report mein dhoondo" searches every line, not only the ones shown. The full report is the Excel download.
  const CAP = 500;
  let cap = CAP,
    find = '';
  const draw = () => {
    const secs = r.sections.map(s => {
      const idx = s.rows.map((row, i) => i).filter(i => !find || s.rows[i].join(' ').toLowerCase().includes(find));
      const more =
        idx.length > cap
          ? `<p class="rep-more">${cap} / ${idx.length} line dikh rahi hain. <button type="button" class="btn small noprint" data-more>Aur ${Math.min(CAP, idx.length - cap)} dikhao</button>
        <span class="muted">Poori report: Excel download.</span></p>`
          : '';
      return `${s.title ? `<div class="sec">${esc(s.title)} <small class="muted">(${idx.length})</small></div>` : ''}${table(
        s.columns,
        idx
          .slice(0, cap)
          .map(ri => `<tr>${s.rows[ri].map((c, i) => cellHtml(c, i, s.links?.[ri])).join('')}</tr>`)
          .concat(s.total ? [`<tr class="total">${s.total.map(c => `<td class="${isMoney(c) ? 'n' : ''}">${esc(c)}</td>`).join('')}</tr>`] : []),
        { empty: 'Kuch nahi' },
      )}${more}`;
    });
    document.getElementById('rsecs').innerHTML = secs.join('');
  };
  document.getElementById('rout').innerHTML = `<div class="doc rep" style="max-width:none">
      <div class="rep-head"><div><h1>${esc(r.title)}</h1><p>${esc(S.shop.name)}${r.dated ? ` · ${dmy(r.from)} se ${dmy(r.to)}` : ` · ${dmy(t)} tak`}${on.length ? ' · ' + on.map(esc).join(' · ') : ''}</p></div>
        <div class="noprint"><label for="rfind" class="muted" style="font-size:12px">Is report mein dhoondo</label><input id="rfind" type="search" placeholder="koi bhi shabd / number"></div></div>
      ${r.summary.length ? `<div class="rep-sum">${r.summary.map(([l, v]) => `<div><span>${esc(l)}</span><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
      ${rows ? '' : '<p class="muted">Is filter mein kuch nahi mila. Tareekh ya filter badal kar dekho.</p>'}
      <div id="rsecs"></div>
    </div>`;
  draw();
  // Quick find inside the report (all lines; totals stay as they are).
  document.getElementById('rfind').oninput = e => {
    find = e.target.value.trim().toLowerCase();
    cap = CAP;
    draw();
  };
  document.getElementById('rsecs').onclick = e => {
    if (e.target.closest('[data-more]')) {
      cap += CAP;
      draw();
    }
  };
}

// ---------------- stock register ----------------
async function stockView() {
  const qs = new URLSearchParams(sessionStorage.getItem('sq') || 'status=in');
  const status = qs.get('status') || 'in';
  const { rows, summary, approval } = await api('/api/stock?' + qs);
  const ST = { in: 'Dukaan mein', approval: 'Approval par (customer ke ghar)', sold: 'Bik gaya', out: 'Bahar (galaya / karigar)' };
  const days = d => (d ? Math.round((new Date(today()) - new Date(String(d).slice(0, 10))) / 864e5) : 0);
  const listCard = `<div class="card"><form id="sqf" class="row"><div><label for="sqq">Dhoondo (HUID, saamaan, purity, naam)</label><input id="sqq" name="q" value="${esc(qs.get('q') || '')}"></div>
      <div><label for="sqs">Haalat</label><select id="sqs" name="status">${Object.entries(ST)
        .map(([k, v]) => opt(k, v, status))
        .join('')}</select></div>
      <button class="btn" style="flex:0 0 auto">Dhoondo</button></form>
      ${rows.length && status !== 'sold' ? `<div class="toolbar" style="margin:10px 0"><a class="btn small" href="#/labels/${rows.map(x => x.id).join(',')}">In sab ke label print (${rows.length})</a></div>` : ''}
      ${table(
        ['HUID', 'Saamaan', 'Purity', 'Gross g', 'Net g', status === 'sold' ? 'Bill' : status === 'approval' ? 'Kiske paas' : 'Kab aaya', ''],
        rows.map(
          x => `<tr><td>${esc(x.huid || '—')}</td><td>${esc(x.item)}${x.pcs > 1 ? ` · ${x.pcs} pcs` : ''}</td>
        <td>${x.metal === 'gold' ? 'Gold' : 'Chandi'} ${esc(x.purity)}</td><td class="n">${W(x.gross_mg)}</td><td class="n">${W(x.net_mg)}</td>
        <td>${
          x.invoice_id
            ? `<a href="#/bill/${x.invoice_id}">${esc(x.bill_no)}</a>`
            : x.status === 'approval'
              ? `${esc(x.approval_name)}<div class="sub">${esc(x.approval_mobile)} · ${days(x.approval_date)} din se</div>`
              : dmy(x.created_at)
        }</td>
        <td><div class="toolbar">${x.status === 'in' ? `<a class="btn small" href="#/labels/${x.id}">Label</a>${canWrite() ? `<button class="btn small" data-appr="${x.id}">Approval</button>` : ''}${isOwner() ? `<button class="btn small danger" data-out="${x.id}">Bahar</button>` : ''}` : ''}
          ${isOwner() && ['in', 'approval'].includes(x.status) ? `<button class="btn small" data-sedit="${x.id}">Badlo</button>` : ''}${isOwner() && x.status !== 'sold' ? `<button class="btn small danger" data-sdel="${x.id}">Delete</button>` : ''}
          ${x.status === 'approval' ? `${canWrite() ? `<button class="btn small primary" data-back="${x.id}">Wapas aaya</button>` : ''}${waBtn(x.approval_mobile, `Namaste ${x.approval_name} ji, ${S.shop.name} se approval par liya ${x.item} (${W(x.net_mg)} g) ${days(x.approval_date)} din se aapke paas hai. Pasand aaye to bill banwa lein, warna wapas kar dein. Dhanyavaad!`, 'Yaad dilao')}` : ''}</div></td></tr>`,
        ),
        { num: [3, 4], empty: 'Kuch nahi mila' },
      )}
      ${status === 'approval' ? '<p class="muted">Customer gehna le le to bill mein uska HUID daalo: bill banate hi ye "bik gaya" ho jayega.</p>' : ''}</div>`;
  const addCard = canWrite()
    ? `<form class="card" id="stf"><h2>Naya saamaan jodo</h2><div class="grid g2">
      <div><label for="sth">HUID (6 akshar, ho to)</label><input id="sth" name="huid" maxlength="6" autocomplete="off"></div>
      <div><label for="sti">Saamaan</label><input id="sti" name="item" required placeholder="Haar, jhumka…"></div>
      <div><label for="stm">Metal</label><select id="stm" name="metal">${opt('gold', 'Gold')}${opt('silver', 'Chandi')}</select></div>
      <div><label for="stp">Purity</label><select id="stp" name="purity">${GOLD_PURITIES.map(p => opt(p, p, '22K')).join('')}</select></div>
      <div><label for="stg">Gross wt (g)</label><input id="stg" name="gross" inputmode="decimal" required></div>
      <div><label for="stl">Stone/less wt (g)</label><input id="stl" name="less" inputmode="decimal"></div>
      <div><label for="stc">Pcs</label><input id="stc" name="pcs" inputmode="numeric" value="1"></div>
      <div><label for="stn">Note</label><input id="stn" name="note"></div></div>
      <p id="stmsg"></p><button class="btn primary" id="stsave">Stock mein jodo</button> <button type="button" class="btn" id="stx" hidden>Rehne do</button>
      <p class="muted">Bill banate waqt HUID daalte hi gehne ki details apne aap bhar jayengi aur bill save hote hi ye "bik gaya" ho jayega.</p></form>`
    : '';
  main.innerHTML =
    top('Stock register', '<button class="btn" data-dl="/api/reports/stock?format=csv">Excel</button>') +
    `
    <div class="grid g4" style="margin-bottom:16px">${
      summary
        .map(
          x =>
            `<div class="kpi"><span>${x.metal === 'gold' ? 'Gold' : 'Chandi'} ${esc(x.purity)} · ${x.pcs} pcs</span><b>${W(x.net_mg)} g</b><small>gross ${W(x.gross_mg)} g</small></div>`,
        )
        .join('') || '<div class="kpi"><span>Dukaan mein</span><b>0 g</b><small>Neeche se saamaan jodo</small></div>'
    }
      ${Number(approval.n) ? `<div class="kpi dark"><span>Approval par · ${approval.n} piece</span><b>${W(approval.net_mg)} g</b><small>customer ke ghar</small></div>` : ''}</div>
    <div class="grid g2 split" style="align-items:start">${listCard}${addCard}</div>
    <div id="apf"></div>`;
  document.getElementById('sqf').onsubmit = e => {
    e.preventDefault();
    sessionStorage.setItem('sq', new URLSearchParams(form(e.target)));
    route();
  };
  const stf = document.getElementById('stf');
  let editing = null; // id of the piece being corrected in the form, if any
  if (stf) {
    stf.metal.onchange = () => {
      stf.purity.innerHTML = (stf.metal.value === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).map(p => opt(p, p)).join('');
    };
    stf.onsubmit = async e => {
      e.preventDefault();
      try {
        editing ? await put('/api/stock/' + editing, form(stf)) : await post('/api/stock', form(stf));
        route();
      } catch (x) {
        flash(document.getElementById('stmsg'), x.message);
      }
    };
    document.getElementById('stx').onclick = () => route();
  }
  main.onclick = async e => {
    const { out, appr, back, sedit, sdel } = e.target.dataset;
    try {
      if (sedit) {
        // fill the add form with this piece and switch it to "save changes"
        const it = rows.find(x => String(x.id) === sedit);
        editing = it.id;
        stf.metal.value = it.metal;
        stf.metal.onchange();
        stf.purity.value = it.purity;
        const set = (fid, v) => {
          document.getElementById(fid).value = v;
        };
        set('sth', it.huid || '');
        set('sti', it.item);
        set('stg', W(it.gross_mg));
        set('stl', it.less_mg ? W(it.less_mg) : '');
        set('stc', it.pcs);
        set('stn', it.note || '');
        stf.querySelector('h2').textContent = `Saamaan badlo: ${it.item}${it.huid ? ' · ' + it.huid : ''}`;
        document.getElementById('stsave').textContent = 'Badlav save karo';
        document.getElementById('stx').hidden = false;
        stf.scrollIntoView({ block: 'center' });
        document.getElementById('sti').focus();
        return;
      }
      if (sdel) {
        const it = rows.find(x => String(x.id) === sdel);
        const word = sureDelete(`Stock ka saamaan "${it.item}"${it.huid ? ' (' + it.huid + ')' : ''}`);
        if (!word) return;
        await del('/api/stock/' + sdel, word);
        route();
        return;
      }
      if (out) {
        const note = prompt('Stock se kyun nikal rahe ho? (galaya, karigar ko diya…)');
        if (!note) return;
        await post(`/api/stock/${out}/out`, { note });
        route();
      } else if (back) {
        if (!confirm('Gehna wapas aa gaya? Stock mein wapas jayega.')) return;
        await post(`/api/stock/${back}/back`, {});
        route();
      } else if (appr) {
        const it = rows.find(x => String(x.id) === appr),
          box = document.getElementById('apf');
        box.innerHTML = `<form class="card" id="apform"><h2>Approval par do: ${esc(it.item)} ${it.huid ? '· ' + esc(it.huid) : ''}</h2><div class="row">
          <div><label for="apm">Customer mobile</label><input id="apm" name="mobile" inputmode="numeric" maxlength="10" required></div>
          <div><label for="apn">Naam</label><input id="apn" name="name" required></div>
          <button class="btn primary" style="flex:0 0 auto">Approval par do</button><button type="button" class="btn" style="flex:0 0 auto" id="apx">Rehne do</button></div><p id="apmsg"></p></form>`;
        box.scrollIntoView({ block: 'center' });
        document.getElementById('apm').focus();
        document.getElementById('apx').onclick = () => {
          box.innerHTML = '';
        };
        document.getElementById('apform').onsubmit = async ev => {
          ev.preventDefault();
          try {
            await post(`/api/stock/${appr}/approval`, form(ev.target));
            route();
          } catch (x) {
            flash(document.getElementById('apmsg'), x.message);
          }
        };
      }
    } catch (x) {
      alert(x.message);
    }
  };
}

// Tag labels (about 50 x 25 mm), printed on plain A4 sticker sheets or a label printer.
async function labelsView(ids) {
  const { rows, shop } = await api('/api/stock/labels?ids=' + ids);
  main.innerHTML =
    top('Stock label', '<button class="btn dark" data-print>Print</button><a class="btn" href="#/stock">← Stock</a>') +
    `
    <p class="muted noprint">QR mein HUID hai: scanner se scan karo to bill ke HUID dabbe mein seedha aa jayega. Bina HUID wale saamaan par QR nahi chhapta.</p>
    <div class="labels">${rows
      .map(
        x => `<div class="label">${x.qr ? `<img src="${x.qr}" alt="QR ${esc(x.huid)}">` : ''}<div>
      <b>${esc(x.item)}</b><span>${x.metal === 'gold' ? 'Gold' : 'Chandi'} ${esc(x.purity)}${x.pcs > 1 ? ` · ${x.pcs} pcs` : ''}</span>
      <span>G ${W(x.gross_mg)} · N ${W(x.net_mg)} g</span>${x.huid ? `<span>HUID ${esc(x.huid)}</span>` : `<span>#${x.id}</span>`}<small>${esc(shop)}</small></div></div>`,
      )
      .join('')}</div>`;
}

// ---------------- karigar khata ----------------
const KG = mg => `${mg < 0 ? '−' : ''}${W(Math.abs(mg))} g`;
const kgBal = k => [k.gold_mg && `Gold ${KG(k.gold_mg)}`, k.silver_mg && `Chandi ${KG(k.silver_mg)}`].filter(Boolean).join(' · ') || '—';
// All karigars with how much metal / money is pending with each.
async function karigarList() {
  const ks = await api('/api/karigar');
  main.innerHTML =
    top('Karigar khata') +
    `<div class="grid g2 split" style="align-items:start">
    <div class="card"><p class="muted" style="margin-top:0">Fine weight mein hisaab: karigar ke paas kitna sona/chandi baaki hai, aur unki kitni majdoori dena baaki hai.</p>
      ${table(
        ['Karigar', 'Mobile', 'Metal unke paas (fine)', 'Majdoori dena'],
        ks.map(
          k => `<tr><td><a href="#/karigar/${k.id}">${esc(k.name)}</a></td><td>${esc(k.mobile)}</td>
        <td>${kgBal(k)}</td><td class="n">${k.money ? M(k.money) : '—'}</td></tr>`,
        ),
        { num: [3], empty: 'Abhi koi karigar nahi. Saath mein jodo.' },
      )}</div>
    ${
      canWrite()
        ? `<form class="card" id="kf"><h2>Naya karigar</h2><div class="grid g2">
      <div><label for="kn">Naam</label><input id="kn" name="name" required></div>
      <div><label for="km">Mobile</label><input id="km" name="mobile" inputmode="numeric" maxlength="10"></div></div>
      <div style="margin-top:10px"><label for="knote">Note (kaam, pata)</label><input id="knote" name="note"></div>
      <p id="kmsg"></p><button class="btn primary">Karigar jodo</button></form>`
        : ''
    }</div>`;
  const kf = document.getElementById('kf');
  if (kf)
    kf.onsubmit = async e => {
      e.preventDefault();
      try {
        const r = await post('/api/karigar', form(kf));
        location.hash = '#/karigar/' + r.id;
      } catch (x) {
        flash(document.getElementById('kmsg'), x.message);
      }
    };
}

// One karigar: issue metal, receive jewellery, pay labour, printable statement.
async function karigarView(id) {
  const { karigar: k, txns, balance: b } = await api('/api/karigar/' + id);
  const KIND = { issue: 'Diya (metal)', receive: 'Wapas aaya', pay: 'Majdoori di' };
  const metalSel = `<div><label for="kt-metal">Metal</label><select id="kt-metal" name="metal">${opt('gold', 'Gold')}${opt('silver', 'Chandi')}</select></div>`;
  main.innerHTML =
    top(k.name, `<button class="btn dark" data-print>Statement print</button><a class="btn" href="#/karigar">← Sab karigar</a>`) +
    `
    <div class="grid g3" style="margin-bottom:16px">
      <div class="kpi dark"><span>Gold unke paas (fine)</span><b>${KG(b.gold_mg)}</b><small>${b.gold_mg < 0 ? 'unka dukaan par baaki' : 'dukaan ka unke paas'}</small></div>
      <div class="kpi"><span>Chandi unke paas (fine)</span><b>${KG(b.silver_mg)}</b></div>
      <div class="kpi"><span>Majdoori dena baaki</span><b>₹${M(b.money)}</b>${k.mobile ? `<small>${esc(k.mobile)}</small>` : ''}</div></div>
    ${
      canWrite()
        ? `<form class="card noprint" id="ktf"><h2>Nayi entry</h2>
      <div class="toolbar" role="radiogroup" aria-label="Entry type" style="margin-bottom:10px">${Object.entries(KIND)
        .map(([v, l], i) => `<label class="pill"><input type="radio" name="kind" value="${v}" ${i ? '' : 'checked'}> ${l}</label>`)
        .join('')}</div>
      <div class="grid g4" id="ktfields"></div><p id="ktmsg"></p><button class="btn primary">Entry save karo</button></form>`
        : ''
    }
    <article class="doc inv">${docHeader(S, 'Karigar Statement', '', [
      ['Karigar', esc(k.name) + (k.mobile ? ' · ' + esc(k.mobile) : '')],
      ['Date', esc(today().split('-').reverse().join('-'))],
    ])}
      <div class="box">${table(
        ['Date', 'Kya', 'Saamaan', 'Weight g', 'Purity', 'Fine g', 'Wastage chhoot', 'Majdoori ₹', 'Diya ₹', 'Note', ''],
        txns.map(
          t => `<tr class="${t.cancelled ? 'cut' : ''}">
        <td>${esc(t.date.split('-').reverse().join('-'))}</td><td>${KIND[t.kind]}${t.metal ? ` · ${t.metal === 'gold' ? 'gold' : 'chandi'}` : ''}</td><td>${esc(t.item)}</td>
        <td class="n">${t.gross_mg ? W(t.gross_mg) : ''}</td><td class="n">${t.purity_bp ? (t.purity_bp / 100).toFixed(2) + '%' : ''}</td><td class="n">${t.fine_mg ? (t.kind === 'receive' ? '− ' : '+ ') + W(t.fine_mg) : ''}</td>
        <td class="n">${t.wastage_mg ? '− ' + W(t.wastage_mg) : ''}</td><td class="n">${t.labour ? M(t.labour) : ''}</td><td class="n">${t.amount ? `${M(t.amount)} <span class="sub">${MODE_NAME[t.mode] || ''}</span>` : ''}</td>
        <td>${esc(t.note)}${t.cancelled ? ' <span class="tag bad">hataya</span>' : ''}</td>
        <td class="noprint">${!t.cancelled && isOwner() ? `<button class="btn small danger" data-cut="${t.id}">Hatao</button>` : ''}</td></tr>`,
        ),
        { num: [3, 5, 6, 7, 8], empty: 'Abhi koi entry nahi' },
      )}
        <p style="padding:6px 10px;margin:0"><b>Baaki:</b> ${kgBal(b)}${b.money ? ` · Majdoori dena ₹${M(b.money)}` : ''}</p></div>
      <div class="box cols bottom two"><div>Karigar signature<div class="signspace"></div></div><div class="signbox">For: ${esc(S.shop.name)}<div class="signspace"></div><b>Authorized Signatory</b></div></div></article>`;
  const f = document.getElementById('ktf');
  if (f) {
    const fields = () => {
      const kind = f.kind.value,
        box = document.getElementById('ktfields');
      box.innerHTML =
        kind === 'pay'
          ? `<div><label for="kt-amount">Kitna diya ₹</label><input id="kt-amount" name="amount" inputmode="decimal" required></div>
           <div><label for="kt-mode">Mode</label><select id="kt-mode" name="mode">${MODES.map(m => opt(m, MODE_NAME[m])).join('')}</select></div>
           <div class="span-all"><label for="kt-note">Note</label><input id="kt-note" name="note"></div>`
          : `${metalSel}<div><label for="kt-item">${kind === 'issue' ? 'Kya diya (pasa, purana gehna…)' : 'Kya aaya (gehna)'}</label><input id="kt-item" name="item"></div>
           <div><label for="kt-gross">${kind === 'issue' ? 'Weight' : 'Net weight (bina stone)'} g</label><input id="kt-gross" name="gross" inputmode="decimal" required></div>
           <div><label for="kt-purity">Purity %</label><input id="kt-purity" name="purity" inputmode="decimal" value="${kind === 'issue' ? '99.5' : '91.6'}" required></div>
           ${
             kind === 'receive'
               ? `<div><label for="kt-wastage">Wastage chhoot (fine g)</label><input id="kt-wastage" name="wastage" inputmode="decimal"></div>
           <div><label for="kt-labour">Majdoori ₹</label><input id="kt-labour" name="labour" inputmode="decimal"></div>`
               : ''
           }
           <div class="span-all"><label for="kt-note">Note</label><input id="kt-note" name="note"></div>`;
    };
    fields();
    f.onchange = e => {
      if (e.target.name === 'kind') fields();
    };
    f.onsubmit = async e => {
      e.preventDefault();
      try {
        await post(`/api/karigar/${id}/txn`, form(f));
        route();
      } catch (x) {
        flash(document.getElementById('ktmsg'), x.message);
      }
    };
  }
  main.onclick = async e => {
    const t = e.target.dataset.cut;
    if (!t) return;
    const reason = prompt('Ye entry kyun hata rahe ho?');
    if (!reason) return;
    try {
      await post(`/api/karigar/txn/${t}/cancel`, { reason });
      route();
    } catch (x) {
      alert(x.message);
    }
  };
}

// ---------------- import ----------------
async function importView() {
  main.innerHTML =
    top('Purana data import (udhaar / girvi)') +
    `<div class="card"><ol style="margin:0;padding-left:20px">
      <li>Template download karo: <a href="#" data-dl="/api/import/template/udhaar">Udhaar template</a> · <a href="#" data-dl="/api/import/template/girvi">Girvi template</a></li>
      <li>Excel mein bharo aur <b>CSV</b> (Save as → CSV UTF-8) mein save karo. Tareekh DD-MM-YYYY. Ek baar mein 2,000 line tak.</li>
      <li>Upload karke "Jaancho" dabao. Sab line sahi ho tabhi "Save" chalega. Aaj ka batch wapas bhi liya ja sakta hai.</li></ol></div>
    <form id="imf" class="card row"><div><label for="ik">Kya import karna hai</label><select id="ik" name="kind">${opt('udhaar', 'Purana udhaar')}${opt('girvi', 'Purani girvi')}</select></div>
      <div><label for="ifile">CSV file</label><input id="ifile" type="file" accept=".csv,text/csv" required></div><button class="btn" style="flex:0 0 auto">Jaancho</button></form>
    <div id="ires"></div><div class="card"><h2>Pichhle import</h2><div id="ib"></div></div>`;
  let csv = '';
  const batches = async () => {
    const rows = await api('/api/import/batches');
    document.getElementById('ib').innerHTML = table(
      ['#', 'Type', 'Lines', 'Kisne', 'Kab', ''],
      rows.map(
        b => `<tr><td>${b.id}</td><td>${esc(b.kind)}</td><td>${b.rows_count}</td><td>${esc(b.user)}</td><td>${esc(b.created_at)}</td>
      <td>${b.undone ? '<span class="tag">wapas liya</span>' : b.created_at.slice(0, 10) === today() ? `<button class="btn small danger" data-undo="${b.id}">Wapas lo</button>` : ''}</td></tr>`,
      ),
    );
  };
  const imf = document.getElementById('imf'),
    res = document.getElementById('ires');
  imf.onsubmit = async e => {
    e.preventDefault();
    csv = await document.getElementById('ifile').files[0].text();
    try {
      const r = await post('/api/import/' + imf.kind.value, { csv });
      const errUrl = r.errorCsv ? URL.createObjectURL(new Blob(['﻿' + r.errorCsv], { type: 'text/csv' })) : '';
      res.innerHTML = `<div class="card"><h2>Jaanch: ${r.total} line · <span class="msg-ok">${r.ok} sahi</span> · <span class="err">${r.bad} galat</span></h2>
        ${
          r.bad
            ? table(
                ['Line', 'Galti'],
                r.errors.map(x => `<tr><td>${x.line}</td><td>${esc(x.reason)}</td></tr>`),
              ) + `<p><a class="btn" href="${errUrl}" download="galat-lines.csv">Galat lines Excel mein lo</a></p>`
            : `<button class="btn primary" id="icommit">Haan, ${r.ok} line save karo</button>`
        }<p id="im"></p></div>`;
    } catch (x) {
      res.innerHTML = `<p class="err">${esc(x.message)}</p>`;
    }
  };
  main.onclick = async e => {
    if (e.target.id === 'icommit') {
      e.target.disabled = true;
      try {
        const r = await post('/api/import/' + imf.kind.value, { csv, commit: true });
        flash(document.getElementById('im'), `Batch #${r.batch} save ho gaya. Ab party-wise total purane register se milao.`, true);
        batches();
      } catch (x) {
        flash(document.getElementById('im'), x.message);
        e.target.disabled = false;
      }
    }
    if (e.target.dataset.undo && confirm('Poora batch wapas lena hai?')) {
      try {
        await post(`/api/import/batches/${e.target.dataset.undo}/undo`, {});
        batches();
      } catch (x) {
        alert(x.message);
      }
    }
  };
  await batches();
}

// ---------------- settings ----------------
// [label, type]: type 'text' (default), 'area' (multi-line), or a list of [value, label] for a dropdown.
const SETTING_FIELDS = {
  shop: [
    'Dukaan (bill ke upar)',
    {
      name: 'Naam',
      tagline: 'Tagline',
      address: ['Pata', 'area'],
      phone: 'Phone',
      email: 'Email',
      gstin: 'GSTIN',
      pan: 'PAN',
      llpin: 'LLPIN',
      state_name: 'State',
      state_code: 'State code (jaise 09 UP)',
      logo: 'Logo (/logo.png ya URL)',
    },
  ],
  bank: ['Bank (bill ke neeche)', { account_name: 'Account ka naam', bank: 'Bank', account_no: 'Account number', ifsc: 'IFSC', branch: 'Branch' }],
  upi: [
    'UPI (bill par QR)',
    {
      id: 'UPI ID',
      payee: 'Payee naam',
      qr: [
        'Bill par QR',
        [
          [true, 'Haan'],
          [false, 'Nahi'],
        ],
      ],
    },
  ],
  gst: ['GST', { rate_bp: ['GST rate %', 'pct'], hsn_gold: 'HSN gold gehna', hsn_silver: 'HSN chandi' }],
  oldgold: [
    'Purana gold',
    {
      default_cut_type: [
        'Default wastage/cut',
        [
          ['pct', '% mein'],
          ['g', 'gram mein'],
        ],
      ],
      default_cut: 'Default wastage/cut',
      default_test: 'Default test',
    },
  ],
  bill: [
    'Bill format',
    {
      number_style: [
        'Bill number ka tareeka',
        [
          ['year', '2026/061 (saal / number)'],
          ['prefix', 'SS/26-27/0001'],
        ],
      ],
      invoice_start: 'Agla bill number kam se kam (purane bill ke aage chalane ke liye, jaise 62)',
      invoice_prefix: 'Invoice series (dusre tareeke mein)',
      credit_prefix: 'Credit note (wapsi) series',
      quotation_prefix: 'Quotation series',
      purchase_prefix: 'Voucher series',
      quotation_valid_days: 'Quotation kitne din valid',
      declaration: ['Declaration (bill par)', 'area'],
      terms: ['Terms and conditions (har line ek point)', 'area'],
      assurance: ['Hamara bharosa / assurance (page 2; khaali chhodo to page 2 nahi chhapega)', 'area'],
      whatsapp: ['Bill ka WhatsApp message ({name} {number} {date} {total} {paid} {balance} {upi} {shop})', 'area'],
    },
  ],
  udhaar: [
    'Udhaar',
    {
      due_days: 'Udhaar kitne din mein wapas (default)',
      remind_every_days: 'Overdue party ko kitne din par dobara yaad dilayein',
      reminder: ['WhatsApp yaad dilana ({name} {amount} {days} {upi} {shop})', 'area'],
      promise_reminder: ['Vaada toota / aaj vaada ho to ye message ({name} {promise_date} {promise_amount} {amount} {upi} {shop})', 'area'],
    },
  ],
  girvi: [
    'Girvi byaaj',
    {
      method: [
        'Byaaj ka tareeka',
        [
          ['month', 'Har shuru hua mahina'],
          ['day', 'Din ke hisaab se'],
          ['compound', 'Saal baad byaaj mool mein judta hai'],
        ],
      ],
      min_months: 'Kam se kam mahine ka byaaj',
      overdue_months: 'Itne mahine baad "purani"',
      reminder: ['WhatsApp message ({name} {no} {item} {due} {interest} {shop})', 'area'],
    },
  ],
  rules: [
    'Niyam (CA se confirm karke)',
    {
      cash_limit: ['Cash limit ₹ (ek aadmi, ek din; is se kam lena)', 'money'],
      pan_limit: ['Is ₹ se bade bill par PAN zaroori', 'money'],
      staff_discount_limit: ['Staff ka max discount ₹ per bill', 'money'],
    },
  ],
};
// Owner: all shop settings in one form (built from SETTING_FIELDS above).
async function settings() {
  const s = await api('/api/settings');
  const field = (k, f, def) => {
    const [label, type] = Array.isArray(def) ? def : [def, 'text'],
      id = `s-${k}-${f}`,
      v = s[k][f];
    const shown = type === 'money' ? (Number(v) / 100).toFixed(2) : type === 'pct' ? String(Number(v) / 100) : v;
    const input =
      type === 'money' || type === 'pct'
        ? `<input id="${id}" name="${k}.${f}" inputmode="decimal" value="${esc(shown)}">`
        : type === 'area'
          ? `<textarea id="${id}" name="${k}.${f}" rows="${f === 'address' ? 2 : 5}">${esc(v)}</textarea>`
          : Array.isArray(type)
            ? `<select id="${id}" name="${k}.${f}">${type.map(([o, l]) => opt(o, l, v)).join('')}</select>`
            : `<input id="${id}" name="${k}.${f}" value="${esc(v)}">`;
    return `<div class="${type === 'area' && f !== 'address' ? 'span-all' : ''}"><label for="${id}">${esc(label)}</label>${input}</div>`;
  };
  main.innerHTML =
    top('Settings') +
    `<form id="sf">${Object.entries(SETTING_FIELDS)
      .map(
        ([k, [title, fields]]) => `<div class="card"><h2>${esc(title)}</h2><div class="grid g3">
    ${Object.entries(fields)
      .map(([f, def]) => field(k, f, def))
      .join('')}</div></div>`,
      )
      .join('')}
    <div class="savebar"><button class="btn primary">Settings save karo</button> <span id="smsg"></span></div></form>`;
  const sf = document.getElementById('sf');
  sf.onsubmit = async e => {
    e.preventDefault();
    const body = {};
    for (const [key, v] of new FormData(sf)) {
      const [k, f] = key.split('.');
      body[k] ??= {};
      const def = SETTING_FIELDS[k][1][f],
        type = Array.isArray(def) ? def[1] : 'text';
      if ((type === 'money' || type === 'pct') && !/^\d+(\.\d+)?$/.test(v.trim())) {
        flash(document.getElementById('smsg'), `"${Array.isArray(def) ? def[0] : def}": sahi number likho`);
        return;
      }
      body[k][f] =
        type === 'money' || type === 'pct'
          ? Math.round(Number(v) * 100)
          : typeof s[k][f] === 'number'
            ? Number(v)
            : typeof s[k][f] === 'boolean'
              ? v === 'true'
              : v;
    }
    try {
      S = await put('/api/settings', body);
      flash(document.getElementById('smsg'), 'Save ho gaya', true);
    } catch (x) {
      flash(document.getElementById('smsg'), x.message);
    }
  };
}

// ---------------- backup ----------------
// Owner page: list of backup files on the server, make one now, download to keep a copy elsewhere.
async function backupView() {
  const d = await api('/api/backup');
  const when = iso => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  main.innerHTML =
    top('Backup', '<button class="btn primary" id="bnow">Abhi backup banao</button>') +
    `
    <div class="card"><h2>Backup kaise kaam karta hai</h2><ol style="margin:0;padding-left:20px;line-height:1.7">
      <li>${d.auto ? 'Har din apne aap ek backup file server par banti hai (saara data: bill, udhaar, girvi, stock, karigar, settings). Aakhri 30 din ki rakhi jaati hain.' : '<b>Roz ka apne aap backup band hai</b> (BACKUP_DIR=off). Hosting ka backup chalu rakho, ya yahan se khud banao.'}</li>
      <li>${d.offsite ? 'Har backup apne aap <b>cloud bucket</b> (Cloudflare R2 / Backblaze) par bhi jaata hai.' : '<b>Cloud backup set nahi hai</b>: .env mein BACKUP_S3_* bharo to har backup apne aap Cloudflare R2 / Backblaze par bhi jayega.'}</li>
      <li><b>Hafte mein ek baar "Download" dabao</b> aur file Google Drive / pen drive mein rakho. Server ya hosting kharab ho jaye to yahi file kaam aayegi.</li>
      <li>Data wapas laana (restore) server par hota hai: <code>npm run restore -- backups/FILE_KA_NAAM</code>. Ye abhi ka saara data badal deta hai, pehle apne aap ek naya backup banata hai, aur "RESTORE" likhne par hi chalta hai.</li></ol></div>
    <div class="card"><h2>Server par backup files</h2>${table(
      ['File', 'Kab bani', 'Size', ''],
      d.files.map(
        (f, i) => `<tr><td>${esc(f.name)}${i === 0 ? ' <span class="tag ok">Sabse naya</span>' : ''}</td><td>${when(f.at)}</td>
      <td class="n">${(f.size / 1024).toFixed(1)} KB</td><td><button class="btn small" data-dl="/api/backup/${encodeURIComponent(f.name)}">Download</button></td></tr>`,
      ),
      { num: [2], empty: 'Abhi koi backup nahi bana' },
    )}
      <p id="bmsg"></p></div>`;
  document.getElementById('bnow').onclick = async e => {
    e.target.disabled = true;
    try {
      const b = await post('/api/backup');
      await route();
      flash(
        document.getElementById('bmsg'),
        `Backup ban gaya: ${b.name} (${b.rows} entries)${b.offsite === 'ok' ? ' · cloud par bhi chala gaya' : b.offsite ? ' · cloud par NAHI gaya: ' + b.offsite : ''}`,
        b.offsite === null || b.offsite === 'ok',
      );
    } catch (x) {
      flash(document.getElementById('bmsg'), x.message);
      e.target.disabled = false;
    }
  };
}

// ---------------- users & audit ----------------
async function users() {
  const rows = await api('/api/users');
  const roles = [
    ['staff', 'Staff (bill, payment)'],
    ['ca', 'CA (sirf dekhna)'],
    ['owner', 'Owner (sab kuch)'],
  ];
  main.innerHTML =
    top('Users') +
    `<div class="grid g2 split" style="align-items:start"><div class="card">${table(
      ['Naam / email', 'Role', 'Login', 'Haalat', ''],
      rows.map(
        u => `<tr>
      <td>${esc(u.name || '—')}<div class="sub">${esc(u.email)}</div></td>
      <td>${u.id === ME.id ? esc(u.role) : `<select data-role="${u.id}" aria-label="Role" style="min-width:96px">${roles.map(([v]) => opt(v, v, u.role)).join('')}</select>`}</td>
      <td>${u.joined ? '<span class="tag ok">Login kiya</span>' : '<span class="tag">Abhi nahi</span>'}</td>
      <td>${u.active ? '<span class="tag ok">Chalu</span>' : '<span class="tag bad">Band</span>'}</td>
      <td>${u.id !== ME.id ? `<button class="btn small" data-t="${u.id}" data-a="${u.active ? 0 : 1}">${u.active ? 'Band karo' : 'Chalu karo'}</button>` : ''}</td></tr>`,
      ),
    )}</div>
    <form class="card" id="uf"><h2>Naya user jodo</h2><div class="grid g2">
      <div><label for="ue">Email</label><input id="ue" name="email" type="email" required autocomplete="off"></div>
      <div><label for="un">Naam</label><input id="un" name="name"></div>
      <div><label for="ur">Role</label><select id="ur" name="role">${roles.map(([v, l]) => opt(v, l)).join('')}</select></div></div>
      <p class="muted">Wo isi email se home page par login karega: email par code, phir authenticator app (2FA) lagana zaroori.</p>
      <p id="um"></p><button class="btn primary">User jodo</button></form></div>`;
  document.getElementById('uf').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await post('/api/users', form(e.target));
      e.target.reset();
      flash(
        document.getElementById('um'),
        r.invited
          ? 'Jod diya. Invite email chala gaya.'
          : 'Jod diya. Ab Clerk dashboard → Users → Invite se isi email ko invite bhejo (ya server par CLERK_SECRET_KEY daalo to apne aap jayega).',
        true,
      );
      setTimeout(route, 2500);
    } catch (x) {
      flash(document.getElementById('um'), x.message);
    }
  };
  main.onchange = async e => {
    const id = e.target.dataset.role;
    if (!id) return;
    try {
      await put('/api/users/' + id, { role: e.target.value });
    } catch (x) {
      alert(x.message);
      route();
    }
  };
  main.onclick = async e => {
    const { t, a } = e.target.dataset;
    if (!t) return;
    try {
      await put('/api/users/' + t, { active: Number(a) });
      route();
    } catch (x) {
      alert(x.message);
    }
  };
}
// Owner: who did what, newest first.
async function auditView() {
  const rows = await api('/api/audit');
  main.innerHTML =
    top('Audit log') +
    `<div class="card"><p style="color:var(--muted)">Ye log koi badal ya mita nahi sakta.</p>${table(
      ['Kab', 'Kisne', 'Kya', 'Kis par', 'Detail'],
      rows.map(
        a =>
          `<tr><td>${esc(a.at)}</td><td>${esc(a.user)}</td><td>${esc(a.action)}</td><td>${esc(a.entity)} ${esc(a.entity_id)}</td><td class="wide-cell" style="max-width:420px;word-break:break-word;font-size:12px">${esc(a.detail)}</td></tr>`,
      ),
    )}</div>`;
}

// ---------------- AI munim ----------------
async function aiView() {
  main.innerHTML =
    top('AI munim') +
    `<div class="card"><p style="color:var(--muted);margin-top:0">Hinglish mein likho. AI sirf draft banata hai; hisaab app karta hai aur save aap Confirm se karte ho.<br>
    Jaise: "Ramesh ne 20 hazaar UPI se diye" · "Sunita ji ke liye 15 gram 22K haar ki quotation, making 600 per gram" · "aaj kitni sale hui" · "Ramesh ka kitna baaki hai"</p>
    <div class="chat" id="chat"></div>
    <form id="af" class="row" style="margin-top:12px"><div><label for="at" class="sr">Likho</label><input id="at" name="text" required autocomplete="off" placeholder="Yahan likho…"></div><button class="btn primary" style="flex:0 0 auto">Bhejo</button></form></div>`;
  const chat = document.getElementById('chat');
  const { enabled } = await api('/api/ai');
  if (!enabled)
    main.querySelector('.card').insertAdjacentHTML(
      'afterbegin',
      `<div class="banner" role="status"><div>AI munim abhi band hai: server par Claude ki API key nahi lagi.
    ${isOwner() ? 'Chalu karne ke liye: platform.claude.com par account → API keys → nayi key → server ki .env mein <code>ANTHROPIC_API_KEY=</code> ke aage daalo → app restart.' : 'Owner se chalu karwao.'}
    Tab tak baaki sab (bill, khata, girvi) normal chalta hai.</div></div>`,
    );
  const say = (html, who) => {
    const d = document.createElement('div');
    d.className = 'bubble ' + who;
    d.innerHTML = html;
    chat.append(d);
    return d;
  };
  document.getElementById('af').onsubmit = async e => {
    e.preventDefault();
    const text = e.target.text.value;
    e.target.reset();
    say(esc(text), 'me');
    const wait = say('…', 'ai');
    try {
      const r = await post('/api/ai', { text });
      if (r.intent === 'payment') {
        if (!r.parties.length) {
          wait.textContent = `"${r.party_name || ''}" naam ki party nahi mili. Pehle party jodo.`;
          return;
        }
        wait.innerHTML = `<form class="grid" style="gap:6px">Payment ka draft:<select name="party_id">${r.parties.map(p => opt(p.id, `${p.name} (${p.mobile})`)).join('')}</select>
          <input name="amount" value="${esc(r.draft.amount ?? '')}" inputmode="decimal" aria-label="Amount"><select name="mode" aria-label="Mode">${MODES.map(m => opt(m, MODE_NAME[m], r.draft.mode)).join('')}</select>
          <button class="btn primary small">Confirm karke save</button></form>`;
        wait.querySelector('form').onsubmit = async ev => {
          ev.preventDefault();
          const f = form(ev.target);
          try {
            const x = await post('/api/payments', { ...f, party_id: Number(f.party_id), direction: 'in' });
            wait.textContent = `Save ho gaya (${x.ref}). ₹${f.amount} ${MODE_NAME[f.mode]}.`;
          } catch (x) {
            alert(x.message);
          }
        };
      } else if (r.intent === 'quotation' || r.intent === 'invoice') {
        wait.innerHTML = `${r.intent === 'quotation' ? 'Quotation' : 'Bill'} ka draft: ${esc(r.draft.customer.name)} · ${esc(r.draft.line.purity)} ${esc(r.draft.line.gross)} g · making ${esc(r.draft.line.making)}/g<br><button class="btn primary small">Form kholo</button>`;
        wait.querySelector('button').onclick = () => {
          sessionStorage.setItem('prefill', JSON.stringify(r.draft));
          location.hash = '#/new/' + r.intent;
        };
      } else wait.textContent = r.reply;
    } catch (x) {
      wait.textContent = x.message;
    }
  };
}

// ---------------- search (top bar, every page) ----------------
// Type 2+ letters: a drop-down shows matches from bills, quotations, parties, vouchers, girvi, stock, karigar.
// Enter (or "Sab dekho") opens the full results page. "/" anywhere jumps to the box, Esc closes it.
const gsq = document.getElementById('gsq'),
  gsr = document.getElementById('gsr');
// Bold the typed text inside a result (text is made safe first).
const mark = (text, q) => {
  const t = esc(text);
  const k = esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return k ? t.replace(new RegExp(k, 'gi'), m => `<mark>${m}</mark>`) : t;
};
const STATUS_TAG = st => (st && !['active', 'in', 'chalu'].includes(st) ? ` <span class="tag">${esc(st)}</span>` : '');
// One result -> { href, title, sub, right }
const RESULT = {
  bill: b => ({
    href: `#/bill/${b.id}`,
    title: `${b.number} · ${b.customer_name || 'Cash'}`,
    sub: `${dmy(b.date)} · ${b.mobile || ''}`,
    right: `₹${M(b.total)}${Number(b.udhaar) && b.status === 'active' ? ' <span class="tag bad">udhaar</span>' : ''}${STATUS_TAG(b.status)}`,
  }),
  quotation: b => RESULT.bill(b),
  party: x => ({
    href: `#/party/${x.id}`,
    title: x.name,
    sub: `${x.mobile}${x.address ? ' · ' + x.address : ''}`,
    right: Number(x.balance) > 0 ? `<span class="tag bad">₹${M(x.balance)} lena</span>` : Number(x.balance) < 0 ? `₹${M(-x.balance)} dena` : '',
  }),
  purchase: x => ({
    href: `#/purchase/${x.id}`,
    title: `${x.number} · ${x.name}`,
    sub: `${dmy(x.date)} · ${x.mobile}`,
    right: `₹${M(x.total)}${STATUS_TAG(x.status)}`,
  }),
  girvi: g => ({
    href: `#/girvi/${g.id}`,
    title: `${g.old_no} · ${g.name}`,
    sub: `${g.item} · ${g.mobile || ''}`,
    right: `₹${M(g.principal)}${STATUS_TAG(g.status)}`,
  }),
  stock: x => ({
    href: x.invoice_id ? `#/bill/${x.invoice_id}` : '#/stock',
    sq: x.invoice_id ? '' : `status=${x.status}&q=${x.huid || x.item}`,
    title: `${x.huid || '—'} · ${x.item}`,
    sub: `${x.metal === 'gold' ? 'Gold' : 'Chandi'} ${x.purity} · ${W(x.net_mg)} g`,
    right: STATUS_TAG(x.status) || '<span class="tag ok">dukaan mein</span>',
  }),
  karigar: k => ({ href: `#/karigar/${k.id}`, title: k.name, sub: k.mobile, right: '' }),
};
const resultLink = (kind, row, q) => {
  const r = RESULT[kind](row);
  return `<a class="gs-item" href="${r.href}"${r.sq ? ` data-sq="${esc(r.sq)}"` : ''}><span><b>${mark(r.title, q)}</b><small>${mark(r.sub, q)}</small></span><span class="gs-right">${r.right}</span></a>`;
};
function closeSearch() {
  gsr.hidden = true;
  gsq.setAttribute('aria-expanded', 'false');
}
let searchTimer = 0,
  searchSeq = 0;
gsq.oninput = () => {
  clearTimeout(searchTimer);
  const q = gsq.value.trim();
  if (q.length < 2) return closeSearch();
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq; // ignore answers that come back after a newer search
    const d = await api('/api/search?q=' + encodeURIComponent(q)).catch(x => ({ groups: [], error: x.message }));
    if (seq !== searchSeq) return;
    gsr.innerHTML = d.groups.length
      ? d.groups.map(g => `<div class="gs-grp">${esc(g.title)}</div>${g.rows.map(r => resultLink(g.kind, r, q)).join('')}`).join('') +
        `<a class="gs-all" href="#/search/${encodeURIComponent(q)}">Sab results dekho (Enter) →</a>`
      : `<p class="gs-none">${esc(d.error || `"${q}" se kuch nahi mila`)}</p>`;
    gsr.hidden = false;
    gsq.setAttribute('aria-expanded', 'true');
  }, 250);
};
document.getElementById('gs').onsubmit = e => {
  e.preventDefault();
  const q = gsq.value.trim();
  if (q.length >= 2) location.hash = '#/search/' + encodeURIComponent(q);
};
// Arrow keys move through the results, Esc closes.
document.getElementById('gs').parentElement.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeSearch();
    gsq.focus();
    return;
  }
  if (!['ArrowDown', 'ArrowUp'].includes(e.key) || gsr.hidden) return;
  const items = [...gsr.querySelectorAll('a')],
    i = items.indexOf(document.activeElement);
  e.preventDefault();
  (items[e.key === 'ArrowDown' ? Math.min(i + 1, items.length - 1) : i - 1] || gsq).focus();
});
document.addEventListener('keydown', e => {
  if (e.key === '/' && !e.target.closest('input, textarea, select, [contenteditable]')) {
    e.preventDefault();
    gsq.focus();
    gsq.select();
  }
});
document.addEventListener('click', e => {
  const a = e.target.closest('[data-sq]');
  if (a) sessionStorage.setItem('sq', a.dataset.sq); // stock page opens with this search
  if (a || e.target.closest('.gs-item, .gs-all')) {
    gsq.value = '';
    closeSearch();
  } else if (!e.target.closest('.topbar')) closeSearch();
});

// Full results page: up to 50 of each kind.
async function searchPage(raw) {
  const q = decodeURIComponent(raw);
  gsq.value = q;
  const d = await api('/api/search?all=1&q=' + encodeURIComponent(q));
  const n = d.groups.reduce((s, g) => s + g.rows.length, 0);
  main.innerHTML =
    top(`"${q}" ke results`) +
    (n
      ? `<p class="muted">${n} mile. Kisi par click karke kholo.</p>
    <div class="grid g2" style="align-items:start">${d.groups
      .map(
        g => `<div class="card"><h2>${esc(g.title)} <small class="muted">(${g.rows.length}${g.rows.length === 50 ? '+' : ''})</small></h2>
      <div class="gs-list">${g.rows.map(r => resultLink(g.kind, r, q)).join('')}</div></div>`,
      )
      .join('')}</div>`
      : `<div class="card"><p>"${esc(q)}" se kuch nahi mila.</p><p class="muted">Bill number (jaise 2026/062), naam ka hissa, mobile ke kuch ank, HUID, girvi number ya bill ka ₹ amount (jaise 71173) likh kar dekho.</p></div>`);
}

// ---------------- boot ----------------
const Clerk = await loadClerk().catch(() => null);
if (!Clerk?.user) location.href = '/';
document.getElementById('logout').onclick = () => Clerk.signOut({ redirectUrl: '/' });
document.getElementById('account').onclick = () => Clerk.openUserProfile();
ME = (await api('/api/me')).user;
S = await api('/api/settings');
document.getElementById('who').textContent = `${ME.name} · ${ME.role}`;
document.querySelectorAll('[data-o]').forEach(el => {
  el.hidden = !isOwner();
});
document.querySelectorAll('[data-w]').forEach(el => {
  el.hidden = !canWrite();
});
addEventListener('hashchange', route);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
document.getElementById('menu').onclick = e => e.currentTarget.setAttribute('aria-expanded', document.querySelector('.side').classList.toggle('open'));
// Phone: tables turn into cards; each cell shows its column name from the header.
new MutationObserver(() =>
  main.querySelectorAll('table:not(.sumbox)').forEach(t => {
    if (t.closest('.inv, .doc')) return; // printed documents keep their table shape
    if (!t.classList.contains('lines')) t.classList.add('stack');
    const h = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
    t.querySelectorAll('tbody tr').forEach(tr =>
      [...tr.children].forEach((td, i) => {
        if (h[i] && !td.dataset.label) td.dataset.label = h[i];
      }),
    );
  }),
).observe(main, { childList: true, subtree: true });
route();

refreshBadge();
