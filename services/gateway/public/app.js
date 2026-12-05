import { fmtMoney, fmtWt, GOLD_PURITIES, SILVER_PURITIES } from '/calc.js';
import { loadClerk, token } from '/clerk.js';

const main = document.getElementById('main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const M = p => fmtMoney(Number(p || 0));
const W = mg => fmtWt(Number(mg || 0));
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const MODES = ['cash', 'upi', 'card', 'bank', 'cheque'];
const MODE_NAME = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank/NEFT', cheque: 'Cheque' };
let ME = null;

async function api(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await token() }, body: opts.body && JSON.stringify(opts.body) });
  if (r.status === 401) { location.href = '/'; throw new Error('Login karo'); }
  if (opts.raw && r.ok) return r;
  const d = await r.json().catch(() => ({}));
  if (r.status === 403 && ['mfa_required', 'not_invited', 'inactive'].includes(d.code)) { location.href = '/'; throw new Error(d.error); }
  if (!r.ok) throw new Error(d.error || 'Dikkat aayi');
  return d;
}
// CSV / template downloads go through fetch too, so the login token is a header, never a cookie.
async function download(url) {
  const r = await api(url, { raw: true });
  const name = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'report.csv';
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await r.blob()), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-dl]'); if (!a) return;
  e.preventDefault(); download(a.dataset.dl).catch(x => alert(x.message));
});
const post = (url, body) => api(url, { method: 'POST', body });
const put = (url, body) => api(url, { method: 'PUT', body });
const isOwner = () => ME.role === 'owner';
const canWrite = () => ME.role !== 'ca';
const top = (title, actions = '') => `<div class="top"><h1>${esc(title)}</h1><div class="toolbar">${actions}</div></div>`;
const table = (cols, rows, opts = {}) => `<div class="scroll"><table><thead><tr>${cols.map((c, i) => `<th class="${opts.num?.includes(i) ? 'n' : ''}">${esc(c)}</th>`).join('')}</tr></thead>
  <tbody>${rows.length ? rows.join('') : `<tr><td colspan="${cols.length}" style="color:var(--muted)">${esc(opts.empty || 'Abhi kuch nahi hai')}</td></tr>`}</tbody></table></div>`;
const opt = (v, label, sel) => `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${esc(label)}</option>`;
const form = el => Object.fromEntries(new FormData(el));
function flash(el, msg, ok) { el.textContent = msg; el.className = ok ? 'msg-ok' : 'err'; }

// ---------------- router ----------------
const routes = [
  [/^\/$/, dashboard], [/^\/rates$/, rates], [/^\/new\/(invoice|quotation)$/, billForm], [/^\/new\/purchase$/, purchaseForm],
  [/^\/bills\/(invoice|quotation)$/, billList], [/^\/bill\/(\d+)$/, billView], [/^\/purchases$/, purchaseList], [/^\/purchase\/(\d+)$/, purchaseView],
  [/^\/parties$/, parties], [/^\/party\/(\d+)$/, partyView], [/^\/udhaar$/, udhaar], [/^\/girvi$/, girvi], [/^\/girvi\/(\d+)$/, girviView], [/^\/reports$/, reports],
  [/^\/import$/, importView], [/^\/settings$/, settings], [/^\/users$/, users], [/^\/audit$/, auditView], [/^\/ai$/, aiView],
];
async function route() {
  const path = location.hash.slice(1) || '/';
  document.body.classList.remove('thermal');
  main.oninput = main.onchange = main.onclick = null;
  document.querySelectorAll('a.nav').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + path || (path.startsWith('/girvi/') && a.getAttribute('href') === '#/girvi')));
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) {
      main.innerHTML = '<p style="color:var(--muted)">Load ho raha hai…</p>';
      try { await fn(...m.slice(1)); } catch (e) { main.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
      main.focus({ preventScroll: true });
      return;
    }
  }
  main.innerHTML = '<p>Page nahi mila.</p>';
}

