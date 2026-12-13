// Grahak profile: who, how much, the actions (jama, bill, advance, WhatsApp, vaada, notes), then tabs:
// khule bill, sab bill, jama / payment, khata statement, advance / rate fix, diary.
// Used on its own page (/parties/:id) and from the udhaar register (/udhaar/:id).
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useSettings, udhaarChanged } from '../hooks/useSettings.js';
import { Err, Loader, Table, WaButton, sureDelete } from './ui.jsx';
import DocHeader from './DocHeader.jsx';
import { NEXT, RemindButton, vaadaText, UdhaarAddForm } from './udhaar.jsx';
import { UdhaarDoc } from './Receipt.jsx';
import { usePrintMode } from '../hooks/usePrintMode.js';
import { AdvTag, AdvLeft, advFix } from './advance.jsx';
import { M, W, dmy, today, initials, formData, MODES, MODE_NAME, rs, toPaise } from '../utils/format.js';

export const PARTY_KIND = { customer: 'Grahak', party: 'Party (vyapari)', karigar: 'Karigar' };
const PTABS = { open: 'Khule bill', bills: 'Sab bill', jama: 'Jama / payment', khata: 'Khata', adv: 'Advance / rate fix', diary: 'Diary' };
const JAMA_KIND = { payment: 'Khata jama', bill_paid: 'Bill ke saath', advance: 'Advance' };
const BILL_STATUS = { cancelled: ['Cancel', 'bad'], returned: ['Wapsi', 'bad'], converted: ['Invoice bani', 'ok'] };

