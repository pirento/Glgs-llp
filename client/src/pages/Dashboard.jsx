// Dashboard: any date range (default today). The key numbers come first, then alerts, rate, charts, udhaar.
// Each number links to its report (drill-down).
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Table, BtnLink } from '../components/ui.jsx';
import { GOLD_PURITIES, SILVER_PURITIES } from '../utils/calc.js';
import { M, W, dmy, today, addDays, shortRs } from '../utils/format.js';

const PRESETS = [
  ['Aaj', () => [today(), today()]],
  ['Kal', () => [addDays(today(), -1), addDays(today(), -1)]],
  ['7 din', () => [addDays(today(), -6), today()]],
  ['Is mahine', () => [today().slice(0, 8) + '01', today()]],
];

export default function Dashboard() {
  const { user, isOwner, canWrite } = useMe();
  const [sp, setSp] = useSearchParams();
  const from = sp.get('from') || today(),
    to = sp.get('to') || today();
  const { data: d, error, loading } = useLoad(() => api.get('/dashboard', { from, to }), [from, to]);
  if (error) return <Err error={error} />;
  if (loading && !d) return <Loader />;

  const single = from === to,
    isToday = single && from === today();
  const q = `from=${from}&to=${to}`;
  const modeIn = m => d.modes.filter(x => x.mode === m && x.direction === 'in').reduce((s, x) => s + x.amt, 0);
  const paidOut = d.modes.filter(x => x.direction === 'out').reduce((s, x) => s + x.amt, 0);
  const otherIn = modeIn('upi') + modeIn('card') + modeIn('bank') + modeIn('cheque');
  const rate = (m, p) => d.rates.find(r => r.metal === m && r.purity === p);
  const stale = !rate('gold', '22K') || String(rate('gold', '22K').updated_at).slice(0, 10) !== today();
  const hr = new Date().getHours(),
    hello = hr < 12 ? 'Suprabhat' : hr < 17 ? 'Namaste' : 'Shubh sandhya';
  const order = r => (r.metal === 'gold' ? 0 : 10) + [...GOLD_PURITIES, ...SILVER_PURITIES].indexOf(r.purity);
  const lastRate = d.rates
    .map(r => String(r.updated_at))
    .sort()
    .pop();
  // chart: every day from the first to the last day the server sent (empty days = 0)
  const cFrom = single ? addDays(to, -6) : d.chart[0]?.date && d.chart[0].date < from ? d.chart[0].date : from;
  const days = [];
  for (let x = cFrom; x <= to && days.length < 62; x = addDays(x, 1)) days.push({ date: x, ...(d.chart.find(c => c.date === x) || { n: 0, total: 0 }) });
  const max = Math.max(1, ...days.map(w => w.total));
  const chartTotal = days.reduce((s, w) => s + w.total, 0),
    chartBills = days.reduce((s, w) => s + w.n, 0);
  const wd = x => new Date(x + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' });
  const a = d.advance;
  const Stat = ({ label, value, small, cls = '', to: link }) => (
    <Link className={`dstat ${cls}`} to={link}>
      <span>{label}</span>
      <b>{value}</b>
      <small>{small}</small>
    </Link>
  );
  const period = isToday ? 'Aaj' : single ? dmy(from) : `${dmy(from)} – ${dmy(to)}`;

  return (
    <div className="dash">
      <div className="top">
        <div>
          <p className="muted" style={{ margin: 0 }}>
            {hello}, {user.name} · {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          <h1>{isToday ? 'Aaj ka hisaab' : `Hisaab: ${period}`}</h1>
        </div>
        <div className="toolbar">
          {canWrite && (
            <>
              <BtnLink to="/new/invoice" kind="primary">
                + Naya bill / quotation
              </BtnLink>
              <BtnLink to="/new/purchase">Purana gold kharid</BtnLink>
            </>
          )}
        </div>
      </div>
      <div className="filters noprint">
        {PRESETS.map(([label, fn]) => {
          const [f, t] = fn();
          return (
            <button key={label} className={`btn small ${f === from && t === to ? 'dark' : ''}`} onClick={() => setSp({ from: f, to: t })}>
              {label}
            </button>
          );
        })}
        <label>
          Se
          <input type="date" value={from} max={today()} onChange={e => e.target.value && setSp({ from: e.target.value, to })} />
        </label>
        <label>
          Tak
          <input type="date" value={to} max={today()} onChange={e => e.target.value && setSp({ from, to: e.target.value })} />
        </label>
      </div>
      <div className="dstats">
        <Stat
          label={`${period} ki sale · ${d.sale.n} bill`}
          value={'₹' + M(d.sale.total)}
          small={d.sale.udhaar ? `Udhaar mein gaya ₹${M(d.sale.udhaar)}` : 'Koi udhaar nahi'}
          cls="sale"
          to={`/reports/sales?${q}`}
        />
        <Stat
          label={`${period} paisa aaya`}
          value={'₹' + M(modeIn('cash') + otherIn)}
          small={`Cash ₹${M(modeIn('cash'))} · UPI/bank ₹${M(otherIn)}`}
          cls="cash"
          to={`/reports/daybook?${q}`}
        />
        <Stat
          label="Purana gold / chandi aaya"
          value={`${W(d.old.gold_mg)} g`}
          small={`chandi ${W(d.old.silver_mg)} g · ₹${M(d.old.total)}`}
          cls="old"
          to={`/reports/oldgold?${q}`}
        />
        <Stat
          label="Kul udhaar baaki (aaj)"
          value={'₹' + M(d.udhaarTotal)}
          small={d.overdue ? `${d.overdue} grahak overdue →` : 'Koi overdue nahi'}
          cls={d.overdue ? 'due' : ''}
          to="/udhaar"
        />
      </div>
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
      <div className="dgrid">
        <section className="card">
          <div className="dhead">
            <h2>Aaj ka rate</h2>
            {lastRate && (
              <small className="muted">
                {dmy(lastRate)} {lastRate.slice(11, 16)}
              </small>
            )}
          </div>
          {d.rates.length ? (
            <>
              <div className="rlist">
                {[...d.rates]
                  .sort((x, y) => order(x) - order(y))
                  .map(r => (
                    <div key={r.metal + r.purity}>
                      <span>
                        <i className={`dot ${r.metal}`} />
                        {r.metal === 'gold' ? 'Gold' : 'Chandi'} {r.purity}
                      </span>
                      <b>₹{M(r.paise_per_g)}</b>
                      <small>/g</small>
                    </div>
                  ))}
              </div>
              {isOwner && (
                <p className="dlink">
                  <Link to="/rates">Rate badlo →</Link>
                </p>
              )}
            </>
          ) : (
            <p>Rate board khaali hai. {isOwner ? <Link to="/rates">Aaj ka rate daalo</Link> : 'Owner se rate daalne ko kaho.'}</p>
          )}
        </section>
        <section className="card">
          <div className="dhead">
            <h2>{single ? 'Pichhle 7 din ki sale' : 'Roz ki sale'}</h2>
            <small className="muted">
              ₹{M(chartTotal)} · {chartBills} bill
            </small>
          </div>
          <div className="wk" role="list">
            {days.map((w, i) => (
              <Link
                key={w.date}
                className={`wk-col ${w.date === to ? 'on' : ''}`}
                role="listitem"
                to={`/reports/sales?from=${w.date}&to=${w.date}`}
                title={`${wd(w.date)} ${dmy(w.date)}: ₹${M(w.total)} · ${w.n} bill`}
              >
                <span className="wk-amt">{days.length <= 14 ? shortRs(w.total) : ''}</span>
                <i style={{ height: `${Math.max(w.total ? 4 : 1, Math.round((w.total / max) * 100))}%` }} />
                <small>{w.date === today() ? 'Aaj' : days.length <= 14 ? wd(w.date) : i % 7 === 0 ? dmy(w.date).slice(0, 5) : ''}</small>
                <span className="sr">
                  {dmy(w.date)}: ₹{M(w.total)}, {w.n} bill
                </span>
              </Link>
            ))}
          </div>
        </section>
        <div className="dside">
          <section className="card">
            <div className="dhead">
              <h2>Advance / rate fix</h2>
              <Link className="muted" to="/advances">
                Kholo →
              </Link>
            </div>
            <div className="mini">
              <div>
                <span>Chalu advance</span>
                <b>{a.n}</b>
              </div>
              <div>
                <span>Bacha paisa</span>
                <b>₹{M(a.left)}</b>
              </div>
              <div>
                <span>Gold fix bacha</span>
                <b>{W(a.gold_mg)} g</b>
              </div>
              <div>
                <span>Chandi fix bacha</span>
                <b>{W(a.silver_mg)} g</b>
              </div>
            </div>
            {a.expired > 0 && (
              <p className="dlink">
                <span className="tag bad">{a.expired} ki rate fix tareekh nikli</span>
              </p>
            )}
          </section>
          <section className="card">
            <div className="dhead">
              <h2>Girvi</h2>
              <Link className="muted" to="/girvi">
                Kholo →
              </Link>
            </div>
            <div className="mini">
              <div>
                <span>Chalu</span>
                <b>{d.girvi.n}</b>
              </div>
              <div>
                <span>Mool</span>
                <b>₹{M(d.girvi.principal)}</b>
              </div>
              <div>
                <span>Byaaj baaki</span>
                <b>₹{M(d.girvi.interest)}</b>
              </div>
              <div>
                <span>Purani (overdue)</span>
                <b className={d.girvi.old ? 'bad' : ''}>{d.girvi.old}</b>
              </div>
            </div>
          </section>
        </div>
      </div>
      <div className="grid g2">
        <section className="card">
          <div className="dhead">
            <h2>Sabse zaroori udhaar</h2>
            <Link className="muted" to="/udhaar">
              Poori list →
            </Link>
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
            <small className="muted">
              <Link to="/quotations?state=open">Khuli quotation {d.openQuotes}</Link> · {period} dukaan se gaya ₹{M(paidOut)}
            </small>
          </div>
          <Table cls="xl" cols={['Number', 'Customer', 'Total', '']} num={[2]}>
            {d.recent.map(b => (
              <tr key={b.id}>
                <td>
                  <Link to={`/bills/${b.id}`}>{b.number}</Link>
                </td>
                <td>{b.customer_name || 'Cash'}</td>
                <td className="n">₹{M(b.total)}</td>
                <td>
                  {b.kind === 'quotation' && <span className="tag">quotation</span>}
                  {b.status !== 'active' && <span className="tag"> {b.status}</span>}
                </td>
              </tr>
            ))}
          </Table>
        </section>
      </div>
    </div>
  );
}
