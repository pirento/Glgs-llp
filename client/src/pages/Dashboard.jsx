// Dashboard = the galla (counter) view of one day: how much cash should be in the drawer, every payment of the
// day with the most urgent udhaar and the latest bills under it, gold sold / bought / in stock, open quotations,
// the rate board, and "Din band karo" to count the drawer at closing.
// Each number links to its report (drill-down).
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Table, sureDelete } from '../components/ui.jsx';
import { GOLD_PURITIES, SILVER_PURITIES } from '../utils/calc.js';
import { M, W, dmy, today, addDays, MODE_NAME } from '../utils/format.js';

const WHAT = {
  bill: 'Bill',
  khata: 'Udhaar jama',
  purchase: 'Purana gold kharid',
  return: 'Wapsi',
  advance: 'Advance',
  advance_refund: 'Advance wapas',
  girvi: 'Girvi',
  karigar: 'Karigar',
  kharcha: 'Kharcha',
};
const BANK = ['upi', 'card', 'bank', 'cheque'];
const rs = p => (p < 0 ? '−₹' : '₹') + M(Math.abs(p));
const time = at => new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export default function Dashboard() {
  const { user, isOwner, canWrite } = useMe();
  const [sp, setSp] = useSearchParams();
  const day = sp.get('to') || today();
  const [kh, setKh] = useState(false);
  const { data: d, error, loading, reload } = useLoad(() => api.get('/dashboard', { from: day, to: day }), [day]);
  if (error) return <Err error={error} />;
  if (loading && !d) return <Loader />;

  const isToday = day === today(),
    isKal = day === addDays(today(), -1);
  const q = `from=${day}&to=${day}`;
  const g = d.galla;
  const modeIn = m => d.modes.filter(x => x.mode === m && x.direction === 'in').reduce((s, x) => s + x.amt, 0);
  // UPI / card / bank / cheque; a bill paid from an advance (mode advance) brought no new money today
  const bankSum = dir => d.modes.filter(x => BANK.includes(x.mode) && x.direction === dir).reduce((s, x) => s + x.amt, 0);
  const otherIn = bankSum('in'),
    otherOut = bankSum('out');
  const rate = (m, p) => d.rates.find(r => r.metal === m && r.purity === p);
  const stale = !rate('gold', '22K') || String(rate('gold', '22K').updated_at).slice(0, 10) !== today();
  const hr = new Date().getHours(),
    hello = hr < 12 ? 'Suprabhat' : hr < 17 ? 'Namaste' : 'Shubh sandhya';
  const order = r => (r.metal === 'gold' ? 0 : 10) + [...GOLD_PURITIES, ...SILVER_PURITIES].indexOf(r.purity);
  const signed = p => (p.direction === 'out' ? '−₹' : '₹') + M(p.amount);
  const dropKharcha = async p => {
    const word = sureDelete(`Kharcha ${p.ref} (₹${M(p.amount)}, ${p.note})`);
    if (!word) return;
    try {
      await api.del('/payments/' + p.id, word);
      reload();
    } catch (x) {
      alert(x.message);
    }
  };
  const cashN = d.entries.filter(p => p.mode === 'cash' && p.direction === 'in').length;
  const outWhy = [...new Set(d.entries.filter(p => p.mode === 'cash' && p.direction === 'out').map(p => WHAT[p.source] || p.source))].join(' / ');

  return (
    <div className="dash">
      <div className="top">
        <div>
          <p className="muted" style={{ margin: 0 }}>
            {hello}, {user.name} ·{' '}
            {new Date(day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          <h1>{isToday ? 'Aaj ka galla' : `Galla: ${dmy(day)}`}</h1>
        </div>
        <div className="toolbar dtools noprint">
          <div className="dperiod" role="group" aria-label="Kis din ka galla">
            <button className={isToday ? 'on' : ''} aria-pressed={isToday} onClick={() => setSp({})}>
              Aaj
            </button>
            <button className={isKal ? 'on' : ''} aria-pressed={isKal} onClick={() => setSp({ to: addDays(today(), -1) })}>
              Kal
            </button>
            <label className={`dday ${isToday || isKal ? '' : 'on'}`}>
              <span className="sr">Tareekh chuno</span>
              <input type="date" value={day} max={today()} onChange={e => e.target.value && setSp({ to: e.target.value })} />
            </label>
          </div>
          {canWrite && (
            <>
              <Link className="btn primary" to="/new/invoice">
                + Naya bill
              </Link>
              <Link className="btn" to="/new/purchase">
                Purana gold kharid
              </Link>
            </>
          )}
        </div>
      </div>

      <section className="galla" aria-label="Galla">
        <div className="galla-main">
          <span className="galla-h">{g.opening != null ? 'Galle mein hona chahiye (cash)' : `${isToday ? 'Aaj' : dmy(day)} cash: aaya − gaya`}</span>
          <b>{rs(g.expected)}</b>
          <small>
            {g.opening != null
              ? `Subah ₹${M(g.opening)} + aaya ₹${M(g.in)} − gaya ₹${M(g.out)}`
              : 'Subah ka cash abhi pata nahi: shaam ko "Din band karo" mein gin ke likho, agle din se yahin se shuru hoga.'}
          </small>
        </div>
        <div className="galla-cards">
          <Link to={`/reports/cashbook?${q}&mode=cash`}>
            <span>Cash aaya</span>
            <b>₹{M(modeIn('cash'))}</b>
            <small>{cashN} entry</small>
          </Link>
          <Link to={`/reports/daybook?${q}`}>
            <span>UPI / bank aaya</span>
            <b>₹{M(otherIn)}</b>
            <small>{otherOut ? `gaya ₹${M(otherOut)} · ` : ''}galle mein nahi</small>
          </Link>
          <Link to={`/reports/cashbook?${q}&mode=cash`}>
            <span>Cash gaya</span>
            <b>₹{M(g.out)}</b>
            <small>{outWhy || 'Kuch nahi gaya'}</small>
          </Link>
        </div>
      </section>

      {d.maintenance && <div className="banner">Maintenance mode chalu hai: owner ke alawa koi app nahi chala sakta. Settings → System mein band karo.</div>}
      {d.backup?.alert && (
        <div className="banner">
          Backup: {d.backup.alert}{' '}
          <Link className="btn small primary" to="/backup">
            Backup dekho
          </Link>
        </div>
      )}
      {d.approvalOld > 0 && (
        <div className="banner">
          {d.approvalOld} saamaan 7 din se zyada approval par hai.{' '}
          <Link className="btn small primary" to="/stock?status=approval">
            Dekho
          </Link>
        </div>
      )}
      {d.karigar?.n > 0 && (
        <div className="banner">
          {d.karigar.n} karigar ke paas 30 din se dukaan ka metal pada hai
          {d.karigar.gold_mg > 0 && ` · gold ${W(d.karigar.gold_mg)} g fine`}
          {d.karigar.silver_mg > 0 && ` · chandi ${W(d.karigar.silver_mg)} g fine`}.{' '}
          <Link className="btn small primary" to="/karigars">
            Karigar khata
          </Link>
        </div>
      )}
      {stale && (
        <div className="banner">
          Aaj ka rate abhi update nahi hua.{' '}
          {isOwner ? (
            <Link className="btn small primary" to="/rates">
              Rate daalo
            </Link>
          ) : (
            'Owner se rate daalne ko kaho.'
          )}
        </div>
      )}

      <div className="dmain">
        <div className="dside">
          <section className="card">
            <div className="dhead">
              <h2>{isToday ? 'Aaj' : dmy(day)} ki har entry</h2>
              <Link to={`/reports/daybook?${q}`}>Day book →</Link>
            </div>
            <Table
              cls="xl"
              cols={['Samay', 'Kya hua', 'Cash', 'UPI / bank']}
              num={[2, 3]}
              empty="Abhi koi paisa aaya-gaya nahi"
              foot={
                d.entries.length > 0 && (
                  <tr>
                    <td>Kul</td>
                    <td>{d.entries.length} entry</td>
                    <td className="n">{rs(g.in - g.out)}</td>
                    <td className="n">{rs(otherIn - otherOut)}</td>
                  </tr>
                )
              }
            >
              {d.entries.map(p => (
                <tr key={p.id}>
                  <td>{time(p.at)}</td>
                  <td>
                    {p.link ? <Link to={p.link}>{WHAT[p.source] || p.source}</Link> : WHAT[p.source] || p.source}
                    {p.ref && ` ${p.ref}`}
                    {(p.name || p.note) && <div className="sub">{p.name || p.note}</div>}
                    {isOwner && p.source === 'kharcha' && (
                      <button className="btn small" onClick={() => dropKharcha(p)}>
                        Hatao
                      </button>
                    )}
                  </td>
                  <td className={`n ${p.direction === 'out' ? 'bad' : ''}`}>{p.mode === 'cash' ? signed(p) : ''}</td>
                  <td className={`n ${p.direction === 'out' ? 'bad' : ''}`}>
                    {p.mode !== 'cash' && (
                      <>
                        {signed(p)}
                        <div className="sub">{MODE_NAME[p.mode] || p.mode}</div>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </section>
          <section className="card">
            <div className="dhead">
              <h2>Sabse zaroori udhaar</h2>
              <Link to="/udhaar">Poori list →</Link>
            </div>
            <Table cls="xl" cols={['Grahak', 'Baaki', 'Din']} num={[1, 2]} empty="Kisi ka udhaar baaki nahi">
              {d.topUdhaar.map(u => (
                <tr key={u.id}>
                  <td>
                    <Link to={`/udhaar/${u.id}`}>{u.name}</Link>
                    <div className="sub">
                      {u.mobile} {u.overdue && <span className="tag bad">Overdue</span>}
                    </div>
                  </td>
                  <td className="n">₹{M(u.balance)}</td>
                  <td className="n">{u.oldestDays ?? ''}</td>
                </tr>
              ))}
            </Table>
          </section>
          <section className="card">
            <div className="dhead">
              <h2>Haal ke bill</h2>
              <Link to="/bills">Sab bill →</Link>
            </div>
            <Table cls="xl" cols={['Number', 'Grahak', 'Total', '']} num={[2]} empty="Abhi koi bill nahi">
              {d.recent.map(b => (
                <tr key={b.id}>
                  <td>
                    <Link to={`/bills/${b.id}`}>{b.number}</Link>
                  </td>
                  <td>{b.customer_name || 'Cash'}</td>
                  <td className="n">₹{M(b.total)}</td>
                  <td>
                    {b.kind === 'quotation' && <span className="tag">quotation</span>}
                    {b.status !== 'active' && <span className="tag">{b.status}</span>}
                  </td>
                </tr>
              ))}
            </Table>
          </section>
        </div>

        <div className="dside">
          <section className="card">
            <h2>Bikri aur sona / chandi</h2>
            <div className="kvl">
              <Link to={`/reports/sales?${q}`}>
                <span>Sale · {d.sale.n} bill</span>
                <b>₹{M(d.sale.total)}</b>
              </Link>
              {d.sale.udhaar > 0 && (
                <Link to={`/reports/bills?${q}&status=udhaar`}>
                  <span>Udhaar mein gaya</span>
                  <b>₹{M(d.sale.udhaar)}</b>
                </Link>
              )}
              <Link to={`/reports/sales?${q}&metal=gold`}>
                <span>Gold becha</span>
                <b>{W(d.sold.gold_mg)} g</b>
              </Link>
              <Link to={`/reports/oldgold?${q}`}>
                <span>Purana gold aaya (fine)</span>
                <b>{W(d.old.gold_mg)} g</b>
              </Link>
              <Link to={`/reports/sales?${q}&metal=silver`}>
                <span>Chandi becha</span>
                <b>{W(d.sold.silver_mg)} g</b>
              </Link>
              <Link to="/stock">
                <span>Stock mein gold · chandi</span>
                <b>
                  {W(d.stock.gold_mg)} g · {W(d.stock.silver_mg)} g
                </b>
              </Link>
              <Link to="/udhaar" className={d.overdue ? 'due' : ''}>
                <span>Kul udhaar baaki{d.overdue ? ` · ${d.overdue} overdue` : ''}</span>
                <b>₹{M(d.udhaarTotal)}</b>
              </Link>
            </div>
          </section>

          <Link className="card dquote" to="/quotations?state=open">
            <span>Khuli quotation</span>
            <b>{d.openQuotes}</b>
            <small>{d.openQuotes ? 'Grahak ka jawab baaki · dekho →' : 'Koi quotation khuli nahi'}</small>
          </Link>

          {d.rates.length > 0 && (
            <section className="card">
              <div className="dhead">
                <h2>Rate /g</h2>
                {isOwner && <Link to="/rates">Badlo →</Link>}
              </div>
              <div className="rtiles">
                {d.rates
                  .filter(r => (r.metal === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).includes(r.purity)) // old chandi 925 / 800 rows hidden
                  .sort((x, y) => order(x) - order(y))
                  .map(r => (
                    <div key={r.metal + r.purity}>
                      <span>{r.metal === 'gold' ? r.purity : 'Chandi'}</span>
                      <b>₹{M(r.paise_per_g)}</b>
                    </div>
                  ))}
              </div>
            </section>
          )}

          {canWrite &&
            isToday &&
            (kh ? (
              <Kharcha
                onClose={() => setKh(false)}
                onDone={() => {
                  setKh(false);
                  reload();
                }}
              />
            ) : (
              <section className="card kharcha">
                <h2>Dukaan ka kharcha</h2>
                <p className="muted">Chai, majdoori, bijli bill... jo paisa dukaan se gaya, yahan likho.</p>
                <button className="btn" onClick={() => setKh(true)}>
                  Kharcha likho
                </button>
              </section>
            ))}
          {canWrite && <DinBand day={day} g={g} onDone={reload} />}
        </div>
      </div>
    </div>
  );
}

// Shop expense (chai, majdoori, bijli...): today's money out with no party, so the galla stays right.
function Kharcha({ onClose, onDone }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async e => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await api.post('/kharcha', Object.fromEntries(new FormData(e.currentTarget)));
      onDone();
    } catch (x) {
      setErr(x.message);
    }
    setBusy(false);
  };
  return (
    <form className="card kharcha" onSubmit={save}>
      <h2>Kharcha likho</h2>
      <div className="grid">
        <div>
          <label htmlFor="kh-amount">Kitna (₹)</label>
          <input id="kh-amount" name="amount" inputMode="decimal" required autoComplete="off" autoFocus />
        </div>
        <div>
          <label htmlFor="kh-mode">Kaise diya</label>
          <select id="kh-mode" name="mode" defaultValue="cash">
            <option value="cash">Cash (galle se)</option>
            <option value="upi">UPI</option>
            <option value="bank">Bank</option>
          </select>
        </div>
        <div>
          <label htmlFor="kh-note">Kis cheez ka</label>
          <input id="kh-note" name="note" required maxLength={200} placeholder="Chai, majdoori, bijli bill..." />
        </div>
      </div>
      <div className="row">
        <button className="btn primary" disabled={busy}>
          Kharcha save karo
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Band karo
        </button>
        {err && <span className="err">{err}</span>}
      </div>
    </form>
  );
}

// "Din band karo": count the drawer, save it; the gap to what the app expected shows at once.
function DinBand({ day, g, onDone }) {
  const [open, setOpen] = useState(!g.close);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const c = g.close,
    diff = c && c.counted - c.expected;
  const save = async e => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await api.post('/dashboard/close', { date: day, counted: new FormData(e.currentTarget).get('counted') });
      setOpen(false);
      onDone();
    } catch (x) {
      setErr(x.message);
    }
    setBusy(false);
  };
  return (
    <section className="card dinband">
      <h2>Din band karo</h2>
      {c ? (
        <p className="dinband-res">
          Gina: <b>₹{M(c.counted)}</b> · hona tha ₹{M(c.expected)}
          <br />
          {diff === 0 ? (
            <b className="ok">Hisaab barabar ✓</b>
          ) : (
            <b className="bad">
              Farak: ₹{M(Math.abs(diff))} {diff < 0 ? 'kam' : 'zyada'}
            </b>
          )}
        </p>
      ) : (
        <p>Galle ka cash gin ke likho. Farak hoga to yahin dikh jayega.</p>
      )}
      {open ? (
        <form onSubmit={save}>
          <label htmlFor="din-cash">Gina hua cash (₹)</label>
          <input id="din-cash" name="counted" inputMode="decimal" required autoComplete="off" />
          <button className="btn dark" disabled={busy}>
            Hisaab milao
          </button>
          {err && <p className="err">{err}</p>}
        </form>
      ) : (
        <button className="btn small" onClick={() => setOpen(true)}>
          Dobara gino
        </button>
      )}
    </section>
  );
}
