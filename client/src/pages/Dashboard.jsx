// Dashboard: any date range (default today). Rate strip, quick actions and the key numbers come first, then
// "Aaj ka kaam" (who to call, the oldest girvi, the gehna due on an advance) beside the latest bills.
// Each number links to its report (drill-down).
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useSettings } from '../hooks/useSettings.js';
import { Err, Loader, Table } from '../components/ui.jsx';
import { RemindButton } from '../components/udhaar.jsx';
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
  const S = useSettings();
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
  const preset = PRESETS.find(([, fn]) => fn()[0] === from && fn()[1] === to)?.[0];
  const udShown = d.topUdhaar.slice(0, 3);

  return (
    <div className="dash">
      <div className="top">
        <div>
          <p className="muted" style={{ margin: 0 }}>
            {hello}, {user.name} · {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          <h1>{isToday ? 'Aaj ka hisaab' : `Hisaab: ${period}`}</h1>
        </div>
        <div className="dperiod noprint" role="group" aria-label="Kis din ka hisaab">
          {PRESETS.map(([label, fn]) => (
            <button key={label} className={preset === label ? 'on' : ''} aria-pressed={preset === label} onClick={() => setSp({ from: fn()[0], to: fn()[1] })}>
              {label}
            </button>
          ))}
          <details className={`drange ${preset ? '' : 'on'}`}>
            <summary aria-label="Apni tareekh chuno" title="Apni tareekh chuno">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="3" y="5" width="18" height="16" rx="2" />
                <path d="M3 10h18M8 3v4M16 3v4" />
              </svg>
            </summary>
            <div className="card">
              <label>
                Se
                <input type="date" value={from} max={today()} onChange={e => e.target.value && setSp({ from: e.target.value, to })} />
              </label>
              <label>
                Tak
                <input type="date" value={to} max={today()} onChange={e => e.target.value && setSp({ from, to: e.target.value })} />
              </label>
            </div>
          </details>
        </div>
      </div>

      {d.rates.length > 0 && (
        <div className="drate">
          <span className="drate-h">Aaj ka rate{lastRate && ` · ${dmy(lastRate).slice(0, 5)} ${lastRate.slice(11, 16)}`}</span>
          {[...d.rates]
            .sort((x, y) => order(x) - order(y))
            .map(r => (
              <span key={r.metal + r.purity} className="drate-p">
                {r.metal === 'gold' ? r.purity : `Chandi ${r.purity}`} <b>₹{M(r.paise_per_g).replace(/\.00$/, '')}</b>
              </span>
            ))}
          <small>/gram</small>
          {isOwner && <Link to="/rates">Rate badlo →</Link>}
        </div>
      )}

      {canWrite && (
        <nav className="dquick" aria-label="Jaldi kaam">
          <Link className="main" to="/new/invoice">
            <b>+ Naya bill</b>
            <span>Bill ya quotation</span>
          </Link>
          <Link to="/new/purchase">
            <b>Purana gold kharid</b>
            <span>Voucher banao</span>
          </Link>
          <Link to="/udhaar">
            <b>Udhaar jama</b>
            <span>Grahak ka paisa lo</span>
          </Link>
          <Link to="/advances/new">
            <b>Advance / rate fix</b>
            <span>Paisa lo, rate pakka karo</span>
          </Link>
        </nav>
      )}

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

      <div className="dmain">
        <section className="card dtodo">
          <div className="dhead">
            <h2>
              Aaj ka kaam{' '}
              {d.todo > 0 && (
                <span className="dcount" title="Aaj yaad dilane wale grahak">
                  {d.todo}
                </span>
              )}
            </h2>
            <small className="muted">Sabse zaroori upar</small>
          </div>

          <h3>Udhaar: yaad dilao · {d.udhaarN}</h3>
          {udShown.length ? (
            udShown.map(u => (
              <div className="trow" key={u.id}>
                <div>
                  <Link to={`/udhaar/${u.id}`}>{u.name}</Link>
                  {u.oldestDays != null && <span className={`tag ${u.overdue ? 'bad' : ''}`}>{u.oldestDays} din</span>}
                  <div className="sub">
                    {u.mobile && `${u.mobile} · `}baaki ₹{M(u.balance)}
                  </div>
                </div>
                <div className="tact">
                  {u.mobile && (
                    <a className="btn small" href={`tel:${u.mobile}`}>
                      Call
                    </a>
                  )}
                  {S && <RemindButton u={u} S={S} canWrite={canWrite} />}
                </div>
              </div>
            ))
          ) : (
            <p className="muted">Kisi ka udhaar baaki nahi.</p>
          )}
          {d.udhaarN > udShown.length && <Link to="/udhaar">+{d.udhaarN - udShown.length} aur udhaar →</Link>}

          {d.girviList.length > 0 && (
            <>
              <h3>Girvi: sabse purani · {d.girvi.n}</h3>
              {d.girviList.map(g => (
                <div className="trow" key={g.id}>
                  <div>
                    <Link to={`/girvi/${g.id}`}>
                      {g.old_no} · {g.name}
                    </Link>
                    {g.old && <span className="tag bad">Purani</span>}
                    <div className="sub">
                      Mool ₹{M(g.principal)} · byaaj ₹{M(g.interest)} · {g.months} mahine
                    </div>
                  </div>
                  <div className="tact">
                    <Link className="btn small" to={`/girvi/${g.id}`}>
                      Kholo
                    </Link>
                  </div>
                </div>
              ))}
              {d.girvi.n > d.girviList.length && <Link to="/girvi">+{d.girvi.n - d.girviList.length} aur girvi →</Link>}
            </>
          )}

          {d.advList.length > 0 && (
            <>
              <h3>Advance: gehna / paisa baaki · {a.n}</h3>
              {d.advList.map(v => (
                <div className="trow" key={v.id}>
                  <div>
                    <Link to={`/advances/${v.id}`}>{v.name}</Link>
                    {v.left_mg > 0 && v.valid_till && v.valid_till < today() && <span className="tag bad">Tareekh nikli</span>}
                    <div className="sub">
                      ₹{M(v.left)} bacha
                      {v.left_mg > 0 && ` · ${v.purity} ₹${M(v.rate)} par ${W(v.left_mg)} g`}
                      {v.valid_till && ` · ${dmy(v.valid_till)} tak`}
                    </div>
                  </div>
                  {canWrite && (
                    <div className="tact">
                      <Link
                        className="btn small primary"
                        to="/new/invoice"
                        state={{ prefill: { customer: { name: v.name, mobile: v.mobile || '', address: '' }, advance: { id: v.id } } }}
                      >
                        Bill banao
                      </Link>
                    </div>
                  )}
                </div>
              ))}
              {a.n > d.advList.length && <Link to="/advances">+{a.n - d.advList.length} aur advance →</Link>}
            </>
          )}
        </section>

        <div className="dside">
          <section className="card">
            <div className="dhead">
              <h2>Haal ke bill</h2>
              <small className="muted">
                <Link to="/quotations?state=open">Khuli quotation {d.openQuotes}</Link> · {period} dukaan se gaya ₹{M(paidOut)}
              </small>
            </div>
            <Table cls="xl" cols={['Number', 'Grahak', 'Total']} num={[2]} empty="Abhi koi bill nahi">
              {d.recent.map(b => (
                <tr key={b.id}>
                  <td>
                    <Link to={`/bills/${b.id}`}>{b.number}</Link>
                    {b.kind === 'quotation' && <span className="tag">quotation</span>}
                    {b.status !== 'active' && <span className="tag">{b.status}</span>}
                  </td>
                  <td>{b.customer_name || 'Cash'}</td>
                  <td className="n">₹{M(b.total)}</td>
                </tr>
              ))}
            </Table>
          </section>
          <section className="card mini">
            <Link to="/girvi">
              <span>Girvi chalu</span>
              <b>
                {d.girvi.n} · ₹{M(d.girvi.principal)}
              </b>
            </Link>
            <Link to="/girvi">
              <span>Girvi byaaj baaki</span>
              <b>₹{M(d.girvi.interest)}</b>
            </Link>
            <Link to="/advances">
              <span>Advance chalu</span>
              <b>
                {a.n} · ₹{M(a.left)}
              </b>
            </Link>
            <Link to="/advances">
              <span>Rate fix bacha</span>
              <b>
                {W(a.gold_mg)} g{a.silver_mg > 0 && ` · chandi ${W(a.silver_mg)} g`}
              </b>
            </Link>
          </section>
          <section className="card">
            <div className="dhead">
              <h2>{single ? 'Pichhle 7 din ki sale' : 'Roz ki sale'}</h2>
              <small className="muted">
                ₹{M(chartTotal)} · {chartBills} bill
              </small>
            </div>
            {chartTotal > 0 ? (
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
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                In dino mein koi sale nahi.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