export default function Profile({ id, openJama = false, backTo }) {
  const { isOwner, canWrite } = useMe();
  const S = useSettings();
  const nav = useNavigate();
  const { data, error, reload } = useLoad(
    () =>
      Promise.all([
        api.get('/parties/' + id),
        api.get('/udhaar', { party: id }),
        api.get(`/udhaar/${id}/followups`),
        api.get('/payments', { party: id, source: 'khata', limit: 500 }),
      ]),
    [id],
  );
  const [tab, setTab] = useState(null);
  const [box, setBox] = useState(openJama ? { kind: 'jama' } : null);
  const [msg, setMsg] = useState('');
  const [range, setRange] = useState({ from: '', to: '' }); // statement period; empty = whole khata
  const { thermal, setThermal } = usePrintMode();
  useEffect(() => setMsg(''), [id]);
  if (error) return <Err error={error} />;
  if (!data || !S) return <Loader />;
  const [d, ud, diary, pays] = data;
  const p = d.party,
    u = ud.find(x => x.id === p.id);
  const net = d.balance,
    openTotal = d.openBills.reduce((s, b) => s + b.open_amount, 0);
  // Statement period: rows inside the range; opening = running balance just before it.
  const shown = d.ledger.filter(l => (!range.from || l.date >= range.from) && (!range.to || l.date <= range.to));
  const opening = range.from ? d.ledger.filter(l => l.date < range.from).at(-1)?.balance || 0 : 0;
  const overdueBills = d.openBills.filter(b => b.due_date && String(b.due_date).slice(0, 10) < today());
  const chalu = d.advances.filter(a => a.status === 'chalu'),
    advMoney = chalu.reduce((s, a) => s + a.left, 0),
    advMg = chalu.reduce((s, a) => s + a.left_mg, 0);
  const money = d.ledger.filter(l => JAMA_KIND[l.ref_type] && (l.credit || (l.ref_type !== 'bill_paid' && l.debit)));
  const last = [...money].reverse().find(l => l.credit > 0);
  const advByNo = Object.fromEntries(d.advances.map(a => [a.number, a.id]));
  const counts = { open: d.openBills.length, bills: d.bills.length, jama: money.length, adv: d.advances.length, diary: diary.length };
  const curTab = tab || (d.openBills.length ? 'open' : 'jama');
  const [netLabel, netCls] = net > 0 ? ['Lena hai (kul baaki)', 'due'] : net < 0 ? ['Dukaan par jama (advance)', 'plus'] : ['Hisaab barabar', ''];
  const done = async text => {
    setBox(null);
    await reload();
    udhaarChanged();
    setMsg(text);
  };
  const payOf = l => pays.find(x => x.id === String(l.payment_id));
  const delPay = async l => {
    const word = sureDelete(`Payment ${l.ref_no} (₹${M(l.credit || l.debit)})`);
    if (!word) return;
    try {
      await api.del('/payments/' + l.payment_id, word);
      await done('Payment hata diya');
    } catch (x) {
      alert(x.message);
    }
  };
  const delOpening = async b => {
    const word = sureDelete(`Udhaar ${b.number} (₹${M(b.udhaar)})`);
    if (!word) return;
    try {
      await api.del('/udhaar/entry/' + b.id, word);
      await done('Udhaar entry hata di');
    } catch (x) {
      alert(x.message);
    }
  };
  const delParty = async () => {
    const word = sureDelete(`Grahak ${p.name} (${p.mobile})`);
    if (!word) return;
    try {
      await api.del('/parties/' + p.id, word);
      udhaarChanged();
      nav(backTo || '/parties');
    } catch (x) {
      alert(x.message);
    }
  };
  const archive = async on => {
    try {
      await api.patch('/parties/' + p.id, { archived: on });
      await done(on ? 'Party archive ho gayi (list mein "Archive ki hui" se milegi)' : 'Party wapas chalu');
    } catch (x) {
      alert(x.message);
    }
  };
  const Kpi = ({ label, value, small, cls = '' }) => (
    <div className={`kpi ${cls}`}>
      <span>{label}</span>
      <b>{value}</b>
      <small>{small}</small>
    </div>
  );
  const refLink = l =>
    l.invoice_id ? (
      <Link to={`/bills/${l.invoice_id}`}>{l.ref_no}</Link>
    ) : l.ref_type === 'advance' && advByNo[l.ref_no] ? (
      <Link to={`/advances/${advByNo[l.ref_no]}`}>{l.ref_no}</Link>
    ) : (
      l.ref_no
    );

  return (
    <>
      <div className="card prof-head noprint">
        <div className="who">
          <span className="avatar" aria-hidden="true">
            {initials(p.name)}
          </span>
          <div>
            <h2 className="pname">
              {p.name} {p.archived && <span className="tag">archive</span>}
            </h2>
            <div className="muted">
              <a href={`tel:${p.mobile}`}>{p.mobile}</a>
              {p.address && ' · ' + p.address}
              {p.gstin && ' · GSTIN ' + p.gstin}
            </div>
            <div className="tags">
              {d.aging.overdue && <span className="tag bad">Overdue</span>}
              {u && NEXT[u.next][0] && <span className={`tag ${NEXT[u.next][1]}`}> {NEXT[u.next][0]}</span>}
              {u?.promise && u.next !== 'ok' && <span className="tag"> Vaada {vaadaText(u)}</span>}
            </div>
          </div>
        </div>
        <div className={`bal ${netCls}`}>
          <span>{netLabel}</span>
          <b>₹{M(Math.abs(net))}</b>
        </div>
        <div className="acts toolbar">
          {canWrite && (
            <>
              <button className="btn primary" onClick={() => setBox({ kind: 'jama' })}>
                Jama karo
              </button>
              <button
                className="btn"
                onClick={() =>
                  nav('/new/invoice', {
                    state: {
                      prefill: { customer: { name: p.name, mobile: p.mobile, address: p.address, gstin: p.gstin, pan: p.pan, state_code: p.state_code } },
                    },
                  })
                }
              >
                + Naya bill
              </button>
              <button className="btn" onClick={() => nav('/advances/new', { state: { prefill: { name: p.name, mobile: p.mobile, address: p.address } } })}>
                + Advance / rate fix
              </button>
              <button className="btn" onClick={() => setBox({ kind: 'udhaar' })}>
                + Udhaar jodo
              </button>
            </>
          )}
          {u && u.balance > 0 ? (
            <RemindButton u={u} S={S} canWrite={canWrite} label="WhatsApp yaad" onSent={reload} />
          ) : (
            <WaButton mobile={p.mobile} text={`${S.shop.name}: Namaste ${p.name} ji`} />
          )}
          {canWrite && (
            <button className="btn" onClick={() => setTab('diary')}>
              Vaada / note
            </button>
          )}
          <button
            className="btn"
            onClick={() => {
              setTab('khata');
              setTimeout(() => print(), 50);
            }}
          >
            Statement print
          </button>
          {d.openBills.length > 0 &&
            [
              [false, 'Udhaar print'],
              [true, 'Udhaar 80mm'],
            ].map(([th, label]) => (
              <button
                key={label}
                className="btn"
                onClick={() => {
                  setTab('open');
                  setThermal(th);
                  addEventListener('afterprint', () => setThermal(false), { once: true });
                  setTimeout(() => print(), 80);
                }}
              >
                {label}
              </button>
            ))}
          {canWrite && (
            <button className="btn" onClick={() => setBox({ kind: 'notes' })}>
              Notes
            </button>
          )}
          {isOwner && (
            <>
              <button className="btn" onClick={() => setBox({ kind: 'edit' })}>
                Badlo
              </button>
              <button className="btn" onClick={() => archive(!p.archived)}>
                {p.archived ? 'Archive se nikalo' : 'Archive'}
              </button>
              <button className="btn danger" onClick={delParty}>
                Delete
              </button>
            </>
          )}
        </div>
        {p.notes && <p className="muted pnotes">Note: {p.notes}</p>}
      </div>
      {msg && (
        <p role="status" className="msg-ok noprint">
          {msg}
        </p>
      )}
      <div className="noprint">
        {box?.kind === 'jama' && <JamaForm p={p} d={d} net={net} billId={box.bill} onDone={done} onClose={() => setBox(null)} />}
        {box?.kind === 'udhaar' && <UdhaarAddForm party={p} onDone={() => done('Udhaar jud gaya')} onClose={() => setBox(null)} />}
        {box?.kind === 'pay' && <PayEdit l={box.l} pay={payOf(box.l)} d={d} onDone={done} onClose={() => setBox(null)} />}
        {box?.kind === 'edit' && (
          <SmallForm
            title="Grahak badlo"
            onClose={() => setBox(null)}
            onSave={async f => (await api.patch('/parties/' + p.id, f), done('Grahak ki jaankari badal di'))}
            note="Purane bill par jo naam chhapa hai wo nahi badlega; khata aur naye bill naye naam se."
          >
            <div className="grid g3">
              {[
                ['name', 'Naam'],
                ['mobile', 'Mobile'],
                ['address', 'Pata'],
                ['village', 'Gaon'],
                ['gstin', 'GSTIN'],
                ['pan', 'PAN'],
                ['state_code', 'State code'],
              ].map(([k, l]) => (
                <div key={k}>
                  <label htmlFor={`pe-${k}`}>{l}</label>
                  <input id={`pe-${k}`} name={k} defaultValue={p[k]} />
                </div>
              ))}
              <div>
                <label htmlFor="pe-kind">Type</label>
                <select id="pe-kind" name="kind" defaultValue={p.kind || 'customer'}>
                  {Object.entries(PARTY_KIND).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </SmallForm>
        )}
        {box?.kind === 'notes' && (
          <SmallForm
            title="Grahak ke baare mein note"
            onClose={() => setBox(null)}
            onSave={async f => (await api.patch('/parties/' + p.id, f), done('Note save ho gaya'))}
          >
            <textarea name="notes" rows={3} maxLength={1000} defaultValue={p.notes} aria-label="Note" />
          </SmallForm>
        )}
      </div>
      <div className="grid g4 pk noprint">
        <Kpi
          label="Khule bill ka udhaar"
          value={'₹' + M(openTotal)}
          small={`${d.openBills.length} bill${net > openTotal ? ` · purana baaki ₹${M(net - openTotal)}` : ''}`}
          cls={openTotal ? 'dark' : ''}
        />
        <Kpi
          label="Kitna purana"
          value={net > 0 ? `${u?.oldestDays ?? 0} din` : '—'}
          small={
            overdueBills.length
              ? `${overdueBills.length} bill overdue · ₹${M(overdueBills.reduce((s, b) => s + b.open_amount, 0))}`
              : d.aging.overdue
                ? 'due date nikal gayi'
                : 'overdue nahi'
          }
        />
        <Kpi
          label="Aakhri jama"
          value={last ? '₹' + M(last.credit) : '—'}
          small={last ? `${dmy(last.date)} · ${JAMA_KIND[last.ref_type]}` : 'abhi kuch nahi'}
        />
        <Kpi label="Advance bacha" value={'₹' + M(advMoney)} small={advMg ? `${W(advMg)} g rate fix` : `${chalu.length} chalu advance`} />
      </div>
      <div className="ptabs noprint" role="tablist" aria-label="Grahak ki jaankari">
        {Object.entries(PTABS).map(([k, l]) => (
          <button type="button" role="tab" className="ptab" key={k} aria-selected={k === curTab} onClick={() => setTab(k)}>
            {l}
            {counts[k] != null && <b> {counts[k]}</b>}
          </button>
        ))}
      </div>
      <div className={`ppanel ${curTab === 'diary' ? '' : 'card'}`} role="tabpanel">
        {curTab === 'open' && (
          <div className="print-only">
            <UdhaarDoc p={p} items={d.openBills} net={net} s={S} thermal={thermal} />
          </div>
        )}
        {curTab === 'open' && (
          <div className="noprint">
            <Table cols={['Bill', 'Date', 'Due', 'Udhaar', 'Abhi baaki', '']} num={[3, 4]} empty="Koi khula bill nahi">
              {d.openBills.map(b => (
                <tr key={b.id}>
                  <td>
                    {b.kind === 'opening' ? (
                      <>
                        {b.number} <span className="tag">purana udhaar</span>
                        {b.note && <div className="muted">{b.note}</div>}
                      </>
                    ) : (
                      <Link to={`/bills/${b.id}`}>{b.number}</Link>
                    )}
                  </td>
                  <td>{dmy(b.date)}</td>
                  <td>
                    {dmy(b.due_date)}
                    {b.due_date && String(b.due_date).slice(0, 10) < today() && <span className="tag bad"> Overdue</span>}
                  </td>
                  <td className="n">{M(b.udhaar)}</td>
                  <td className="n">
                    <b>{M(b.open_amount)}</b>
                  </td>
                  <td>
                    <span className="toolbar">
                      {canWrite && (
                        <button className="btn small primary" onClick={() => setBox({ kind: 'jama', bill: b.id })}>
                          Is par jama
                        </button>
                      )}
                      {isOwner && b.kind === 'opening' && b.open_amount === b.udhaar && (
                        <button className="btn small danger" onClick={() => delOpening(b)}>
                          Hatao
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </Table>
          </div>
        )}
        {curTab === 'bills' && (
          <Table cols={['Bill / quotation', 'Date', 'Total', 'Udhaar', 'Haalat']} num={[2, 3]} empty="Abhi koi bill nahi">
            {d.bills.map(b => (
              <tr key={b.id}>
                <td>
                  <Link to={`/bills/${b.id}`}>{b.number}</Link>
                  {b.kind === 'quotation' && <span className="tag"> quotation</span>}
                </td>
                <td>{dmy(b.date)}</td>
                <td className="n">{M(b.total)}</td>
                <td className="n">{b.udhaar ? M(b.udhaar) : ''}</td>
                <td>{BILL_STATUS[b.status] && <span className={`tag ${BILL_STATUS[b.status][1]}`}>{BILL_STATUS[b.status][0]}</span>}</td>
              </tr>
            ))}
          </Table>
        )}
        {curTab === 'jama' && (
          <Table cols={['Date', 'Kya', 'Ref', 'Mode / note', 'Aaya ₹', 'Gaya ₹', '']} num={[4, 5]} empty="Abhi koi paisa nahi aaya">
            {[...money].reverse().map(l => (
              <tr key={l.id}>
                <td>{dmy(l.date)}</td>
                <td>{JAMA_KIND[l.ref_type]}</td>
                <td>{refLink(l)}</td>
                <td>{l.note}</td>
                <td className="n">{l.credit ? M(l.credit) : ''}</td>
                <td className="n">{l.debit ? M(l.debit) : ''}</td>
                <td>
                  {l.ref_type === 'payment' && l.payment_id && isOwner && (
                    <span className="toolbar">
                      <button className="btn small" onClick={() => setBox({ kind: 'pay', l })}>
                        Badlo
                      </button>
                      <button className="btn small danger" onClick={() => delPay(l)}>
                        Hatao
                      </button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
        {curTab === 'khata' && (
          <div className="row noprint" style={{ marginBottom: 8 }}>
            {[
              ['from', 'Se'],
              ['to', 'Tak'],
            ].map(([k, t]) => (
              <div key={k}>
                <label htmlFor={`st-${k}`}>{t}</label>
                <input id={`st-${k}`} type="date" value={range[k]} onChange={e => setRange(r => ({ ...r, [k]: e.target.value }))} />
              </div>
            ))}
            {(range.from || range.to) && (
              <button className="btn small" style={{ flex: '0 0 auto', alignSelf: 'end' }} onClick={() => setRange({ from: '', to: '' })}>
                Poora khata
              </button>
            )}
          </div>
        )}
        {curTab === 'khata' && (
          <div className="doc inv">
            <DocHeader
              s={S}
              title="Party Statement"
              pairs={[
                ['Date', dmy(today())],
                ...(range.from || range.to ? [['Period', `${range.from ? dmy(range.from) : 'shuru'} – ${range.to ? dmy(range.to) : 'aaj'}`]] : []),
                [net >= 0 ? 'Baaki (lena)' : 'Dukaan ko dena', '₹ ' + M(Math.abs(net))],
              ]}
            />
            <div className="box cols bill-to">
              <div>
                <span className="lbl">Party</span>
                <div className="cust">{p.name}</div>
                <div>{[p.mobile, p.address, p.gstin && 'GSTIN ' + p.gstin].filter(Boolean).join(' · ')}</div>
              </div>
              <div>
                {d.aging.overdue && (
                  <>
                    <span className="tag bad">Overdue</span>
                    <br />
                  </>
                )}
                Kitna purana:{' '}
                {Object.entries(d.aging.buckets)
                  .filter(([, v]) => v)
                  .map(([k, v]) => `${k} din ₹${M(v)}`)
                  .join(' · ') || '—'}
              </div>
            </div>
            <div className="box" style={{ padding: '8px 12px' }}>
              <Table cols={['Date', 'Type', 'Ref', 'Note', 'Debit (lena)', 'Credit (jama)', 'Balance']} num={[4, 5, 6]}>
                {range.from && (
                  <tr>
                    <td>{dmy(range.from)}</td>
                    <td colSpan={5}>Opening balance (pichhla baaki)</td>
                    <td className="n">{M(opening)}</td>
                  </tr>
                )}
                {shown.map(l => (
                  <tr key={l.id}>
                    <td>{dmy(l.date)}</td>
                    <td>{l.ref_type}</td>
                    <td>{refLink(l)}</td>
                    <td>{l.note}</td>
                    <td className="n">{l.debit ? M(l.debit) : ''}</td>
                    <td className="n">{l.credit ? M(l.credit) : ''}</td>
                    <td className="n">{M(l.balance)}</td>
                  </tr>
                ))}
              </Table>
            </div>
          </div>
        )}
        {curTab === 'adv' && (
          <>
            {canWrite && (
              <p>
                <button
                  className="btn small"
                  onClick={() => nav('/advances/new', { state: { prefill: { name: p.name, mobile: p.mobile, address: p.address } } })}
                >
                  + Naya advance / rate fix
                </button>
              </p>
            )}
            <Table cols={['Advance', 'Date', 'Rakam', 'Rate fix', 'Bacha', 'Kab tak', 'Haalat']} num={[2, 4]} empty="Koi advance nahi">
              {d.advances.map(a => (
                <tr key={a.id}>
                  <td>
                    <Link to={`/advances/${a.id}`}>{a.number}</Link>
                  </td>
                  <td>{dmy(a.date)}</td>
                  <td className="n">{M(a.amount)}</td>
                  <td>{advFix(a)}</td>
                  <td className="n">
                    <AdvLeft a={a} />
                  </td>
                  <td>{dmy(a.valid_till) || '—'}</td>
                  <td>
                    <AdvTag a={a} />
                  </td>
                </tr>
              ))}
            </Table>
          </>
        )}
        {curTab === 'diary' && <Diary partyId={p.id} u={u} list={diary} canWrite={canWrite} onSaved={() => done('Diary mein likh liya')} />}
      </div>
    </>
  );
}

function SmallForm({ title, children, note, onSave, onClose }) {
  const [err, setErr] = useState('');
  return (
    <form
      className="card"
      onSubmit={async e => {
        e.preventDefault();
        try {
          await onSave(formData(e.currentTarget));
        } catch (x) {
          setErr(x.message);
        }
      }}
    >
      <h2>{title}</h2>
      {children}
      {note && <p className="muted">{note}</p>}
      <button className="btn primary">Save</button>{' '}
      <button type="button" className="btn" onClick={onClose}>
        Rehne do
      </button>{' '}
      <span className="err">{err}</span>
    </form>
  );
}

// Jama (or money given by the shop). Where the money goes: oldest bills first (auto), one bill, or split by hand.
function JamaForm({ p, d, net, billId = '', onDone, onClose }) {
  const [dir, setDir] = useState('in');
  const [how, setHow] = useState(billId ? 'one' : 'auto');
  const [bill, setBill] = useState(billId ? String(billId) : d.openBills[0]?.id || '');
  const [amount, setAmount] = useState('');
  const [split, setSplit] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const due = how === 'one' ? d.openBills.find(x => x.id === bill)?.open_amount || 0 : Math.max(net, 0);
  const splitSum = Object.values(split).reduce((s, v) => s + toPaise(v || 0), 0);
  const submit = async e => {
    e.preventDefault();
    const f = formData(e.currentTarget);
    const paise = toPaise(amount);
    if (
      dir === 'in' &&
      paise > Math.max(net, 0) &&
      !confirm(`₹${M(paise)} kul baaki (₹${M(Math.max(net, 0))}) se zyada hai. Zyada paisa grahak ke khate mein jama (advance) rahega. Theek hai?`)
    )
      return;
    const body = { party_id: p.id, amount, mode: f.mode, direction: dir, reference: f.reference, note: f.note };
    if (dir === 'in' && how === 'auto') body.auto_allocate = true;
    if (dir === 'in' && how === 'one' && bill) body.invoice_id = bill;
    if (dir === 'in' && how === 'split')
      body.allocations = Object.entries(split)
        .filter(([, v]) => toPaise(v) > 0)
        .map(([invoice_id, v]) => ({ invoice_id, amount: v }));
    setBusy(true);
    try {
      const r = await api.post('/payments', body);
      const left = dir === 'in' ? net - paise : net + paise;
      const parts = r.allocations?.length ? ` (${r.allocations.map(a => `${a.number}: ₹${M(a.amount)}`).join(', ')})` : '';
      onDone(
        `${r.number}: ₹${M(paise)} ${dir === 'in' ? 'jama ho gaya' : 'diya likh liya'}${parts}. ${p.name}: ${left > 0 ? 'ab baaki ₹' + M(left) : left < 0 ? 'advance ₹' + M(-left) : 'hisaab barabar'}.`,
      );
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  };
  return (
    <form className="card" onSubmit={submit}>
      <h2>Jama karo: {p.name}</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Jitna aaya utna likho: thoda, aadha ya poora. Baaki turant kam hoga aur "Jama / payment" mein date ke saath dikhega.
      </p>
      <div className="grid g3 jgrid">
        <div>
          <label htmlFor="ja">Kitna ₹</label>
          <input id="ja" inputMode="decimal" required autoFocus value={amount} onChange={e => setAmount(e.target.value)} />
        </div>
        <div>
          <label htmlFor="jm">Kaise</label>
          <select id="jm" name="mode">
            {MODES.map(m => (
              <option key={m} value={m}>
                {MODE_NAME[m]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="jr">UTR / cheque no. (optional)</label>
          <input id="jr" name="reference" maxLength={60} />
        </div>
        <div className="jdir">
          <label htmlFor="jd">Kaunsa</label>
          <select id="jd" value={dir} onChange={e => setDir(e.target.value)}>
            <option value="in">Grahak ne diya (jama)</option>
            <option value="out">Dukaan ne diya</option>
          </select>
        </div>
        {dir === 'in' && d.openBills.length > 0 && (
          <div className="jdir">
            <label htmlFor="jh">Kis bill mein</label>
            <select id="jh" value={how} onChange={e => setHow(e.target.value)}>
              <option value="auto">Purane bill pehle (apne aap)</option>
              <option value="one">Ek bill par</option>
              {d.openBills.length > 1 && <option value="split">Kai bills mein baanto</option>}
              <option value="none">Kisi bill par nahi (kul baaki)</option>
            </select>
          </div>
        )}
        {dir === 'in' && how === 'one' && (
          <div className="jdir">
            <label htmlFor="jb">Bill</label>
            <select id="jb" value={bill} onChange={e => setBill(e.target.value)}>
              {d.openBills.map(b => (
                <option key={b.id} value={b.id}>
                  {b.number} · baaki ₹{M(b.open_amount)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="span2">
          <label htmlFor="jn">Note</label>
          <input id="jn" name="note" placeholder="jaise: beta de gaya" />
        </div>
      </div>
      {dir === 'in' && how === 'split' && (
        <div className="scroll" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>Bill</th>
                <th className="n">Baaki</th>
                <th className="n">Is payment se ₹</th>
              </tr>
            </thead>
            <tbody>
              {d.openBills.map(b => (
                <tr key={b.id}>
                  <td>
                    {b.number} · {dmy(b.date)}
                  </td>
                  <td className="n">{M(b.open_amount)}</td>
                  <td className="n">
                    <input
                      inputMode="decimal"
                      aria-label={`${b.number} par kitna`}
                      value={split[b.id] || ''}
                      onChange={e => setSplit(s => ({ ...s, [b.id]: e.target.value }))}
                      style={{ maxWidth: 140 }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>Baanta</th>
                <th />
                <th className="n">
                  ₹{M(splitSum)} / ₹{M(toPaise(amount || 0))}
                </th>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <div className="toolbar" style={{ marginTop: 10 }}>
        <button className="btn primary" disabled={busy}>
          {busy ? '…' : 'Save'}
        </button>
        {dir === 'in' && due > 0 && how !== 'split' && (
          <button type="button" className="btn" onClick={() => setAmount(rs(due))}>
            Poora ₹{M(due)}
          </button>
        )}
        <button type="button" className="btn" onClick={onClose}>
          Band karo
        </button>
      </div>
      <p className="err">{err}</p>
    </form>
  );
}

// Owner: change a khata payment (amount, mode, reference, note). Its bill split is kept unless the amount no longer fits.
function PayEdit({ l, pay, onDone, onClose }) {
  const [err, setErr] = useState('');
  if (!pay) return null;
  return (
    <form
      className="card"
      onSubmit={async e => {
        e.preventDefault();
        const f = formData(e.currentTarget);
        try {
          await api.put('/payments/' + pay.id, { ...f, auto_allocate: f.realloc === 'on' || undefined });
          onDone('Payment badal diya');
        } catch (x) {
          setErr(x.message);
        }
      }}
    >
      <h2>
        Payment {pay.number} badlo ({dmy(pay.date)})
      </h2>
      {pay.allocations?.length > 0 && <p className="muted">Bills: {pay.allocations.map(a => `${a.number} ₹${M(a.amount)}`).join(', ')}</p>}
      <div className="row">
        <div>
          <label htmlFor="py-a">Amount ₹</label>
          <input id="py-a" name="amount" inputMode="decimal" required defaultValue={rs(pay.amount)} />
        </div>
        <div>
          <label htmlFor="py-m">Mode</label>
          <select id="py-m" name="mode" defaultValue={pay.mode}>
            {MODES.map(m => (
              <option key={m} value={m}>
                {MODE_NAME[m]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="py-r">UTR / cheque</label>
          <input id="py-r" name="reference" defaultValue={pay.reference} />
        </div>
        <div>
          <label htmlFor="py-n">Note</label>
          <input id="py-n" name="note" defaultValue={pay.note} />
        </div>
      </div>
      {pay.direction === 'in' && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
          <input type="checkbox" name="realloc" style={{ width: 'auto', minHeight: 0 }} /> Bills mein dobara baanto (purane bill pehle)
        </label>
      )}
      <p>
        <button className="btn primary">Save</button>{' '}
        <button type="button" className="btn" onClick={onClose}>
          Rehne do
        </button>{' '}
        <span className="err">{err}</span>
      </p>
      <small className="muted">Ref: {l.ref_no}</small>
    </form>
  );
}

function Diary({ partyId, u, list, canWrite, onSaved }) {
  const [kind, setKind] = useState('promise');
  const [err, setErr] = useState('');
  const KIND = { reminder: 'WhatsApp yaad', promise: 'Vaada', note: 'Note' };
  return (
    <div className="card noprint">
      <h2>Udhaar diary {u && NEXT[u.next][0] && <span className={`tag ${NEXT[u.next][1]}`}>{NEXT[u.next][0]}</span>}</h2>
      {canWrite && (
        <form
          className="row"
          onSubmit={async e => {
            e.preventDefault();
            const form = e.currentTarget;
            try {
              await api.post(`/udhaar/${partyId}/followups`, formData(form));
              form.reset();
              onSaved();
            } catch (x) {
              setErr(x.message);
            }
          }}
        >
          <div>
            <label htmlFor="dk">Kya likhna hai</label>
            <select id="dk" name="kind" value={kind} onChange={e => setKind(e.target.value)}>
              <option value="promise">Vaada (kab dega)</option>
              <option value="note">Note</option>
            </select>
          </div>
          {kind === 'promise' && (
            <>
              <div>
                <label htmlFor="dd">Kab tak</label>
                <input id="dd" name="promise_date" type="date" min={today()} required />
              </div>
              <div>
                <label htmlFor="da">Kitna ₹</label>
                <input id="da" name="promise_amount" inputMode="decimal" />
              </div>
            </>
          )}
          <div>
            <label htmlFor="dn">Note</label>
            <input id="dn" name="note" />
          </div>
          <button className="btn primary" style={{ flex: '0 0 auto' }}>
            Save
          </button>
        </form>
      )}
      <p className="err">{err}</p>
      <Table cols={['Date', 'Kya', 'Vaada', 'Note', 'Kisne']} empty="Abhi kuch nahi likha">
        {list.map(f => (
          <tr key={f.id}>
            <td>{dmy(f.date)}</td>
            <td>{KIND[f.kind]}</td>
            <td>{f.kind === 'promise' && `${dmy(f.promise_date)}${f.promise_amount ? ' · ₹' + M(f.promise_amount) : ''}`}</td>
            <td>{f.note}</td>
            <td>{f.staff}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
