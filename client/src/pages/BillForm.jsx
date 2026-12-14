// New bill or quotation (/new/invoice, /new/quotation), or owner edits a saved one (/bills/:id/edit).
// Item lines, purana gold lines, customer, advance / rate fix, payments, a live total from the server (same calc
// as saving), a print preview, then save. A prefill can come from the advance page or stock (router state).
// A new bill is kept as a draft while typed (Draft bill page); router state { draft } opens one again.
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Top } from '../components/ui.jsx';
import InvoiceDoc, { COPIES } from '../components/InvoiceDoc.jsx';
import PartyPick from '../components/PartyPick.jsx';
import { GOLD_PURITIES, inWords } from '../utils/calc.js';
import { M, W, dmy, today, MODES, MODE_NAME, rs, STATES } from '../utils/format.js';
import { dropDraft, getDraft, hasWork, putDraft } from '../utils/drafts.js';

// S = shop settings: making / hallmark / cut defaults from Settings → "Naya bill" and "Purana gold".
const newLine = (metal, S) => ({
  metal,
  desc: '',
  purity: metal === 'gold' ? '18K' : '999', // chandi: one rate, no purity mark
  brand: '',
  huid: '',
  gross: '',
  less: '',
  makingType: 'per_g',
  making: rs(S?.newbill?.[metal === 'gold' ? 'gold_making' : 'silver_making']),
  stone: '',
  hallmark: metal === 'gold' ? rs(S?.newbill?.hallmark) : '',
  rate: '',
  pcs: 1,
});
const newOld = (metal, S) => ({
  metal,
  desc: '',
  gross: '',
  less: '',
  purity: metal === 'gold' ? '91.6' : '92.5',
  cutType: S?.oldgold?.default_cut_type || 'pct',
  cut: S?.oldgold?.default_cut ?? '2',
  rate: '',
});
const blank = S => ({
  customer: { name: '', mobile: '', address: '', gstin: '', pan: '', state_code: '' },
  b2b: false,
  discount: '', // one for the whole bill; the server splits it over the lines
  lines: [newLine('gold', S)],
  oldLines: [],
  payments: [{ mode: 'cash', amount: '' }],
  advance: null,
  due_date: '',
  note: '',
  rate_reason: '',
});
// The form's state from a saved bill: what was typed, plus the rate the bill was made at.
function fromBill(b) {
  const d = b.data;
  return {
    customer: { ...blank().customer, ...d.input.customer },
    b2b: !!d.input.customer?.gstin,
    discount: rs(d.calc.lines.reduce((s, l) => s + (l.discount || 0), 0)),
    lines: d.input.lines.map((l, i) => ({ ...newLine(l.metal), ...l, rate: d.calc.lines[i] ? rs(d.calc.lines[i].rate) : '' })),
    oldLines: (d.input.oldLines || []).map((o, i) => ({ ...newOld(o.metal), ...o, rate: d.calc.oldLines?.[i] ? rs(d.calc.oldLines[i].rate) : '' })),
    payments: d.calc.payments?.some(p => p.mode !== 'advance')
      ? d.calc.payments.filter(p => p.mode !== 'advance').map(p => ({ mode: p.mode, amount: rs(p.amount) }))
      : [{ mode: 'cash', amount: '' }],
    advance: d.input.advance || null,
    due_date: b.due_date || '',
    note: d.input.note || '',
    rate_reason: d.input.rate_reason || '',
  };
}
// The bill discount the server put on the lines (all, or one metal's).
const discOf = (p, metal) => p.lines.filter(l => !metal || l.metal_type === metal).reduce((s, l) => s + l.discount, 0);
const expired = a => !!(a.rate && a.valid_till && a.status === 'chalu' && String(a.valid_till).slice(0, 10) < today());
// The fixed rate fits a line of the same metal and purity, while there are grams left and the date has not passed.
const fits = (a, l) => a && a.rate && a.metal === l.metal && a.purity === l.purity && a.left_mg > 0 && !expired(a);