// ---------------- dashboard ----------------
async function dashboard() {
  const d = await api('/api/dashboard');
  const modeIn = m => d.modes.filter(x => x.mode === m && x.direction === 'in').reduce((s, x) => s + Number(x.amt), 0);
  const paidOut = d.modes.filter(x => x.direction === 'out').reduce((s, x) => s + Number(x.amt), 0);
  const rate = (metal, p) => d.rates.find(r => r.metal === metal && r.purity === p);
  const hr = new Date().getHours(), hello = hr < 12 ? 'Suprabhat' : hr < 17 ? 'Namaste' : 'Shubh sandhya';
  const stale = !rate('gold', '22K') || rate('gold', '22K').updated_at.slice(0, 10) !== d.date;
  const days = Array.from({ length: 7 }, (_, i) => new Date(new Date(d.date).getTime() - (6 - i) * 864e5).toISOString().slice(0, 10));
  const week = days.map(x => ({ date: x, ...(d.week.find(w => w.date === x) || { n: 0, total: 0 }) }));
  const max = Math.max(1, ...week.map(w => Number(w.total)));
  const wd = x => new Date(x + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' });
  const order = r => (r.metal === 'gold' ? 0 : 10) + [...GOLD_PURITIES, ...SILVER_PURITIES].indexOf(r.purity);
  main.innerHTML = `<div class="top"><div><p class="muted" style="margin:0">${hello}, ${esc(ME.name)} · ${new Date(d.date).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
      <h1>Aaj ka hisaab</h1></div><div class="toolbar">${canWrite() ? '<a class="btn primary" href="#/new/invoice">+ Naya bill</a><a class="btn" href="#/new/quotation">Quotation</a><a class="btn" href="#/new/purchase">Purana gold kharid</a>' : ''}</div></div>
    ${stale ? `<div class="banner">Aaj ka rate abhi update nahi hua. ${isOwner() ? '<a class="btn small primary" href="#/rates">Rate daalo</a>' : 'Owner se rate daalne ko kaho.'}</div>` : ''}
    <div class="grid g4" style="margin-bottom:16px">
      <div class="kpi dark"><span>Aaj ki sale · ${d.sale.n} bill</span><b>₹${M(d.sale.total)}</b>${Number(d.sale.udhaar) ? `<small>Udhaar mein gaya ₹${M(d.sale.udhaar)}</small>` : '<small>&nbsp;</small>'}</div>
      <div class="kpi"><span>Cash aaya</span><b>₹${M(modeIn('cash'))}</b><small>UPI/card/bank ₹${M(modeIn('upi') + modeIn('card') + modeIn('bank') + modeIn('cheque'))}</small></div>
      <div class="kpi"><span>Purana gold/chandi aaya</span><b>${W(d.old.gold_mg)} g</b><small>fine gold · chandi ${W(d.old.silver_mg)} g · ₹${M(d.old.total)}</small></div>
      <div class="kpi"><span>Kul udhaar baaki</span><b>₹${M(d.udhaarTotal)}</b><small>${d.overdue ? `<span class="tag bad">${d.overdue} overdue</span>` : 'Koi overdue nahi'}</small></div>
    </div>
    <div class="grid g3" style="margin-bottom:16px">
      <div class="card"><h2>Aaj ka rate (₹/gram)</h2>
        ${d.rates.length ? `<div class="rates">${[...d.rates].sort((x, y) => order(x) - order(y)).map(r => `<div><span class="tag ${r.metal}">${r.metal === 'gold' ? 'Gold' : 'Chandi'} ${esc(r.purity)}</span><b>₹${M(r.paise_per_g)}</b></div>`).join('')}</div>`
          : `<p>Rate board khaali hai. ${isOwner() ? '<a href="#/rates">Aaj ka rate daalo</a>' : 'Owner se rate daalne ko kaho.'}</p>`}</div>
      <div class="card"><h2>Pichhle 7 din ki sale</h2><div class="bars">${week.map(w => `<div class="bar-row"><span>${wd(w.date)}</span>
        <div class="bar"><i style="width:${Math.round(Number(w.total) / max * 100)}%"></i></div><b>₹${M(w.total)}</b></div>`).join('')}</div></div>
      <div class="card"><h2>Girvi</h2>
        <div class="mini"><div><span>Chalu</span><b>${d.girvi.n}</b></div><div><span>Mool</span><b>₹${M(d.girvi.principal)}</b></div>
          <div><span>Byaaj baaki</span><b>₹${M(d.girvi.interest)}</b></div><div><span>Purani (overdue)</span><b class="${d.girvi.old ? 'bad' : ''}">${d.girvi.old}</b></div></div>
        <p style="margin:10px 0 0"><a href="#/girvi">Girvi kholo →</a> · Khuli quotation: ${d.openQuotes} · Aaj dukaan se gaya ₹${M(paidOut)}</p></div>
    </div>
    <div class="grid g2">
      <div class="card"><h2>Sabse zaroori udhaar</h2>
        ${table(['Party', 'Mobile', 'Baaki', 'Din'], d.topUdhaar.map(u => `<tr><td><a href="#/party/${u.id}">${esc(u.name)}</a>${u.overdue ? ' <span class="tag bad">Overdue</span>' : ''}</td><td>${esc(u.mobile)}</td><td class="n">₹${M(u.balance)}</td><td class="n">${u.oldestDays ?? ''}</td></tr>`), { num: [2, 3], empty: 'Kisi ka udhaar baaki nahi' })}
        <p style="margin:10px 0 0"><a href="#/udhaar">Poori udhaar list →</a></p></div>
      <div class="card"><h2>Haal ke bill</h2>
        ${table(['Number', 'Customer', 'Total', ''], d.recent.map(b => `<tr><td><a href="#/bill/${b.id}">${esc(b.number)}</a></td><td>${esc(b.customer_name || 'Cash')}</td><td class="n">₹${M(b.total)}</td><td>${b.kind === 'quotation' ? '<span class="tag">quotation</span>' : ''}${b.status !== 'active' ? ` <span class="tag">${esc(b.status)}</span>` : ''}</td></tr>`), { num: [2] })}</div>
    </div>`;
}

// ---------------- rates ----------------
async function rates() {
  const d = await api('/api/rates');
  const cur = (m, p) => d.rates.find(r => r.metal === m && r.purity === p);
  const ro = isOwner() ? '' : 'disabled';
  const row = (m, p, mult = 1) => { const r = cur(m, p); return `<div><label for="r-${m}-${p}">${m === 'gold' ? p : p.replace(/(\d)(\d\d)$/, '$1$2') + ' touch'}</label>
    <input id="r-${m}-${p}" name="${m}.${p}" inputmode="decimal" ${ro} value="${r ? (Number(r.paise_per_g) * mult / 100).toFixed(2) : ''}"></div>`; };
  main.innerHTML = top('Rate board') + `<form id="rf" class="card">
    <h2><span class="tag gold">Gold</span> ₹ per gram</h2><div class="grid g4">${GOLD_PURITIES.map(p => row('gold', p)).join('')}</div>
    <h2 style="margin-top:18px"><span class="tag silver">Chandi</span> <select name="silver_unit" id="su" ${ro} style="width:auto;display:inline-block"><option value="g">₹ per gram</option><option value="kg">₹ per kg</option></select></h2>
    <div class="grid g4" id="silverRow">${SILVER_PURITIES.map(p => row('silver', p)).join('')}</div>
    <p style="color:var(--muted)">Purane gold ki value 24K rate se, purani chandi ki 999 rate se nikalti hai.</p>
    ${isOwner() ? '<button class="btn primary">Rate save karo</button>' : '<p>Rate sirf owner badal sakta hai.</p>'} <span id="rmsg"></span></form>`;
  const f = document.getElementById('rf');
  document.getElementById('su').onchange = e => {
    for (const p of SILVER_PURITIES) { const r = cur('silver', p), i = document.getElementById(`r-silver-${p}`); if (r) i.value = (Number(r.paise_per_g) * (e.target.value === 'kg' ? 1000 : 1) / 100).toFixed(2); }
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const body = { gold: {}, silver: {}, silver_unit: f.silver_unit.value };
    for (const [k, v] of new FormData(f)) if (k.includes('.')) { const [m, p] = k.split('.'); body[m][p] = v; }
    try { await put('/api/rates', body); flash(document.getElementById('rmsg'), 'Rate save ho gaya', true); }
    catch (x) { flash(document.getElementById('rmsg'), x.message); }
  };
}

// ---------------- bill / quotation form ----------------
const newLine = metal => ({ metal, desc: '', purity: metal === 'gold' ? '22K' : '925', huid: '', gross: '', less: '', makingType: 'per_g', making: '', stone: '', hallmark: '', discount: '', rate: '', pcs: 1 });
const newOld = metal => ({ metal, desc: '', gross: '', less: '', purity: metal === 'gold' ? '91.6' : '92.5', cutType: 'pct', cut: '2', rate: '' });

async function billForm(kind) {
  if (!canWrite()) throw new Error('CA bill nahi bana sakta');
  const st = { kind, customer: { name: '', mobile: '', address: '', gstin: '', pan: '', state_code: '' }, lines: [newLine('gold')], oldLines: [], payments: [{ mode: 'cash', amount: '' }], due_date: '' };
  const pre = sessionStorage.getItem('prefill');
  if (pre) { sessionStorage.removeItem('prefill'); const p = JSON.parse(pre); Object.assign(st.customer, p.customer || {}); if (p.line) st.lines = [{ ...newLine(p.line.metal), ...p.line }]; }
  const rt = await api('/api/rates');
  const board = (m, p) => rt.rates.find(r => r.metal === m && r.purity === p);
  let preview = null, timer;

  const lineRows = metal => st.lines.map((l, i) => l.metal !== metal ? '' : `<tr>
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
    <td><input data-p="lines.${i}.rate" value="${esc(l.rate)}" inputmode="decimal" aria-label="Rate" ${isOwner() ? '' : 'disabled'} placeholder="${board(metal, l.purity) ? M(board(metal, l.purity).paise_per_g) : 'rate nahi'}"></td>
    <td class="n" id="amt-${i}">—</td>
    <td><button type="button" class="btn small danger" data-act="rm-line" data-i="${i}" aria-label="Line hatao">×</button></td></tr>`).join('');
  const lineHead = '<tr><th>Gehna</th><th>Purity</th><th class="wide">HUID</th><th>Gross g</th><th>Stone/less g</th><th>Making</th><th></th><th>Pcs</th><th>Stone ₹</th><th>Hallmark ₹</th><th>Discount ₹</th><th>Rate ₹/g</th><th class="n">Amount</th><th></th></tr>';
  const oldRows = () => st.oldLines.map((o, i) => `<tr>
    <td><select data-p="oldLines.${i}.metal" aria-label="Metal">${opt('gold', 'Gold', o.metal)}${opt('silver', 'Chandi', o.metal)}</select></td>
    <td><input data-p="oldLines.${i}.desc" value="${esc(o.desc)}" aria-label="Description"></td>
    <td><input data-p="oldLines.${i}.gross" value="${esc(o.gross)}" inputmode="decimal" aria-label="Gross"></td>
    <td><input data-p="oldLines.${i}.less" value="${esc(o.less)}" inputmode="decimal" aria-label="Less"></td>
    <td><input data-p="oldLines.${i}.purity" value="${esc(o.purity)}" inputmode="decimal" aria-label="Purity %"></td>
    <td><select data-p="oldLines.${i}.cutType" aria-label="Cut type">${opt('pct', '% wastage', o.cutType)}${opt('g', 'gram wastage', o.cutType)}</select></td>
    <td><input data-p="oldLines.${i}.cut" value="${esc(o.cut)}" inputmode="decimal" aria-label="Cut"></td>
    <td><input data-p="oldLines.${i}.rate" value="${esc(o.rate)}" inputmode="decimal" aria-label="Rate" ${isOwner() ? '' : 'disabled'} placeholder="board"></td>
    <td class="n" id="ofine-${i}">—</td><td class="n" id="oval-${i}">—</td>
    <td><button type="button" class="btn small danger" data-act="rm-old" data-i="${i}" aria-label="Line hatao">×</button></td></tr>`).join('');
  const payRows = () => st.payments.map((p, i) => `<div class="row" style="margin-bottom:6px">
    <select data-p="payments.${i}.mode" aria-label="Mode">${MODES.map(m => opt(m, MODE_NAME[m], p.mode)).join('')}</select>
    <input data-p="payments.${i}.amount" value="${esc(p.amount)}" inputmode="decimal" placeholder="₹" aria-label="Amount">
    <button type="button" class="btn small danger" style="flex:0 0 auto" data-act="rm-pay" data-i="${i}" aria-label="Hatao">×</button></div>`).join('');

  function render() {
    const c = st.customer;
    main.innerHTML = top(kind === 'invoice' ? 'Naya bill (tax invoice)' : 'Nayi quotation') + `
    <div id="bf" class="grid" style="grid-template-columns:minmax(0,1fr) 300px;align-items:start">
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
          ${st.oldLines.length ? `<div class="scroll"><table class="lines"><thead><tr><th>Metal</th><th>Gehna</th><th>Gross g</th><th>Less g</th><th>Purity %</th><th>Wastage/cut</th><th></th><th>Rate (24K/999)</th><th class="n">Fine g</th><th class="n">Value</th><th></th></tr></thead><tbody>${oldRows()}</tbody></table></div>` : ''}
          <button type="button" class="btn small" data-act="add-old">+ Purana gold/chandi</button></div>
        ${kind === 'invoice' ? `<div class="card"><h2>Payment</h2>${payRows()}
          <button type="button" class="btn small" data-act="add-pay">+ Mode</button>
          <div class="row" style="margin-top:10px"><div><label for="due">Udhaar ki due date (khaali = settings wale din)</label><input id="due" type="date" data-p="due_date" value="${esc(st.due_date)}"></div></div></div>` : ''}
      </div>
      <div class="card" style="position:sticky;top:16px"><h2>Hisaab</h2><div id="sum"><p style="color:var(--muted)">Weight bharo…</p></div>
        <p class="err" id="ferr" role="alert"></p>
        <button class="btn primary" id="save" style="width:100%">${kind === 'invoice' ? 'Save aur print' : 'Quotation save karo'}</button></div>
    </div>`;
    schedule();
  }

  const setPath = (path, v) => { const k = path.split('.'); let o = st; while (k.length > 1) o = o[k.shift()]; o[k[0]] = v; };
  const body = () => ({ kind, customer: st.customer, lines: st.lines.filter(l => l.gross), oldLines: st.oldLines.filter(o => o.gross), payments: st.payments, due_date: st.due_date || undefined });
  const schedule = () => { clearTimeout(timer); timer = setTimeout(runPreview, 250); };
  async function runPreview() {
    const sum = document.getElementById('sum'), ferr = document.getElementById('ferr');
    if (!sum) return;
    const b = body();
    if (!b.lines.length) { preview = null; sum.innerHTML = '<p style="color:var(--muted)">Weight bharo…</p>'; return; }
    try {
      preview = await post('/api/bills/preview', b); ferr.textContent = '';
      let li = 0; st.lines.forEach((l, i) => { const cell = document.getElementById('amt-' + i); if (cell) cell.textContent = l.gross ? M(preview.lines[li++].amount) : '—'; });
      let oi = 0; st.oldLines.forEach((o, i) => { if (!o.gross) return; const x = preview.oldLines[oi++]; document.getElementById('ofine-' + i).textContent = W(x.fine_mg); document.getElementById('oval-' + i).textContent = M(x.value); });
      const p = preview, r = (k, v, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="n">${v}</td></tr>`;
      sum.innerHTML = `<table class="sumbox">${r('Gold', M(p.goldSubtotal))}${r('Chandi', M(p.silverSubtotal))}${r('Taxable', M(p.taxable))}
        ${p.igst ? r('IGST 3%', M(p.igst)) : r('CGST 1.5%', M(p.cgst)) + r('SGST 1.5%', M(p.sgst))}${r('Round off', (p.roundOff >= 0 ? '+' : '') + M(p.roundOff))}
        ${r('Total', '₹' + M(p.total), 'big')}${p.oldValue ? r('Purana gold (−)', M(p.oldValue)) + r('Dena hai', '₹' + M(p.payable), 'big') : ''}
        ${kind === 'invoice' ? r('Mila', M(p.paid)) + r('Udhaar', `<b style="color:${p.udhaar ? 'var(--accent)' : 'inherit'}">₹${M(p.udhaar)}</b>`) : ''}</table>`;
    } catch (x) { preview = null; ferr.textContent = x.message; }
  }

  main.oninput = e => {
    const p = e.target.dataset.p; if (!p) return;
    setPath(p, e.target.value);
    if (p.endsWith('.purity') && p.startsWith('lines.')) { render(); return; } // refresh rate placeholder
    schedule();
  };
  main.onchange = async e => {
    if (e.target.id !== 'c-mobile' || !/^\d{10}$/.test(e.target.value)) return;
    const ps = await api('/api/parties?q=' + e.target.value).catch(() => []);
    const p = ps.find(x => x.mobile === e.target.value);
    if (p) { Object.assign(st.customer, { name: p.name, address: p.address, gstin: p.gstin, pan: p.pan, state_code: p.state_code }); render();
      if (Number(p.balance) > 0) document.getElementById('ferr').textContent = `Dhyan do: ${p.name} ka pehle se ₹${M(p.balance)} baaki hai.`; }
  };
  main.onclick = async e => {
    const a = e.target.dataset.act, i = Number(e.target.dataset.i);
    if (a === 'add-gold') st.lines.push(newLine('gold')); else if (a === 'add-silver') st.lines.push(newLine('silver'));
    else if (a === 'add-old') st.oldLines.push(newOld('gold')); else if (a === 'add-pay') st.payments.push({ mode: 'upi', amount: '' });
    else if (a === 'rm-line') st.lines.splice(i, 1); else if (a === 'rm-old') st.oldLines.splice(i, 1); else if (a === 'rm-pay') st.payments.splice(i, 1);
    else if (e.target.id === 'save') {
      e.target.disabled = true;
      try { const r = await post('/api/bills', body()); location.hash = '#/bill/' + r.id; }
      catch (x) { document.getElementById('ferr').textContent = x.message; e.target.disabled = false; }
      return;
    } else return;
    render();
  };
  render();
}

// ---------------- bill list & view ----------------
async function billList(kind) {
  const draw = async (qs = '') => {
    const rows = await api(`/api/bills?kind=${kind}${qs}`);
    document.getElementById('list').innerHTML = table(['Number', 'Date', 'Customer', 'Mobile', 'Total', 'Udhaar', 'Staff', 'Status'], rows.map(b =>
      `<tr><td><a href="#/bill/${b.id}">${esc(b.number)}</a></td><td>${esc(b.date)}</td><td>${esc(b.customer_name)}</td><td>${esc(b.mobile)}</td>
      <td class="n">${M(b.total)}</td><td class="n">${Number(b.udhaar) ? M(b.udhaar) : ''}</td><td>${esc(b.staff)}</td><td>${b.status === 'active' ? '' : `<span class="tag">${esc(b.status)}</span>`}</td></tr>`), { num: [4, 5] });
  };
  main.innerHTML = top(kind === 'invoice' ? 'Bills' : 'Quotations', canWrite() ? `<a class="btn primary" href="#/new/${kind}">+ Naya</a>` : '') +
    `<form id="sf" class="card row"><div><label for="q">Dhoondo (number, naam, mobile)</label><input id="q" name="q"></div>
     <div><label for="f">Se</label><input id="f" type="date" name="from"></div><div><label for="t">Tak</label><input id="t" type="date" name="to"></div>
     <button class="btn" style="flex:0 0 auto">Dhoondo</button></form><div class="card" id="list"></div>`;
  document.getElementById('sf').onsubmit = e => { e.preventDefault(); const f = form(e.target); draw('&' + new URLSearchParams(Object.entries(f).filter(([, v]) => v))); };
  await draw();
}

// Letterhead shared by invoice, voucher, girvi receipt. Logo + legal details, title box on the right.
function docHeader(s, title, sub = '') {
  const sh = s.shop;
  const ids = [sh.gstin && `GSTIN: <b>${esc(sh.gstin)}</b>`, sh.pan && `PAN: ${esc(sh.pan)}`, sh.llpin && `LLPIN: ${esc(sh.llpin)}`,
    `State: ${esc(sh.state_name)} (${esc(sh.state_code)})`].filter(Boolean).join(' · ');
  return `<header class="inv-head">
    <img class="inv-logo" src="${esc(sh.logo || '/logo.png')}" alt="${esc(sh.name)}">
    <div class="inv-shop"><h1>${esc(sh.name)}</h1>${sh.tagline ? `<div class="tagline">${esc(sh.tagline)}</div>` : ''}
      <div>${esc(sh.address)}</div><div>${[sh.phone && 'Ph: ' + esc(sh.phone), sh.email && esc(sh.email)].filter(Boolean).join(' · ')}</div><div>${ids}</div></div>
    <div class="inv-title"><h2>${esc(title)}</h2>${sub}</div></header>`;
}
const lines2list = t => String(t || '').split('\n').map(x => x.trim()).filter(Boolean);
const COPIES = ['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR SUPPLIER', 'OFFICE COPY'];

async function billView(id) {
  const { bill: b, payments, open, qr, words, settings: s } = await api('/api/bills/' + id);
  const c = b.data.calc, isInv = b.kind === 'invoice', L = c.lines;
  const copy = sessionStorage.getItem('copy') || COPIES[0];
  const sum = k => L.reduce((x, l) => x + Number(l[k] || 0), 0);
  const value = l => l.metal + (l.wastage || 0); // old bills (before wastage was removed) still show correctly
  const grossValue = L.reduce((x, l) => x + value(l) + l.making + l.stone + l.hallmark, 0);
  const gstPct = (Number(s.gst.rate_bp) || 300) / 100;
  const rates = [...new Map(L.map(l => [l.metal_type + l.purity, `${l.metal_type === 'gold' ? 'Gold' : 'Silver'} ${esc(l.purity)}: ₹${M(l.rate)}/g`])).values()].join('<br>');
  const validTill = !isInv && b.valid_days ? new Date(new Date(b.date).getTime() + b.valid_days * 864e5).toISOString().slice(0, 10) : '';
  const kv = rows => `<div class="kv">${rows.filter(Boolean).map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('')}</div>`;
  const items = L.map((l, i) => `<tr><td>${i + 1}</td>
    <td class="item"><b>${esc(l.desc || (l.metal_type === 'gold' ? 'Gold jewellery' : 'Silver article'))}</b>${l.pcs > 1 ? ` × ${l.pcs} pcs` : ''}${l.huid ? `<div class="sub">HUID ${esc(l.huid)}</div>` : ''}</td>
    <td class="wide">${esc(l.hsn)}</td><td>${esc(l.purity)}</td><td class="n">${W(l.gross_mg)}</td><td class="n wide">${l.less_mg ? W(l.less_mg) : '—'}</td>
    <td class="n">${W(l.net_mg)}</td><td class="n">${M(l.rate)}</td><td class="n">${M(value(l))}</td>
    <td class="n">${M(l.making)}${l.making_type === 'pct' ? `<div class="sub">${esc(l.making_in)}%</div>` : l.making_type === 'per_g' && l.making_in ? `<div class="sub">₹${esc(l.making_in)}/g</div>` : ''}</td>
    <td class="n wide">${l.stone + l.hallmark ? M(l.stone + l.hallmark) : '—'}</td><td class="n wide">${l.discount ? M(l.discount) : '—'}</td><td class="n"><b>${M(l.amount)}</b></td></tr>`).join('');
  const itemTotal = `<tr class="total"><td></td><td>Total · ${sum('pcs')} pcs</td><td class="wide"></td><td></td><td class="n">${W(sum('gross_mg'))}</td><td class="n wide">${W(sum('less_mg'))}</td>
    <td class="n">${W(sum('net_mg'))}</td><td></td><td class="n">${M(sum('metal') + sum('wastage'))}</td><td class="n">${M(sum('making'))}</td><td class="n wide">${M(sum('stone') + sum('hallmark'))}</td><td class="n wide">${M(sum('discount'))}</td><td class="n">${M(c.taxable)}</td></tr>`;
  const oldT = c.oldLines.length ? `<div class="sec">Purana gold / chandi (exchange)</div><table class="items"><thead><tr><th>#</th><th>Item</th><th>Metal</th><th class="n">Gross wt</th><th class="n wide">Less wt</th><th class="n">Net wt</th><th class="n">Purity %</th><th class="n">Wastage/cut</th><th class="n">Fine wt</th><th class="n wide">Rate ₹/g (24K/999)</th><th class="n">Value ₹</th></tr></thead><tbody>
    ${c.oldLines.map((o, i) => `<tr><td>${i + 1}</td><td>${esc(o.desc || 'Purana gehna')}</td><td>${o.metal_type === 'gold' ? 'Gold' : 'Silver'}</td><td class="n">${W(o.gross_mg)}</td><td class="n wide">${W(o.less_mg)}</td><td class="n">${W(o.net_mg)}</td>
      <td class="n">${(o.purity_bp / 100).toFixed(2)}</td><td class="n">${o.cut_type === 'g' ? W(o.cut) + ' g' : o.cut / 100 + '%'}</td><td class="n">${W(o.fine_mg)}</td><td class="n wide">${M(o.rate)}</td><td class="n">${M(o.value)}</td></tr>`).join('')}
    <tr class="total"><td></td><td colspan="2">Total (round)</td><td class="n">${W(c.oldLines.reduce((x, o) => x + o.gross_mg, 0))}</td><td class="wide"></td><td class="n">${W(c.oldLines.reduce((x, o) => x + o.net_mg, 0))}</td><td></td><td></td><td class="n">${W(c.oldLines.reduce((x, o) => x + o.fine_mg, 0))}</td><td class="wide"></td><td class="n">${M(b.old_value)}</td></tr></tbody></table>` : '';
  const r = (k, v, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="n">${v}</td></tr>`;
  const paidRows = isInv ? payments.map(p => r(`Received: ${MODE_NAME[p.mode]}${p.date !== b.date ? ' (' + p.date + ')' : ''}`, M(p.amount))).join('') : '';
  const stamp = b.status === 'cancelled' ? `<div class="stamp">CANCELLED</div>` : b.status === 'converted' ? `<div class="stamp soft">INVOICE BAN CHUKA</div>` : '';

  main.innerHTML = top(isInv ? 'Bill ' + b.number : 'Quotation ' + b.number, `
      ${isInv ? `<label class="sr" for="copy">Copy</label><select id="copy" style="width:auto">${COPIES.map(x => opt(x, x[0] + x.slice(1).toLowerCase(), copy)).join('')}</select>` : ''}
      <button class="btn dark" onclick="print()">Print / PDF</button>
      <button class="btn" id="thermal">80mm thermal</button>
      ${isInv && b.status === 'active' && isOwner() ? '<button class="btn danger" id="cancel">Cancel</button>' : ''}
      ${!isInv && b.status === 'active' && canWrite() ? '<button class="btn primary" id="convert">Invoice banao</button>' : ''}`) + `
    <div id="extra" class="noprint"></div>
    <article class="doc inv">${stamp}
      ${docHeader(s, isInv ? 'TAX INVOICE' : 'QUOTATION', isInv ? `<div class="copy">${esc(copy)}</div>` : validTill ? `<div class="copy">Valid till ${esc(validTill)}</div>` : '')}
      <section class="inv-meta">
        <div><div class="lbl">Customer (billed to)</div>
          <div class="cust">${esc(b.customer_name || 'Cash customer')}</div>
          ${kv([b.mobile && ['Mobile', esc(b.mobile)], b.address && ['Address', esc(b.address)], b.gstin && ['GSTIN', esc(b.gstin)], b.pan && ['PAN', esc(b.pan)],
            ['State code', esc(b.state_code || s.shop.state_code)]])}</div>
        <div>${kv([[isInv ? 'Invoice no' : 'Quotation no', esc(b.number)], ['Date', esc(b.date)], ['Place of supply', esc(b.state_code || s.shop.state_code) + (Number(b.igst) ? ' (inter-state)' : '')],
          ['Rate today', rates], ['Sales person', esc(b.staff)]])}</div>
      </section>
      <table class="items"><thead><tr><th>#</th><th>Item / HUID</th><th class="wide">HSN</th><th>Purity</th><th class="n">Gross wt</th><th class="n wide">Stone/ less wt</th><th class="n">Net wt</th>
        <th class="n">Rate ₹/g</th><th class="n">Metal value</th><th class="n">Making</th><th class="n wide">Stone + HM ₹</th><th class="n wide">Discount</th><th class="n">Amount ₹</th></tr></thead>
        <tbody>${items}${itemTotal}</tbody></table><div class="unit">Weight gram mein (0.001 g tak). HM = BIS hallmark charge.</div>
      ${oldT}
      <section class="inv-foot">
        <div>
          <div class="lbl">Amount in words</div><p class="words">${esc(words)}</p>
          ${isInv && s.bank.account_no ? `<div class="lbl">Bank details</div>${kv([['Name', esc(s.bank.account_name || s.shop.name)], ['Bank', esc(s.bank.bank) + (s.bank.branch ? ', ' + esc(s.bank.branch) : '')], ['A/c no', esc(s.bank.account_no)], ['IFSC', esc(s.bank.ifsc)]])}` : ''}
          ${qr ? `<div class="qr"><img src="${qr}" alt="UPI QR, amount ₹${M(isInv ? open : b.payable)}" width="112" height="112"><div><div class="lbl">UPI se payment</div><b>₹${M(isInv ? open : b.payable)}</b><br>${esc(s.upi.id)}</div></div>` : ''}
        </div>
        <div>
          <table class="sumbox"><tbody>
            <tr class="head"><td colspan="2">Invoice summary</td></tr>
            ${r('Gross value', M(grossValue))}${sum('discount') ? r('Less: discount', '− ' + M(sum('discount'))) : ''}${r('Taxable value', M(c.taxable))}
            ${Number(b.igst) ? r(`IGST ${gstPct}%`, M(b.igst)) : r(`CGST ${gstPct / 2}%`, M(b.cgst)) + r(`SGST ${gstPct / 2}%`, M(b.sgst))}
            ${r('Round off', (Number(b.round_off) >= 0 ? '+ ' : '− ') + M(Math.abs(b.round_off)))}${r(isInv ? 'Invoice total' : 'Quotation total', '₹ ' + M(b.total), 'big')}
            ${Number(b.old_value) || isInv ? '<tr class="head"><td colspan="2">Settlement</td></tr>' : ''}
            ${Number(b.old_value) ? r('Less: old gold/silver', '− ' + M(b.old_value)) + r('Net payable', '₹ ' + M(b.payable), 'mid') : ''}
            ${paidRows}${isInv ? r('Balance due (udhaar)', '₹ ' + M(open), open > 0 ? 'mid' : '') : ''}
          </tbody></table>
        </div>
      </section>
      <p class="decl">${esc(s.bill.declaration)}</p>
      <ol class="terms">${lines2list(s.bill.terms).slice(0, 3).map(t => `<li>${esc(t)}</li>`).join('')}</ol>
      <section class="sign"><div>Customer signature</div><div>For ${esc(s.shop.name)}<br><br><br>Authorised signatory</div></section>
    </article>
    ${lines2list(s.bill.terms).length || lines2list(s.bill.assurance).length ? `<article class="doc inv page2">
      ${docHeader(s, 'TERMS & ASSURANCE', `<div class="copy">${esc(b.number)}</div>`)}
      ${lines2list(s.bill.terms).length ? `<div class="sec">Terms and conditions</div><ol class="terms big">${lines2list(s.bill.terms).map(t => `<li>${esc(t)}</li>`).join('')}</ol>` : ''}
      ${lines2list(s.bill.assurance).length ? `<div class="sec">Hamara bharosa (assurance)</div><ul class="terms big">${lines2list(s.bill.assurance).map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      <section class="sign"><div>Customer signature</div><div>For ${esc(s.shop.name)}</div></section></article>` : ''}`;
  document.getElementById('thermal').onclick = () => document.body.classList.toggle('thermal');
  const cp = document.getElementById('copy');
  if (cp) cp.onchange = e => { sessionStorage.setItem('copy', e.target.value); document.querySelector('.inv .copy').textContent = e.target.value; };
  const ex = document.getElementById('extra');
  const cb = document.getElementById('cancel');
  if (cb) cb.onclick = () => {
    ex.innerHTML = `<form class="card row" id="cf"><div><label for="cr">Cancel ka kaaran</label><input id="cr" name="reason" required></div><button class="btn danger" style="flex:0 0 auto">Pakka cancel</button><span class="err" id="cerr"></span></form>`;
    document.getElementById('cf').onsubmit = async e => { e.preventDefault(); try { await post(`/api/bills/${id}/cancel`, form(e.target)); route(); } catch (x) { document.getElementById('cerr').textContent = x.message; } };
  };
  const cv = document.getElementById('convert');
  if (cv) cv.onclick = () => {
    ex.innerHTML = `<form class="card" id="vf"><h2>Quotation se invoice</h2>
      ${isOwner() ? '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="keep" style="width:auto;min-height:0"> Quotation wala rate rakho (warna aaj ka rate)</label>' : '<p>Aaj ke rate se invoice banega.</p>'}
      <div class="row">${['cash', 'upi', 'card', 'bank'].map(m => `<div><label for="v-${m}">${MODE_NAME[m]} ₹</label><input id="v-${m}" name="${m}" inputmode="decimal"></div>`).join('')}</div>
      <p style="color:var(--muted)">Jo baaki bachega wo party ke udhaar mein jayega.</p><button class="btn primary">Invoice banao</button> <span class="err" id="verr"></span></form>`;
    document.getElementById('vf').onsubmit = async e => {
      e.preventDefault(); const f = form(e.target);
      try { const r = await post(`/api/bills/${id}/convert`, { keepQuotationRate: !!f.keep, payments: ['cash', 'upi', 'card', 'bank'].filter(m => f[m]).map(m => ({ mode: m, amount: f[m] })) }); location.hash = '#/bill/' + r.id; }
      catch (x) { document.getElementById('verr').textContent = x.message; }
    };
  };
}

// ---------------- purchase voucher ----------------
async function purchaseForm() {
  if (!canWrite()) throw new Error('CA voucher nahi bana sakta');
  const st = { lines: [newOld('gold')] }; let timer;
  main.innerHTML = top('Purana gold / chandi kharid (purchase voucher)') + `<form id="pf">
    <div class="card"><h2>Bechne wala</h2><div class="grid g3">
      <div><label for="pn">Naam</label><input id="pn" name="name" required></div>
      <div><label for="pm">Mobile</label><input id="pm" name="mobile" inputmode="numeric" maxlength="10" required></div>
      <div><label for="pa">Pata</label><input id="pa" name="address"></div>
      <div><label for="pi">ID proof (sirf aakhri 4 ank)</label><input id="pi" name="id_last4" inputmode="numeric" maxlength="4"></div>
      <div><label for="pt">Test ka tareeka</label><select id="pt" name="test_method">${opt('XRF', 'XRF')}${opt('Kasauti', 'Kasauti')}${opt('Fire assay', 'Fire assay')}</select></div>
    </div></div>
    <div class="card"><h2>Saamaan</h2><div id="pl"></div><button type="button" class="btn small" id="padd">+ Line</button></div>
    <div class="card"><h2>Payment (dukaan se gaya)</h2><div class="row">${['cash', 'upi', 'bank'].map(m => `<div><label for="pp-${m}">${MODE_NAME[m]} ₹</label><input id="pp-${m}" name="pay_${m}" inputmode="decimal"></div>`).join('')}</div>
      <p style="color:var(--muted)">Jo nahi diya wo party ke khate mein "dukaan ko dena" ban jayega.</p>
      <p><b>Kul value: ₹<span id="ptotal">0.00</span></b></p><p class="err" id="perr" role="alert"></p><button class="btn primary">Voucher save karo</button></div></form>`;
  const rt = await api('/api/rates');
  const r24 = rt.rates.find(r => r.metal === 'gold' && r.purity === '24K'), r999 = rt.rates.find(r => r.metal === 'silver' && r.purity === '999');
  const draw = () => {
    document.getElementById('pl').innerHTML = `<div class="scroll"><table class="lines"><thead><tr><th>Metal</th><th>Gehna</th><th>Gross g</th><th>Less g</th><th>Purity %</th><th>Wastage/cut</th><th></th><th class="n">Value</th><th></th></tr></thead><tbody>
      ${st.lines.map((o, i) => `<tr><td><select data-k="metal" data-i="${i}" aria-label="Metal">${opt('gold', 'Gold', o.metal)}${opt('silver', 'Chandi', o.metal)}</select></td>
      <td><input data-k="desc" data-i="${i}" value="${esc(o.desc)}" aria-label="Gehna"></td><td><input data-k="gross" data-i="${i}" value="${esc(o.gross)}" inputmode="decimal" aria-label="Gross"></td>
      <td><input data-k="less" data-i="${i}" value="${esc(o.less)}" inputmode="decimal" aria-label="Less"></td><td><input data-k="purity" data-i="${i}" value="${esc(o.purity)}" inputmode="decimal" aria-label="Purity"></td>
      <td><select data-k="cutType" data-i="${i}" aria-label="Cut type">${opt('pct', '% wastage', o.cutType)}${opt('g', 'gram wastage', o.cutType)}</select></td><td><input data-k="cut" data-i="${i}" value="${esc(o.cut)}" inputmode="decimal" aria-label="Cut"></td>
      <td class="n" id="pv-${i}">—</td><td><button type="button" class="btn small danger" data-rm="${i}" aria-label="Hatao">×</button></td></tr>`).join('')}</tbody></table></div>
      <p style="color:var(--muted);font-size:13px">Rate: gold 24K ₹${r24 ? M(r24.paise_per_g) : '—'}/g, chandi 999 ₹${r999 ? M(r999.paise_per_g) : '—'}/g</p>`;
  };
  const calc = async () => {
    const { oldLine } = await import('/calc.js');
    let t = 0;
    st.lines.forEach((o, i) => {
      const cell = document.getElementById('pv-' + i);
      try { const r = (o.metal === 'gold' ? r24 : r999); const v = oldLine({ ...o, rate: r && Number(r.paise_per_g) }).value; t += v; cell.textContent = M(v); } catch { cell.textContent = '—'; }
    });
    document.getElementById('ptotal').textContent = M(Math.round(t / 100) * 100);
  };
  const pf = document.getElementById('pf');
  pf.oninput = e => { const { k, i } = e.target.dataset; if (k) { st.lines[i][k] = e.target.value; clearTimeout(timer); timer = setTimeout(calc, 200); } };
  pf.onclick = e => { if (e.target.id === 'padd') { st.lines.push(newOld('gold')); draw(); } else if (e.target.dataset.rm) { st.lines.splice(e.target.dataset.rm, 1); draw(); calc(); } };
  pf.onsubmit = async e => {
    e.preventDefault(); const f = form(pf);
    try {
      const r = await post('/api/purchases', { ...f, lines: st.lines.filter(l => l.gross), payments: ['cash', 'upi', 'bank'].filter(m => f['pay_' + m]).map(m => ({ mode: m, amount: f['pay_' + m] })) });
      location.hash = '#/purchase/' + r.id;
    } catch (x) { document.getElementById('perr').textContent = x.message; }
  };
  draw();
}
async function purchaseList() {
  const rows = await api('/api/purchases');
  main.innerHTML = top('Kharid vouchers', canWrite() ? '<a class="btn primary" href="#/new/purchase">+ Naya voucher</a>' : '') + `<div class="card">${table(['Number', 'Date', 'Naam', 'Mobile', 'Total', ''],
    rows.map(p => `<tr><td><a href="#/purchase/${p.id}">${esc(p.number)}</a></td><td>${esc(p.date)}</td><td>${esc(p.name)}</td><td>${esc(p.mobile)}</td><td class="n">${M(p.total)}</td><td>${p.status === 'cancelled' ? '<span class="tag">cancelled</span>' : ''}</td></tr>`), { num: [4] })}</div>`;
}
async function purchaseView(id) {
  const { purchase: p, settings: s, words } = await api('/api/purchases/' + id);
  const cancelled = p.status === 'cancelled';
  main.innerHTML = top('Voucher ' + p.number, `<button class="btn dark" onclick="print()">Print / PDF</button>
    ${!cancelled && isOwner() && p.date === today() ? '<button class="btn danger" id="pcancel">Cancel</button>' : ''}`) + `<div id="extra" class="noprint"></div><article class="doc inv">
    ${cancelled ? '<div class="stamp">CANCELLED</div>' : ''}
    ${docHeader(s, 'PURCHASE VOUCHER', `<div class="copy">${esc(p.number)} · ${esc(p.date)}</div>`)}
    <section class="inv-meta"><div><div class="lbl">Bechne wala (seller)</div><div class="cust">${esc(p.name)}</div>
      <div class="kv"><span>Mobile</span><b>${esc(p.mobile)}</b>${p.id_last4 ? `<span>ID proof</span><b>xxxx${esc(p.id_last4)}</b>` : ''}</div></div>
      <div><div class="kv"><span>Voucher no</span><b>${esc(p.number)}</b><span>Date</span><b>${esc(p.date)}</b><span>Test</span><b>${esc(p.test_method)}</b></div></div></section>
    <table class="items"><thead><tr><th>#</th><th>Item</th><th>Metal</th><th class="n">Gross wt</th><th class="n">Less wt</th><th class="n">Net wt</th><th class="n">Purity %</th><th class="n">Wastage/cut</th><th class="n">Fine wt</th><th class="n">Rate ₹/g</th><th class="n">Value ₹</th></tr></thead><tbody>
    ${p.data.lines.map((o, i) => `<tr><td>${i + 1}</td><td>${esc(o.desc)}</td><td>${o.metal_type === 'gold' ? 'Gold' : 'Silver'}</td><td class="n">${W(o.gross_mg)}</td><td class="n">${W(o.less_mg)}</td><td class="n">${W(o.net_mg)}</td>
      <td class="n">${(o.purity_bp / 100).toFixed(2)}</td><td class="n">${o.cut_type === 'g' ? W(o.cut) + ' g' : o.cut / 100 + '%'}</td><td class="n">${W(o.fine_mg)}</td><td class="n">${M(o.rate)}</td><td class="n">${M(o.value)}</td></tr>`).join('')}
    <tr class="total"><td></td><td colspan="9">Total (round)</td><td class="n">₹ ${M(p.total)}</td></tr></tbody></table>
    <section class="inv-foot"><div><div class="lbl">Amount in words</div><p class="words">${esc(words)}</p></div>
      <div><table class="sumbox"><tbody>${p.data.payments.map(x => `<tr><td>Paid: ${MODE_NAME[x.mode]}</td><td class="n">${M(x.amount)}</td></tr>`).join('') || '<tr><td>Paid</td><td class="n">abhi nahi</td></tr>'}</tbody></table></div></section>
    <p class="decl">Maine upar likha saamaan apni marzi se becha hai aur ye mera apna hai. GST: aam aadmi se purana gehna kharid par RCM nahi.</p>
    <section class="sign"><div>Bechne wale ka sign</div><div>For ${esc(s.shop.name)}<br><br><br>Authorised signatory</div></section></article>`;
  const pc = document.getElementById('pcancel');
  if (pc) pc.onclick = () => {
    const ex = document.getElementById('extra');
    ex.innerHTML = `<form class="card row" id="pcf"><div><label for="pcr">Cancel ka kaaran</label><input id="pcr" name="reason" required></div><button class="btn danger" style="flex:0 0 auto">Pakka cancel</button><span class="err" id="pcerr"></span></form>`;
    document.getElementById('pcf').onsubmit = async e => { e.preventDefault(); try { await post(`/api/purchases/${id}/cancel`, form(e.target)); route(); } catch (x) { document.getElementById('pcerr').textContent = x.message; } };
  };
}

// ---------------- parties ----------------
async function parties() {
  main.innerHTML = top('Party / payment') + `<div class="grid g2" style="align-items:start">
    <div class="card"><form id="ps" class="row"><div><label for="pq">Naam ya mobile</label><input id="pq" name="q"></div><button class="btn" style="flex:0 0 auto">Dhoondo</button></form><div id="plist" style="margin-top:10px"></div></div>
    ${canWrite() ? `<form class="card" id="pa"><h2>Nayi party</h2><div class="grid g2">
      <div><label for="na">Naam</label><input id="na" name="name" required></div><div><label for="nm">Mobile</label><input id="nm" name="mobile" required maxlength="10" inputmode="numeric"></div>
      <div><label for="nd">Pata</label><input id="nd" name="address"></div><div><label for="ng">GSTIN</label><input id="ng" name="gstin" maxlength="15"></div></div>
      <p id="pam"></p><button class="btn primary">Party jodo</button></form>` : ''}</div>`;
  const draw = async q => {
    const rows = await api('/api/parties?q=' + encodeURIComponent(q || ''));
    document.getElementById('plist').innerHTML = table(['Naam', 'Mobile', 'Balance'], rows.map(p => `<tr><td><a href="#/party/${p.id}">${esc(p.name)}</a></td><td>${esc(p.mobile)}</td>
      <td class="n">${Number(p.balance) > 0 ? '₹' + M(p.balance) + ' lena' : Number(p.balance) < 0 ? '₹' + M(-p.balance) + ' dena' : '—'}</td></tr>`), { num: [2] });
  };
  document.getElementById('ps').onsubmit = e => { e.preventDefault(); draw(e.target.q.value); };
  const pa = document.getElementById('pa');
  if (pa) pa.onsubmit = async e => { e.preventDefault(); try { const r = await post('/api/parties', form(pa)); location.hash = '#/party/' + r.id; } catch (x) { flash(document.getElementById('pam'), x.message); } };
  await draw('');
}
async function partyView(id) {
  const d = await api('/api/parties/' + id), p = d.party;
  main.innerHTML = top(p.name, '<button class="btn dark" onclick="print()">Statement print / PDF</button>') + `
    ${canWrite() ? `<form class="card noprint" id="pay"><h2>Payment entry</h2><div class="row">
      <div><label for="pd">Kaunsa</label><select id="pd" name="direction">${opt('in', 'Party ne diya (jama)')}${opt('out', 'Dukaan ne diya')}</select></div>
      <div><label for="pamt">Amount ₹</label><input id="pamt" name="amount" required inputmode="decimal"></div>
      <div><label for="pmode">Mode</label><select id="pmode" name="mode">${MODES.map(m => opt(m, MODE_NAME[m])).join('')}</select></div>
      <div><label for="pinv">Kis bill ke against</label><select id="pinv" name="invoice_id">${opt('', 'Kul baaki par')}${d.openBills.map(b => opt(b.id, `${b.number} · baaki ₹${M(b.open_amount)}`)).join('')}</select></div>
      <div><label for="pnote">Note</label><input id="pnote" name="note"></div><button class="btn primary" style="flex:0 0 auto">Save</button></div><p id="paym"></p></form>` : ''}
    <div class="doc">
      <div class="hdr"><div><h1>${esc(p.name)}</h1>${esc(p.mobile)} · ${esc(p.address)} ${p.gstin ? '· GSTIN ' + esc(p.gstin) : ''}</div>
        <div style="text-align:right"><div>Party statement · ${today()}</div><h1 style="font-size:20px">${d.balance >= 0 ? 'Baaki' : 'Dukaan ko dena'}: ₹${M(Math.abs(d.balance))}</h1>
        ${d.aging.overdue ? '<span class="tag bad">Overdue</span>' : ''}</div></div>
      <p>Kitna purana: ${Object.entries(d.aging.buckets).map(([k, v]) => `${k} din ₹${M(v)}`).join(' · ')}</p>
      ${d.openBills.length ? `<div class="sec">Khule bill</div>${table(['Bill', 'Date', 'Due', 'Udhaar', 'Abhi baaki'], d.openBills.map(b => `<tr><td><a href="#/bill/${b.id}">${esc(b.number)}</a></td><td>${esc(b.date)}</td><td>${esc(b.due_date || '')}${b.due_date && b.due_date < today() ? ' <span class="tag bad">Overdue</span>' : ''}</td><td class="n">${M(b.udhaar)}</td><td class="n">${M(b.open_amount)}</td></tr>`), { num: [3, 4] })}` : ''}
      <div class="sec">Khata</div>
      ${table(['Date', 'Type', 'Ref', 'Note', 'Debit (lena)', 'Credit (jama)', 'Balance'], d.ledger.map(l => `<tr><td>${esc(l.date)}</td><td>${esc(l.ref_type)}</td>
        <td>${l.invoice_id ? `<a href="#/bill/${l.invoice_id}">${esc(l.ref_no)}</a>` : esc(l.ref_no)}</td><td>${esc(l.note)}</td><td class="n">${Number(l.debit) ? M(l.debit) : ''}</td>
        <td class="n">${Number(l.credit) ? M(l.credit) : ''}</td><td class="n">${M(l.balance)}</td></tr>`), { num: [4, 5, 6] })}</div>`;
  const pay = document.getElementById('pay');
  if (pay) pay.onsubmit = async e => {
    e.preventDefault(); const f = form(pay);
    try { await post('/api/payments', { ...f, party_id: Number(id), invoice_id: f.invoice_id ? Number(f.invoice_id) : null }); route(); }
    catch (x) { flash(document.getElementById('paym'), x.message); }
  };
}

// ---------------- udhaar & girvi ----------------
async function udhaar() {
  const rows = (await api('/api/udhaar')).filter(u => u.balance > 0);
  main.innerHTML = top('Udhaar list', '<button class="btn" data-dl="/api/reports/udhaar?format=csv">Excel</button>') + `<div class="card">${table(['Party', 'Mobile', 'Baaki', '0-30', '31-60', '61-90', '90+', 'Din', ''],
    rows.map(u => `<tr><td><a href="#/party/${u.id}">${esc(u.name)}</a></td><td>${esc(u.mobile)}</td><td class="n"><b>${M(u.balance)}</b></td>${['0-30', '31-60', '61-90', '90+'].map(k => `<td class="n">${u.buckets[k] ? M(u.buckets[k]) : ''}</td>`).join('')}
      <td class="n">${u.oldestDays ?? ''}</td><td>${u.overdue ? '<span class="tag bad">Overdue</span>' : ''}</td></tr>`), { num: [2, 3, 4, 5, 6, 7], empty: 'Kisi ka udhaar baaki nahi' })}</div>`;
}
const G_STATUS = { chalu: 'Chalu', chhuda: 'Chhuda', neelam: 'Neelam' };
async function girvi() {
  const qs = new URLSearchParams(sessionStorage.getItem('gq') || 'status=chalu');
  const rows = await api('/api/girvi?' + qs);
  const chalu = rows.filter(g => g.status === 'chalu');
  const tot = k => chalu.reduce((s, g) => s + Number(g[k]), 0);
  main.innerHTML = top('Girvi', '<button class="btn" data-dl="/api/reports/girvi?format=csv">Excel</button>' + (isOwner() ? '<a class="btn" href="#/import">Purani girvi import</a>' : '')) + `
    <div class="grid g4" style="margin-bottom:16px">
      <div class="kpi dark"><span>Chalu girvi (is list mein)</span><b>${chalu.length}</b></div>
      <div class="kpi"><span>Kul mool</span><b>₹${M(tot('principal'))}</b></div>
      <div class="kpi"><span>Aaj tak byaaj</span><b>₹${M(tot('interest'))}</b></div>
      <div class="kpi"><span>Aaj chhudane par kul</span><b>₹${M(tot('due'))}</b></div>
    </div>
    <form id="gf" class="card row"><div><label for="gq">Dhoondo (number, naam, mobile, saamaan)</label><input id="gq" name="q" value="${esc(qs.get('q') || '')}"></div>
      <div><label for="gs">Haalat</label><select id="gs" name="status">${opt('', 'Sab')}${Object.entries(G_STATUS).map(([k, v]) => opt(k, v, qs.get('status') || '')).join('')}</select></div>
      <button class="btn" style="flex:0 0 auto">Dhoondo</button></form>
    <div class="card">${table(['No', 'Naam', 'Date', 'Saamaan', 'Net g', 'Mool', 'Byaaj %', 'Mahine', 'Byaaj', 'Jama', 'Aaj baaki', 'Haalat'], rows.map(g => `<tr>
      <td><a href="#/girvi/${g.id}">${esc(g.old_no)}</a></td><td>${esc(g.name)}<div class="sub">${esc(g.mobile)}</div></td><td>${esc(g.date)}</td><td>${esc(g.item)}<div class="sub">${esc(g.metal)}</div></td>
      <td class="n">${W(g.net_mg)}</td><td class="n">${M(g.principal)}</td><td class="n">${(g.rate_bp / 100).toFixed(2)}</td><td class="n">${g.months}</td><td class="n">${M(g.interest)}</td><td class="n">${M(g.paid)}</td>
      <td class="n"><b>${g.status === 'chalu' ? M(g.due) : '—'}</b></td><td><span class="tag ${g.status === 'chalu' ? 'ok' : ''}">${G_STATUS[g.status]}</span>${g.old ? ' <span class="tag bad">Purani</span>' : ''}</td></tr>`),
    { num: [4, 5, 6, 7, 8, 9, 10], empty: 'Koi girvi nahi mili. Purana record Import se laao.' })}
    <p class="muted" style="margin:10px 0 0">Naya girvi dena is software mein nahi hai (licence chahiye). Byaaj ka tareeka Settings → Girvi mein.</p></div>`;
  document.getElementById('gf').onsubmit = e => { e.preventDefault(); sessionStorage.setItem('gq', new URLSearchParams(form(e.target))); route(); };
}

async function girviView(id) {
  const { girvi: g, payments, settings: s } = await api('/api/girvi/' + id);
  const chalu = g.status === 'chalu';
  const method = { month: 'har shuru hua mahina', day: 'din ke hisaab se', compound: 'saal par byaaj judta hai (chakravriddhi)' }[s.girvi.method] || s.girvi.method;
  const kv = rows => `<div class="kv">${rows.map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('')}</div>`;
  main.innerHTML = top('Girvi ' + g.old_no, '<button class="btn dark" onclick="print()">Receipt print</button><a class="btn" href="#/girvi">← Sab girvi</a>') + `
    ${chalu && canWrite() ? `<div class="grid g2 noprint" style="align-items:start">
      <form class="card" id="gj"><h2>Jama (byaaj / thoda mool)</h2><div class="row">
        <div><label for="ja">Amount ₹</label><input id="ja" name="amount" inputmode="decimal" required></div>
        <div><label for="jm">Mode</label><select id="jm" name="mode">${MODES.map(m => opt(m, MODE_NAME[m])).join('')}</select></div>
        <div><label for="jn">Note</label><input id="jn" name="note"></div></div><p id="jmsg"></p><button class="btn primary">Jama karo</button></form>
      <form class="card" id="gr"><h2>Chhudao (poora hisaab)</h2><p>Aaj kul banta hai: <b>₹${M(g.due)}</b></p><div class="row">
        <div><label for="ra">Mila ₹</label><input id="ra" name="amount" inputmode="decimal" value="${(g.due / 100).toFixed(2)}"></div>
        <div><label for="rm">Mode</label><select id="rm" name="mode">${MODES.map(m => opt(m, MODE_NAME[m])).join('')}</select></div>
        ${isOwner() ? '<div><label for="rw">Maafi ₹ (owner)</label><input id="rw" name="waive" inputmode="decimal" value="0"></div>' : ''}</div>
        <p id="rmsg"></p><button class="btn primary">Saamaan wapas do · chhuda</button>
        ${isOwner() ? ' <button type="button" class="btn danger" id="gn">Neelam</button>' : ''}</form></div>` : ''}
    <article class="doc inv">${docHeader(s, 'GIRVI STATEMENT', `<div class="copy">${esc(g.old_no)} · ${esc(today())}</div>`)}
      <section class="inv-meta"><div><div class="lbl">Girvi rakhne wala</div><div class="cust">${esc(g.name)}</div>${kv([['Mobile', esc(g.mobile)], ['Pata', esc(g.address)]])}</div>
        <div>${kv([['Girvi no', esc(g.old_no)], ['Date', esc(g.date)], ['Haalat', G_STATUS[g.status] + (g.released_on ? ' · ' + esc(g.released_on) : '')], ['Saamaan', esc(g.item)], ['Metal', esc(g.metal)],
          ['Weight', `${W(g.gross_mg)} g gross · ${W(g.net_mg)} g net`]])}</div></section>
      <table class="sumbox" style="max-width:420px;margin-left:auto"><tbody>
        <tr><td>Mool (principal)</td><td class="n">${M(g.principal)}</td></tr>
        <tr><td>Byaaj ${(g.rate_bp / 100).toFixed(2)}% mahina · ${g.months} mahine (${g.days} din)<div class="sub">${esc(method)}</div></td><td class="n">${M(g.interest)}</td></tr>
        <tr><td>Ab tak jama</td><td class="n">− ${M(g.paid)}</td></tr>
        <tr class="big"><td>${chalu ? 'Aaj chhudane par' : 'Baaki'}</td><td class="n">₹ ${M(chalu ? g.due : 0)}</td></tr></tbody></table>
      <div class="sec">Len-den</div>
      ${table(['Date', 'Kya', 'Mode', 'Amount', 'Note', 'Kisne'], payments.map(p => `<tr><td>${esc(p.date)}</td><td>${esc(p.kind)}</td><td>${esc(MODE_NAME[p.mode] || '')}</td><td class="n">${M(p.amount)}</td><td>${esc(p.note)}</td><td>${esc(p.user)}</td></tr>`),
        { num: [3], empty: Number(g.paid) ? 'Import se pehle ka jama upar "Ab tak jama" mein hai.' : 'Abhi koi len-den nahi' })}
      ${g.note ? `<p><b>Note:</b> ${esc(g.note)}</p>` : ''}
      <section class="sign"><div>Girvi rakhne wale ka sign</div><div>For ${esc(s.shop.name)}</div></section></article>`;
  const done = () => route();
  const gj = document.getElementById('gj');
  if (gj) gj.onsubmit = async e => { e.preventDefault(); try { await post(`/api/girvi/${id}/payment`, form(gj)); done(); } catch (x) { flash(document.getElementById('jmsg'), x.message); } };
  const gr = document.getElementById('gr');
  if (gr) gr.onsubmit = async e => {
    e.preventDefault(); if (!confirm('Saamaan wapas dena hai aur girvi band karni hai?')) return;
    try { await post(`/api/girvi/${id}/release`, form(gr)); done(); } catch (x) { flash(document.getElementById('rmsg'), x.message); }
  };
  const gn = document.getElementById('gn');
  if (gn) gn.onclick = async () => {
    const note = prompt('Neelami ka note (kab, kisko, kitne mein):'); if (!note) return;
    try { await post(`/api/girvi/${id}/neelam`, { note }); done(); } catch (x) { alert(x.message); }
  };
}

// ---------------- reports ----------------
const REPORTS = { daybook: 'Day book', cashbook: 'Cash book / bank book', sales: 'Sale (gold/chandi)', oldgold: 'Purana gold/chandi', udhaar: 'Udhaar',
  gst: 'GST (GSTR-1 / 3B)', quotations: 'Quotation', cancelled: 'Cancel bills', staff: 'Staff-wise sale', girvi: 'Girvi' };
async function reports() {
  const t = today(), first = t.slice(0, 8) + '01';
  main.innerHTML = top('Reports') + `<form id="rf" class="card row noprint"><div><label for="rn">Report</label><select id="rn" name="name">${Object.entries(REPORTS).map(([k, v]) => opt(k, v)).join('')}</select></div>
    <div><label for="rfrom">Se</label><input id="rfrom" type="date" name="from" value="${first}"></div><div><label for="rto">Tak</label><input id="rto" type="date" name="to" value="${t}"></div>
    <button class="btn primary" style="flex:0 0 auto">Dikhao</button><button type="button" class="btn" id="csv" style="flex:0 0 auto">Excel</button><button type="button" class="btn dark" style="flex:0 0 auto" onclick="print()">PDF</button></form><div id="rout"></div>`;
  const rf = document.getElementById('rf');
  const run = async () => {
    const qs = new URLSearchParams(form(rf)); const name = qs.get('name'); qs.delete('name');
    document.getElementById('csv').dataset.dl = `/api/reports/${name}?${qs}&format=csv`;
    const r = await api(`/api/reports/${name}?${qs}`);
    document.getElementById('rout').innerHTML = `<div class="doc" style="max-width:none"><h1>${esc(r.title)}</h1><p>${esc(r.from)} se ${esc(r.to)}</p>
      ${r.sections.map(s => `${s.title ? `<div class="sec">${esc(s.title)}</div>` : ''}${table(s.columns, s.rows.map(row => `<tr>${row.map(c => `<td class="${/^-?[\d,]+\.\d{2,3}$/.test(c) ? 'n' : ''}">${esc(c)}</td>`).join('')}</tr>`)
        .concat(s.total ? [`<tr class="total">${s.total.map(c => `<td class="${/^-?[\d,]+\.\d{2,3}$/.test(c) ? 'n' : ''}">${esc(c)}</td>`).join('')}</tr>`] : []))}`).join('')}</div>`;
  };
  rf.onsubmit = e => { e.preventDefault(); run().catch(x => { document.getElementById('rout').innerHTML = `<p class="err">${esc(x.message)}</p>`; }); };
  await run();
}

// ---------------- import ----------------
async function importView() {
  main.innerHTML = top('Purana data import (udhaar / girvi)') + `<div class="card"><ol style="margin:0;padding-left:20px">
      <li>Template download karo: <a href="#" data-dl="/api/import/template/udhaar">Udhaar template</a> · <a href="#" data-dl="/api/import/template/girvi">Girvi template</a></li>
      <li>Excel mein bharo aur <b>CSV</b> (Save as → CSV UTF-8) mein save karo. Tareekh DD-MM-YYYY. Ek baar mein 2,000 line tak.</li>
      <li>Upload karke "Jaancho" dabao. Sab line sahi ho tabhi "Save" chalega. Aaj ka batch wapas bhi liya ja sakta hai.</li></ol></div>
    <form id="imf" class="card row"><div><label for="ik">Kya import karna hai</label><select id="ik" name="kind">${opt('udhaar', 'Purana udhaar')}${opt('girvi', 'Purani girvi')}</select></div>
      <div><label for="ifile">CSV file</label><input id="ifile" type="file" accept=".csv,text/csv" required></div><button class="btn" style="flex:0 0 auto">Jaancho</button></form>
    <div id="ires"></div><div class="card"><h2>Pichhle import</h2><div id="ib"></div></div>`;
  let csv = '';
  const batches = async () => {
    const rows = await api('/api/import/batches');
    document.getElementById('ib').innerHTML = table(['#', 'Type', 'Lines', 'Kisne', 'Kab', ''], rows.map(b => `<tr><td>${b.id}</td><td>${esc(b.kind)}</td><td>${b.rows_count}</td><td>${esc(b.user)}</td><td>${esc(b.created_at)}</td>
      <td>${b.undone ? '<span class="tag">wapas liya</span>' : b.created_at.slice(0, 10) === today() ? `<button class="btn small danger" data-undo="${b.id}">Wapas lo</button>` : ''}</td></tr>`));
  };
  const imf = document.getElementById('imf'), res = document.getElementById('ires');
  imf.onsubmit = async e => {
    e.preventDefault(); csv = await document.getElementById('ifile').files[0].text();
    try {
      const r = await post('/api/import/' + imf.kind.value, { csv });
      const errUrl = r.errorCsv ? URL.createObjectURL(new Blob(['﻿' + r.errorCsv], { type: 'text/csv' })) : '';
      res.innerHTML = `<div class="card"><h2>Jaanch: ${r.total} line · <span class="msg-ok">${r.ok} sahi</span> · <span class="err">${r.bad} galat</span></h2>
        ${r.bad ? table(['Line', 'Galti'], r.errors.map(x => `<tr><td>${x.line}</td><td>${esc(x.reason)}</td></tr>`)) + `<p><a class="btn" href="${errUrl}" download="galat-lines.csv">Galat lines Excel mein lo</a></p>`
          : `<button class="btn primary" id="icommit">Haan, ${r.ok} line save karo</button>`}<p id="im"></p></div>`;
    } catch (x) { res.innerHTML = `<p class="err">${esc(x.message)}</p>`; }
  };
  main.onclick = async e => {
    if (e.target.id === 'icommit') {
      e.target.disabled = true;
      try { const r = await post('/api/import/' + imf.kind.value, { csv, commit: true }); flash(document.getElementById('im'), `Batch #${r.batch} save ho gaya. Ab party-wise total purane register se milao.`, true); batches(); }
      catch (x) { flash(document.getElementById('im'), x.message); e.target.disabled = false; }
    }
    if (e.target.dataset.undo && confirm('Poora batch wapas lena hai?')) { try { await post(`/api/import/batches/${e.target.dataset.undo}/undo`, {}); batches(); } catch (x) { alert(x.message); } }
  };
  await batches();
}

// ---------------- settings ----------------
// [label, type]: type 'text' (default), 'area' (multi-line), or a list of [value, label] for a dropdown.
const SETTING_FIELDS = {
  shop: ['Dukaan (bill ke upar)', { name: 'Naam', tagline: 'Tagline', address: ['Pata', 'area'], phone: 'Phone', email: 'Email', gstin: 'GSTIN', pan: 'PAN', llpin: 'LLPIN',
    state_name: 'State', state_code: 'State code (jaise 09 UP)', logo: 'Logo (/logo.png ya URL)' }],
  bank: ['Bank (bill ke neeche)', { account_name: 'Account ka naam', bank: 'Bank', account_no: 'Account number', ifsc: 'IFSC', branch: 'Branch' }],
  upi: ['UPI (bill par QR)', { id: 'UPI ID', payee: 'Payee naam', qr: ['Bill par QR', [[true, 'Haan'], [false, 'Nahi']]] }],
  gst: ['GST', { rate_bp: 'GST rate (basis point, 300 = 3%)', hsn_gold: 'HSN gold gehna', hsn_silver: 'HSN chandi' }],
  oldgold: ['Purana gold', { default_cut_type: ['Default wastage/cut', [['pct', '% mein'], ['g', 'gram mein']]], default_cut: 'Default wastage/cut', default_test: 'Default test' }],
  bill: ['Bill format', { invoice_prefix: 'Invoice series', quotation_prefix: 'Quotation series', purchase_prefix: 'Voucher series', quotation_valid_days: 'Quotation kitne din valid',
    declaration: ['Declaration (bill par)', 'area'], terms: ['Terms (har line ek point; pehli 3 bill par, sab page 2 par)', 'area'], assurance: ['Assurance (page 2, har line ek point)', 'area'] }],
  udhaar: ['Udhaar', { due_days: 'Default due din', reminder: ['Reminder message', 'area'] }],
  girvi: ['Girvi byaaj', { method: ['Byaaj ka tareeka', [['month', 'Har shuru hua mahina'], ['day', 'Din ke hisaab se'], ['compound', 'Saal baad byaaj mool mein judta hai']]],
    min_months: 'Kam se kam mahine ka byaaj', overdue_months: 'Itne mahine baad "purani"' }],
  rules: ['Niyam (paise mein, CA se confirm karke)', { cash_limit: 'Cash limit per din per aadmi (paise)', pan_limit: 'PAN zaroori is total se upar (paise)', staff_discount_limit: 'Staff discount limit per bill (paise)' }],
};
async function settings() {
  const s = await api('/api/settings');
  const field = (k, f, def) => {
    const [label, type] = Array.isArray(def) ? def : [def, 'text'], id = `s-${k}-${f}`, v = s[k][f];
    const input = type === 'area' ? `<textarea id="${id}" name="${k}.${f}" rows="${f === 'address' ? 2 : 5}">${esc(v)}</textarea>`
      : Array.isArray(type) ? `<select id="${id}" name="${k}.${f}">${type.map(([o, l]) => opt(o, l, v)).join('')}</select>`
        : `<input id="${id}" name="${k}.${f}" value="${esc(v)}">`;
    return `<div class="${type === 'area' && f !== 'address' ? 'span-all' : ''}"><label for="${id}">${esc(label)}</label>${input}</div>`;
  };
  main.innerHTML = top('Settings') + `<form id="sf">${Object.entries(SETTING_FIELDS).map(([k, [title, fields]]) => `<div class="card"><h2>${esc(title)}</h2><div class="grid g3">
    ${Object.entries(fields).map(([f, def]) => field(k, f, def)).join('')}</div></div>`).join('')}
    <div class="savebar"><button class="btn primary">Settings save karo</button> <span id="smsg"></span></div></form>`;
  const sf = document.getElementById('sf');
  sf.onsubmit = async e => {
    e.preventDefault(); const body = {};
    for (const [key, v] of new FormData(sf)) {
      const [k, f] = key.split('.'); body[k] ??= {};
      body[k][f] = typeof s[k][f] === 'number' ? Number(v) : typeof s[k][f] === 'boolean' ? v === 'true' : v;
    }
    try { await put('/api/settings', body); flash(document.getElementById('smsg'), 'Save ho gaya', true); } catch (x) { flash(document.getElementById('smsg'), x.message); }
  };
}

// ---------------- users & audit ----------------
async function users() {
  const rows = await api('/api/users');
  const roles = [['staff', 'Staff (bill, payment)'], ['ca', 'CA (sirf dekhna)'], ['owner', 'Owner (sab kuch)']];
  main.innerHTML = top('Users') + `<div class="grid g2" style="align-items:start"><div class="card">${table(['Naam / email', 'Role', 'Login', 'Haalat', ''], rows.map(u => `<tr>
      <td>${esc(u.name || '—')}<div class="sub">${esc(u.email)}</div></td>
      <td>${u.id === ME.id ? esc(u.role) : `<select data-role="${u.id}" aria-label="Role">${roles.map(([v]) => opt(v, v, u.role)).join('')}</select>`}</td>
      <td>${u.joined ? '<span class="tag ok">Login kiya</span>' : '<span class="tag">Abhi nahi</span>'}</td>
      <td>${u.active ? '<span class="tag ok">Chalu</span>' : '<span class="tag bad">Band</span>'}</td>
      <td>${u.id !== ME.id ? `<button class="btn small" data-t="${u.id}" data-a="${u.active ? 0 : 1}">${u.active ? 'Band karo' : 'Chalu karo'}</button>` : ''}</td></tr>`))}</div>
    <form class="card" id="uf"><h2>Naya user jodo</h2><div class="grid g2">
      <div><label for="ue">Email</label><input id="ue" name="email" type="email" required autocomplete="off"></div>
      <div><label for="un">Naam</label><input id="un" name="name"></div>
      <div><label for="ur">Role</label><select id="ur" name="role">${roles.map(([v, l]) => opt(v, l)).join('')}</select></div></div>
      <p class="muted">Wo isi email se home page par login karega: email par code, phir authenticator app (2FA) lagana zaroori.</p>
      <p id="um"></p><button class="btn primary">User jodo</button></form></div>`;
  document.getElementById('uf').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await post('/api/users', form(e.target)); e.target.reset();
      flash(document.getElementById('um'), r.invited ? 'Jod diya. Invite email chala gaya.' : 'Jod diya. Ab Clerk dashboard → Users → Invite se isi email ko invite bhejo (ya server par CLERK_SECRET_KEY daalo to apne aap jayega).', true);
      setTimeout(route, 2500);
    } catch (x) { flash(document.getElementById('um'), x.message); }
  };
  main.onchange = async e => { const id = e.target.dataset.role; if (!id) return; try { await put('/api/users/' + id, { role: e.target.value }); } catch (x) { alert(x.message); route(); } };
  main.onclick = async e => {
    const { t, a } = e.target.dataset; if (!t) return;
    try { await put('/api/users/' + t, { active: Number(a) }); route(); } catch (x) { alert(x.message); }
  };
}
async function auditView() {
  const rows = await api('/api/audit');
  main.innerHTML = top('Audit log') + `<div class="card"><p style="color:var(--muted)">Ye log koi badal ya mita nahi sakta.</p>${table(['Kab', 'Kisne', 'Kya', 'Kis par', 'Detail'],
    rows.map(a => `<tr><td>${esc(a.at)}</td><td>${esc(a.user)}</td><td>${esc(a.action)}</td><td>${esc(a.entity)} ${esc(a.entity_id)}</td><td style="max-width:420px;word-break:break-word;font-size:12px">${esc(a.detail)}</td></tr>`))}</div>`;
}