export default function BillForm() {
  const { kind: kindParam, id } = useParams();
  const { user, isOwner, canWrite } = useMe();
  const nav = useNavigate();
  const loc = useLocation();
  const [edit, setEdit] = useState(null); // the saved bill when editing
  const [kind, setKind] = useState(kindParam === 'quotation' ? 'quotation' : 'invoice');
  const [st, setSt] = useState(null);
  const [rates, setRates] = useState([]);
  const [settings, setSettings] = useState(null);
  const [advs, setAdvs] = useState([]);
  const [preview, setPreview] = useState(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPv, setShowPv] = useState(false);
  const [loadErr, setLoadErr] = useState(null);
  const seq = useRef(0);
  const draftId = useRef(null);

  // load: rates, settings, the bill (edit) or a prefill
  useEffect(() => {
    (async () => {
      const [r, s] = await Promise.all([api.get('/rates'), api.get('/settings')]);
      setRates(r.rates);
      setSettings(s);
      if (id) {
        if (!isOwner) throw new Error('Sirf owner bill badal sakta hai');
        const { bill } = await api.get('/invoices/' + id);
        setEdit(bill);
        setKind(bill.kind);
        setSt(fromBill(bill));
      } else {
        setKind(kindParam === 'quotation' ? 'quotation' : 'invoice');
        const d = loc.state?.draft && getDraft(user.id, loc.state.draft);
        draftId.current = d ? d.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        if (d) {
          setKind(d.kind);
          return setSt(d.st);
        }
        const p = loc.state?.prefill;
        const s0 = blank(s);
        if (p) {
          Object.assign(s0.customer, p.customer || {});
          s0.b2b = !!s0.customer.gstin;
          if (p.line) s0.lines = [{ ...newLine(p.line.metal, s), ...p.line }];
          if (p.advance) s0.preAdvance = p.advance.id;
        }
        setSt(s0);
      }
    })().catch(setLoadErr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, kindParam, loc.state?.draft]);

  // Every change of a new bill goes to its draft at once, so Back / closing the tab loses nothing.
  useEffect(() => {
    if (edit || id || !st || !draftId.current) return;
    if (hasWork(st)) putDraft(user.id, { id: draftId.current, kind, st });
    else if (getDraft(user.id, draftId.current)) dropDraft(user.id, draftId.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st, kind]);

  const mobile = st?.customer.mobile;
  // Advances this customer can use in this bill (invoice only). An edited bill sees its own use as still free.
  useEffect(() => {
    if (!st || kind !== 'invoice' || !/^\d{10}$/.test(mobile || '')) return setAdvs([]);
    let live = true;
    api
      .get('/advances', { status: 'sab', mobile, ...(edit ? { except: edit.id } : {}) })
      .catch(() => [])
      .then(list => {
        if (!live) return;
        const usable = list.filter(a => a.status === 'chalu' || a.id === String(st.advance?.id));
        setAdvs(usable);
        if (st.preAdvance && usable.some(a => a.id === st.preAdvance)) pickAdv(st.preAdvance, usable);
        else if (st.advance && !usable.some(a => a.id === String(st.advance.id))) pickAdv(null, usable);
      });
    return () => (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobile, kind, !!st]);

  const advOf = () => st?.advance && advs.find(a => a.id === String(st.advance.id));
  const update = fn =>
    setSt(prev => {
      const n = structuredClone(prev);
      fn(n);
      return n;
    });
  const setPath = (path, v) =>
    update(n => {
      const k = path.split('.');
      let o = n;
      while (k.length > 1) o = o[k.shift()];
      o[k[0]] = v;
    });
  // Choose an advance: money to use = what is left (the preview caps it at what the bill needs); tick the lines it fits.
  function pickAdv(advId, list = advs) {
    const a = list.find(x => x.id === String(advId));
    update(n => {
      n.preAdvance = null;
      n.advance = a ? { id: a.id, amount: rs(a.left), auto: true } : null;
      n.lines.forEach(l => (l.fixed = !!fits(a, l)));
    });
  }

  const body = (s = st) => ({
    kind,
    customer: s.b2b ? s.customer : { ...s.customer, gstin: '' }, // GSTIN only for a B2B buyer
    lines: s.lines.filter(l => l.gross),
    oldLines: s.oldLines.filter(o => o.gross),
    payments: s.payments,
    due_date: s.due_date || undefined,
    advance: kind === 'invoice' && s.advance ? { id: s.advance.id, amount: s.advance.amount } : undefined,
    note: s.note,
    rate_reason: s.rate_reason,
    discount: s.discount || '0',
    edit_id: edit?.id,
  });

  // Live total: the server works it out (same code as saving), 250 ms after the last key.
  const runPreview = async (s = st) => {
    const n = ++seq.current;
    const b = body(s);
    if (!b.lines.length) {
      setPreview(null);
      return null;
    }
    try {
      if (s.advance?.auto) {
        // use as much of the advance as the bill needs, never more than is left
        const first = await api.post('/invoices/preview', { ...b, advance: { id: s.advance.id, amount: 0 } });
        const a = advOf();
        b.advance.amount = rs(Math.min(a ? a.left : 0, Math.max(0, first.payable - first.paid))) || '0';
      }
      const p = await api.post('/invoices/preview', b);
      if (n !== seq.current) return null;
      if (s.advance?.auto && s.advance.amount !== b.advance.amount) setSt(x => ({ ...x, advance: { ...x.advance, amount: b.advance.amount } }));
      setPreview(p);
      setErr('');
      return p;
    } catch (x) {
      if (n === seq.current) {
        setPreview(null);
        setErr(x.message);
      }
      return null;
    }
  };
  useEffect(() => {
    if (!st) return;
    const t = setTimeout(() => runPreview(), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st, advs, kind]);

  if (loadErr) return <Err error={loadErr} />;
  if (!canWrite) return <p className="err">CA bill nahi bana sakta</p>;
  if (!st || !settings) return <Loader />;

  const board = (m, p) => rates.find(r => r.metal === m && r.purity === p);
  const adv = advOf();

  // An old grahak (picked from the suggestions, or found by the full mobile): fill the customer from their khata.
  const fillCustomer = p => {
    update(n => {
      Object.assign(n.customer, {
        name: p.name,
        mobile: p.mobile,
        address: p.address || '',
        gstin: p.gstin || '',
        pan: p.pan || '',
        state_code: p.state_code || '',
      });
      if (p.gstin) n.b2b = true;
    });
    setNote(p.balance > 0 ? `Dhyan do: ${p.name} ka pehle se ₹${M(p.balance)} baaki hai.` : '');
  };
  const onMobile = async v => {
    if (!/^\d{10}$/.test(v)) return;
    const ps = await api.get('/parties', { q: v }).catch(() => []);
    const p = ps.find(x => x.mobile === v);
    if (p) fillCustomer(p);
    else setNote('');
  };
  const onHuid = async (i, v) => {
    if (!/^[A-Za-z0-9]{6}$/.test(v)) return;
    try {
      const it = await api.get('/stock/huid/' + v);
      update(n => {
        Object.assign(n.lines[i], {
          metal: it.metal,
          purity: it.metal === 'silver' ? '999' : it.purity,
          desc: n.lines[i].desc || it.item,
          gross: W(it.gross_mg),
          less: it.less_mg ? W(it.less_mg) : '',
          pcs: it.pcs,
          huid: it.huid,
        });
      });
    } catch (x) {
      setErr(x.message);
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      let s = st;
      if (s.advance?.auto) {
        const p = await runPreview(s);
        if (!p) throw new Error(err || 'Bill check nahi hua');
        s = { ...s, advance: { ...s.advance, amount: rs(p.advance?.amount || 0) || '0' } };
      }
      const r = edit ? await api.put('/invoices/' + edit.id, body(s)) : await api.post('/invoices', body(s));
      if (draftId.current) dropDraft(user.id, draftId.current);
      draftId.current = null; // a late preview update must not bring the draft back
      nav('/bills/' + (r.id || edit.id));
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  };

  const inp = (path, props = {}) => {
    const v = path.split('.').reduce((o, k) => o?.[k], st);
    return <input value={v ?? ''} onChange={e => setPath(path, e.target.value)} {...props} />;
  };
  const sel = (path, opts, props = {}) => {
    const v = path.split('.').reduce((o, k) => o?.[k], st);
    return (
      <select value={v} onChange={e => setPath(path, e.target.value)} {...props}>
        {opts.map(([val, label]) => (
          <option key={val} value={val}>
            {label}
          </option>
        ))}
      </select>
    );
  };
  // preview amounts per typed line (lines without gross are skipped by the server)
  const amounts = {};
  if (preview) {
    let li = 0;
    st.lines.forEach((l, i) => {
      const c = l.gross && preview.lines[li++];
      if (c) amounts[i] = c.amount + c.discount; // before the bill discount, which shows once in Hisaab
    });
    let oi = 0;
    st.oldLines.forEach((o, i) => o.gross && (amounts['o' + i] = preview.oldLines[oi++]));
  }
  const rateChanged =
    isOwner && st.lines.some(l => l.rate && board(l.metal, l.purity) && Math.round(Number(l.rate) * 100) !== board(l.metal, l.purity).paise_per_g);

  const LineHead = ({ metal }) => (
    <tr>
      {['Gehna', metal === 'gold' ? 'Purity' : 'Kaun si chandi / brand'].map(h => (
        <th key={h}>{h}</th>
      ))}
      <th className="wide">HUID</th>
      {['Gross g', 'Stone/less g', 'Making', 'Making kitna', 'Pcs', 'Stone ₹', 'Hallmark ₹', 'Rate ₹/g'].map(h => (
        <th key={h}>{h}</th>
      ))}
      <th className="n">Amount</th>
      <th />
    </tr>
  );
  const lineRows = metal =>
    st.lines.map((l, i) =>
      l.metal !== metal ? null : (
        <tr key={i}>
          <td>{inp(`lines.${i}.desc`, { placeholder: 'Haar, payal…', 'aria-label': 'Description' })}</td>
          <td>
            {metal === 'silver' ? (
              inp(`lines.${i}.brand`, { maxLength: 40, placeholder: 'jaise Sill, Kalash…', 'aria-label': 'Kaun si chandi / brand' })
            ) : (
              <select
                aria-label="Purity"
                value={l.purity}
                onChange={e =>
                  update(n => {
                    n.lines[i].purity = e.target.value;
                    n.lines[i].fixed = !!fits(adv, n.lines[i]);
                  })
                }
              >
                {GOLD_PURITIES.map(p => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            )}
          </td>
          <td className="wide">
            {inp(`lines.${i}.huid`, { maxLength: 6, placeholder: 'HUID', 'aria-label': 'HUID', onBlur: e => onHuid(i, e.target.value) })}
          </td>
          <td>{inp(`lines.${i}.gross`, { inputMode: 'decimal', placeholder: '0.000', 'aria-label': 'Gross weight' })}</td>
          <td>{inp(`lines.${i}.less`, { inputMode: 'decimal', placeholder: '0.000', 'aria-label': 'Less weight' })}</td>
          <td>
            {sel(
              `lines.${i}.makingType`,
              [
                ['per_g', '₹/g'],
                ['pct', '%'],
                ['fixed', '₹/piece'],
              ],
              { 'aria-label': 'Making type' },
            )}
          </td>
          <td>{inp(`lines.${i}.making`, { inputMode: 'decimal', 'aria-label': 'Making' })}</td>
          <td>{inp(`lines.${i}.pcs`, { inputMode: 'numeric', 'aria-label': 'Pieces', style: { width: 50 } })}</td>
          <td>{inp(`lines.${i}.stone`, { inputMode: 'decimal', 'aria-label': 'Stone ₹' })}</td>
          <td>{inp(`lines.${i}.hallmark`, { inputMode: 'decimal', 'aria-label': 'Hallmark ₹' })}</td>
          <td>
            {l.fixed && adv ? (
              <span className="fixrate">₹{M(adv.rate)}</span>
            ) : (
              inp(`lines.${i}.rate`, {
                inputMode: 'decimal',
                'aria-label': 'Rate',
                disabled: !isOwner,
                placeholder: board(metal, l.purity) ? M(board(metal, l.purity).paise_per_g) : 'rate nahi',
              })
            )}
            {(fits(adv, l) || (l.fixed && adv)) && (
              <label className="fixchk">
                <input type="checkbox" checked={!!l.fixed} onChange={e => setPath(`lines.${i}.fixed`, e.target.checked)} /> Rate fix
              </label>
            )}
          </td>
          <td className="n">{amounts[i] != null ? M(amounts[i]) : '—'}</td>
          <td>
            <button type="button" className="btn small danger" aria-label="Line hatao" onClick={() => update(n => n.lines.splice(i, 1))}>
              ×
            </button>
          </td>
        </tr>
      ),
    );

  const p = preview;
  const Sr = ({ k, v, cls = '' }) => (
    <tr className={cls}>
      <td>{k}</td>
      <td className="n">{v}</td>
    </tr>
  );
  const title = edit ? `${kind === 'invoice' ? 'Bill' : 'Quotation'} ${edit.number} badlo` : kind === 'invoice' ? 'Naya bill (tax invoice)' : 'Nayi quotation';

  return (
    <>
      <Top title={title}>
        {edit && (
          <Link className="btn" to={`/bills/${edit.id}`}>
            Rehne do
          </Link>
        )}
      </Top>
      <div className="toolbar noprint kindpick">
        {!edit && (
          <div className="toolbar" role="radiogroup" aria-label="Kya banana hai">
            {[
              ['invoice', 'Bill (tax invoice)'],
              ['quotation', 'Quotation'],
            ].map(([k, label]) => (
              <label className="pill" key={k}>
                <input type="radio" name="billkind" value={k} checked={kind === k} onChange={() => setKind(k)} />
                {label}
              </label>
            ))}
          </div>
        )}
        <div className="toolbar" role="radiogroup" aria-label="Kisko bech rahe hain">
          {[
            [false, 'Customer'],
            [true, 'B2B buyer (GST wala)'],
          ].map(([v, label]) => (
            <label className="pill" key={label}>
              <input type="radio" name="buyer" checked={!!st.b2b === v} onChange={() => setPath('b2b', v)} />
              {label}
            </label>
          ))}
        </div>
        <label className="pill" style={{ maxWidth: '100%' }}>
          State
          <select
            aria-label="Grahak ka state"
            value={st.customer.state_code || settings.shop.state_code}
            onChange={e => setPath('customer.state_code', e.target.value === settings.shop.state_code ? '' : e.target.value)}
            style={{ width: 'auto', minWidth: 0, flex: '1 1 auto', minHeight: 0, padding: '2px 6px' }}
          >
            {STATES.map(([c, n]) => (
              <option key={c} value={c}>
                {n} ({c})
              </option>
            ))}
          </select>
        </label>
        {!edit && hasWork(st) && <span className="muted">Adhura bill apne aap Draft bill mein rakha ja raha hai.</span>}
      </div>
      {edit && (
        <p className="card noprint">
          Number aur tareekh ({dmy(edit.date)}) wahi rahenge. Rate wahi bhare hain jo bill mein the. Save karte hi payment, khata aur stock naye bill ke hisaab
          se ho jayenge.
        </p>
      )}
      <div className="grid bill-grid">
        <div>
          <div className="card">
            <h2>Customer</h2>
            <div className="grid g3">
              <div>
                <label htmlFor="c-name">Naam</label>
                {inp('customer.name', { id: 'c-name' })}
              </div>
              <div>
                <label htmlFor="c-mobile">Mobile</label>
                {inp('customer.mobile', { id: 'c-mobile', inputMode: 'numeric', maxLength: 10, onBlur: e => onMobile(e.target.value) })}
              </div>
              <PartyPick name={st.customer.name} mobile={st.customer.mobile} onPick={fillCustomer} />
              <div>
                <label htmlFor="c-address">Pata</label>
                {inp('customer.address', { id: 'c-address' })}
              </div>
              {st.b2b && (
                <div>
                  <label htmlFor="c-gstin">GSTIN (B2B buyer)</label>
                  {inp('customer.gstin', { id: 'c-gstin', maxLength: 15 })}
                </div>
              )}
              <div>
                <label htmlFor="c-pan">
                  PAN ({settings.rules.pan_basis === 'bill' ? 'bill' : 'cash'} ₹{M(settings.rules.pan_limit)} se upar)
                </label>
                {inp('customer.pan', { id: 'c-pan', maxLength: 10 })}
              </div>
            </div>
            <p style={{ margin: '8px 0 0', color: 'var(--muted)', fontSize: 13 }}>
              Naye gehne par wastage nahi lagta (sirf making, stone, hallmark). Wastage/cut sirf purane gold par. Udhaar ke liye naam + mobile zaroori. Purana
              grahak naam ya mobile likhte hi neeche dikhega.
            </p>
            {note && <p className="err">{note}</p>}
            {kind === 'invoice' && advs.length > 0 && !st.advance && (
              <p className="err">Is grahak ka advance pada hai: neeche "Advance / rate fix" mein chuno.</p>
            )}
          </div>
          {['gold', 'silver'].map(metal => (
            <div className="card" key={metal}>
              <h2>
                <span className={`tag ${metal}`}>{metal === 'gold' ? 'Gold' : 'Chandi'}</span> gehne
              </h2>
              <div className="scroll">
                <table className="lines">
                  <thead>
                    <LineHead metal={metal} />
                  </thead>
                  <tbody>{lineRows(metal)}</tbody>
                </table>
              </div>
              <button type="button" className="btn small" onClick={() => update(n => n.lines.push(newLine(metal, settings)))}>
                + {metal === 'gold' ? 'Gold' : 'Chandi'} line
              </button>
            </div>
          ))}
          <div className="card">
            <h2>Purana gold / chandi (exchange, minus)</h2>
            {st.oldLines.length > 0 && (
              <div className="scroll">
                <table className="lines">
                  <thead>
                    <tr>
                      {['Metal', 'Gehna', 'Gross g', 'Less g', 'Purity %', 'Wastage/cut', 'Kitna', 'Rate (24K/999)'].map(h => (
                        <th key={h}>{h}</th>
                      ))}
                      <th className="n">Fine g</th>
                      <th className="n">Value</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {st.oldLines.map((o, i) => (
                      <tr key={i}>
                        <td>
                          {sel(
                            `oldLines.${i}.metal`,
                            [
                              ['gold', 'Gold'],
                              ['silver', 'Chandi'],
                            ],
                            { 'aria-label': 'Metal' },
                          )}
                        </td>
                        <td>{inp(`oldLines.${i}.desc`, { 'aria-label': 'Description' })}</td>
                        <td>{inp(`oldLines.${i}.gross`, { inputMode: 'decimal', 'aria-label': 'Gross' })}</td>
                        <td>{inp(`oldLines.${i}.less`, { inputMode: 'decimal', 'aria-label': 'Less' })}</td>
                        <td>{inp(`oldLines.${i}.purity`, { inputMode: 'decimal', 'aria-label': 'Purity %' })}</td>
                        <td>
                          {sel(
                            `oldLines.${i}.cutType`,
                            [
                              ['pct', '% wastage'],
                              ['g', 'gram wastage'],
                            ],
                            { 'aria-label': 'Cut type' },
                          )}
                        </td>
                        <td>{inp(`oldLines.${i}.cut`, { inputMode: 'decimal', 'aria-label': 'Cut' })}</td>
                        <td>{inp(`oldLines.${i}.rate`, { inputMode: 'decimal', 'aria-label': 'Rate', disabled: !isOwner, placeholder: 'board' })}</td>
                        <td className="n">{amounts['o' + i] ? W(amounts['o' + i].fine_mg) : '—'}</td>
                        <td className="n">{amounts['o' + i] ? M(amounts['o' + i].value) : '—'}</td>
                        <td>
                          <button type="button" className="btn small danger" aria-label="Line hatao" onClick={() => update(n => n.oldLines.splice(i, 1))}>
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <button type="button" className="btn small" onClick={() => update(n => n.oldLines.push(newOld('gold', settings)))}>
              + Purana gold/chandi
            </button>
          </div>
          {kind === 'invoice' && (advs.length > 0 || st.advance) && (
            <div className="card advcard">
              <h2>Advance / rate fix</h2>
              <div className="row">
                <div>
                  <label htmlFor="adv-id">Grahak ka advance</label>
                  <select id="adv-id" value={st.advance?.id || ''} onChange={e => pickAdv(e.target.value)}>
                    <option value="">Advance mat lagao</option>
                    {advs.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.number} · bacha ₹{M(a.left)}
                        {a.rate ? ` · ${a.purity} ₹${M(a.rate)}/g · ${W(a.left_mg)} g${expired(a) ? ' (rate fix ki tareekh nikli)' : ''}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                {st.advance && (
                  <div>
                    <label htmlFor="adv-amt">Bill mein kitna ₹ lagana hai</label>
                    <input
                      id="adv-amt"
                      inputMode="decimal"
                      value={st.advance.amount}
                      onChange={e => update(n => Object.assign(n.advance, { amount: e.target.value, auto: false }))}
                    />
                  </div>
                )}
              </div>
              <p className="muted" style={{ margin: '8px 0 0' }}>
                {adv?.rate
                  ? `Jis line par "Rate fix" tick hai us par ₹${M(adv.rate)}/g lagega (${W(adv.left_mg)} g tak). Zyada weight ho to line do mein todo.`
                  : 'Advance ka paisa bill mein jud jayega; baaki paisa niche payment mein.'}
              </p>
            </div>
          )}
          {kind === 'invoice' && (
            <div className="card">
              <h2>Payment</h2>
              {st.payments.map((pm, i) => (
                <div className="row" style={{ marginBottom: 6 }} key={i}>
                  {sel(
                    `payments.${i}.mode`,
                    MODES.map(m => [m, MODE_NAME[m]]),
                    { 'aria-label': 'Mode' },
                  )}
                  {inp(`payments.${i}.amount`, { inputMode: 'decimal', placeholder: '₹', 'aria-label': 'Amount' })}
                  <button
                    type="button"
                    className="btn small danger"
                    style={{ flex: '0 0 auto' }}
                    aria-label="Hatao"
                    onClick={() => update(n => n.payments.splice(i, 1))}
                  >
                    ×
                  </button>
                </div>
              ))}
              <button type="button" className="btn small" onClick={() => update(n => n.payments.push({ mode: 'upi', amount: '' }))}>
                + Mode
              </button>
              <div className="row" style={{ marginTop: 10 }}>
                <div>
                  <label htmlFor="due">Udhaar ki due date (khaali = settings wale din)</label>
                  {inp('due_date', { id: 'due', type: 'date' })}
                </div>
              </div>
            </div>
          )}
          <div className="card">
            <div className="grid g2">
              <div>
                <label htmlFor="b-note">Note (bill par chhapega)</label>
                {inp('note', { id: 'b-note', maxLength: 500 })}
              </div>
              {rateChanged && (
                <div>
                  <label htmlFor="b-rr">Rate board se alag rate ka kaaran</label>
                  {inp('rate_reason', { id: 'b-rr' })}
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="card sumcard">
          <h2>Hisaab</h2>
          <label htmlFor="b-disc">Discount ₹ (poore bill par)</label>
          {inp('discount', { id: 'b-disc', inputMode: 'decimal', placeholder: '0' })}
          {p ? (
            <table className="sumbox">
              <tbody>
                <Sr k="Gold" v={M(p.goldSubtotal + discOf(p, 'gold'))} />
                <Sr k="Chandi" v={M(p.silverSubtotal + discOf(p, 'silver'))} />
                {discOf(p) > 0 && <Sr k="Discount (−)" v={M(discOf(p))} />}
                <Sr k="Taxable" v={M(p.taxable)} />
                {p.igst ? (
                  <Sr k="IGST 3%" v={M(p.igst)} />
                ) : (
                  <>
                    <Sr k="CGST 1.5%" v={M(p.cgst)} />
                    <Sr k="SGST 1.5%" v={M(p.sgst)} />
                  </>
                )}
                <Sr k="Round off" v={(p.roundOff >= 0 ? '+' : '') + M(p.roundOff)} />
                <Sr k="Total" v={'₹' + M(p.total)} cls="big" />
                {p.oldValue > 0 && (
                  <>
                    <Sr k="Purana gold (−)" v={M(p.oldValue)} />
                    <Sr k="Dena hai" v={'₹' + M(p.payable)} cls="big" />
                  </>
                )}
                {p.advance?.amount > 0 && <Sr k={`Advance se (${p.advance.number})`} v={M(p.advance.amount)} />}
                {p.advance?.fixedMg > 0 && <Sr k="Rate fix gram" v={W(p.advance.fixedMg)} />}
                {kind === 'invoice' && (
                  <>
                    <Sr k={p.advance?.amount ? 'Abhi mila' : 'Mila'} v={M(p.paid - (p.advance?.amount || 0))} />
                    <Sr k="Udhaar" v={<b style={{ color: p.udhaar ? 'var(--accent)' : 'inherit' }}>₹{M(p.udhaar)}</b>} />
                  </>
                )}
              </tbody>
            </table>
          ) : (
            <p style={{ color: 'var(--muted)' }}>Weight bharo…</p>
          )}
          <p className="err" role="alert">
            {err}
          </p>
          <button
            type="button"
            className="btn"
            style={{ width: '100%', marginBottom: 8 }}
            onClick={async () => {
              const x = await runPreview();
              if (x) setShowPv(true);
              else setErr(e => e || 'Pehle gehne ka weight bharo');
            }}
          >
            {kind === 'invoice' ? 'Invoice' : 'Quotation'} preview dekho
          </button>
          <button className="btn primary" style={{ width: '100%' }} disabled={busy} onClick={save}>
            {busy ? '…' : edit ? 'Badlav save karo' : kind === 'invoice' ? 'Save aur print' : 'Quotation save karo'}
          </button>
        </div>
      </div>
      {showPv && p && (
        <PreviewOverlay
          onClose={() => setShowPv(false)}
          onSave={() => {
            setShowPv(false);
            save();
          }}
        >
          <InvoiceDoc
            b={{
              kind,
              number: edit ? edit.number : '(save par milega)',
              date: edit ? edit.date : today(),
              staff: user.name,
              status: 'active',
              valid_days: settings.bill.quotation_valid_days,
              customer_name: st.customer.name,
              mobile: st.customer.mobile,
              address: st.customer.address,
              gstin: st.customer.gstin.toUpperCase(),
              pan: st.customer.pan.toUpperCase(),
              state_code: st.customer.state_code || (st.customer.gstin ? st.customer.gstin.slice(0, 2) : ''),
              data: { calc: p, input: { note: st.note } },
              taxable: p.taxable,
              cgst: p.cgst,
              sgst: p.sgst,
              igst: p.igst,
              round_off: p.roundOff,
              total: p.total,
              old_value: p.oldValue,
              payable: p.payable,
            }}
            payments={kind === 'invoice' ? p.payments.map(x => ({ ...x, date: today() })) : []}
            open={kind === 'invoice' ? p.udhaar : p.payable}
            words={inWords(p.total)}
            s={settings}
            copy={kind === 'invoice' ? COPIES[0] : ''}
          />
        </PreviewOverlay>
      )}
    </>
  );
}

// Unsaved bill shown exactly as it will print; number and date fill in on save.
function PreviewOverlay({ children, onClose, onSave }) {
  const closeBtn = useRef(null);
  useEffect(() => {
    document.body.classList.add('has-overlay');
    closeBtn.current?.focus();
    return () => document.body.classList.remove('has-overlay');
  }, []);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Invoice preview" onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="overlay-bar noprint">
        <b>Preview · abhi save nahi hua</b>
        <span className="toolbar">
          <button className="btn" ref={closeBtn} onClick={onClose}>
            ← Wapas, badlo
          </button>
          <button className="btn primary" onClick={onSave}>
            Theek hai, save karo
          </button>
        </span>
      </div>
      <div className="overlay-body">
        <div className="stamp soft preview-stamp">PREVIEW</div>
        {children}
      </div>
    </div>
  );
}