// ---------------- AI munim ----------------
async function aiView() {
  main.innerHTML = top('AI munim') + `<div class="card"><p style="color:var(--muted);margin-top:0">Hinglish mein likho. AI sirf draft banata hai; hisaab app karta hai aur save aap Confirm se karte ho.<br>
    Jaise: "Ramesh ne 20 hazaar UPI se diye" · "Sunita ji ke liye 15 gram 22K haar ki quotation, making 600 per gram" · "aaj kitni sale hui" · "Ramesh ka kitna baaki hai"</p>
    <div class="chat" id="chat"></div>
    <form id="af" class="row" style="margin-top:12px"><div><label for="at" class="sr">Likho</label><input id="at" name="text" required autocomplete="off" placeholder="Yahan likho…"></div><button class="btn primary" style="flex:0 0 auto">Bhejo</button></form></div>`;
  const chat = document.getElementById('chat');
  const say = (html, who) => { const d = document.createElement('div'); d.className = 'bubble ' + who; d.innerHTML = html; chat.append(d); return d; };
  document.getElementById('af').onsubmit = async e => {
    e.preventDefault(); const text = e.target.text.value; e.target.reset(); say(esc(text), 'me');
    const wait = say('…', 'ai');
    try {
      const r = await post('/api/ai', { text });
      if (r.intent === 'payment') {
        if (!r.parties.length) { wait.textContent = `"${r.party_name || ''}" naam ki party nahi mili. Pehle party jodo.`; return; }
        wait.innerHTML = `<form class="grid" style="gap:6px">Payment ka draft:<select name="party_id">${r.parties.map(p => opt(p.id, `${p.name} (${p.mobile})`)).join('')}</select>
          <input name="amount" value="${esc(r.draft.amount ?? '')}" inputmode="decimal" aria-label="Amount"><select name="mode" aria-label="Mode">${MODES.map(m => opt(m, MODE_NAME[m], r.draft.mode)).join('')}</select>
          <button class="btn primary small">Confirm karke save</button></form>`;
        wait.querySelector('form').onsubmit = async ev => {
          ev.preventDefault(); const f = form(ev.target);
          try { const x = await post('/api/payments', { ...f, party_id: Number(f.party_id), direction: 'in' }); wait.textContent = `Save ho gaya (${x.ref}). ₹${f.amount} ${MODE_NAME[f.mode]}.`; }
          catch (x) { alert(x.message); }
        };
      } else if (r.intent === 'quotation' || r.intent === 'invoice') {
        wait.innerHTML = `${r.intent === 'quotation' ? 'Quotation' : 'Bill'} ka draft: ${esc(r.draft.customer.name)} · ${esc(r.draft.line.purity)} ${esc(r.draft.line.gross)} g · making ${esc(r.draft.line.making)}/g<br><button class="btn primary small">Form kholo</button>`;
        wait.querySelector('button').onclick = () => { sessionStorage.setItem('prefill', JSON.stringify(r.draft)); location.hash = '#/new/' + r.intent; };
      } else wait.textContent = r.reply;
    } catch (x) { wait.textContent = x.message; }
  };
}

// ---------------- boot ----------------
const Clerk = await loadClerk().catch(() => null);
if (!Clerk?.user) location.href = '/';
document.getElementById('logout').onclick = () => Clerk.signOut({ redirectUrl: '/' });
document.getElementById('account').onclick = () => Clerk.openUserProfile();
ME = (await api('/api/me')).user;
document.getElementById('who').textContent = `${ME.name} · ${ME.role}`;
document.querySelectorAll('[data-o]').forEach(el => { el.hidden = !isOwner(); });
document.querySelectorAll('[data-w]').forEach(el => { el.hidden = !canWrite(); });
addEventListener('hashchange', route);
route();
