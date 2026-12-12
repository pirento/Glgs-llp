// Reports: report + filters live in the address (/reports/bills?from=..&to=..&q=..), so Back works and a link can be saved.
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, download } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useSettings } from '../hooks/useSettings.js';
import { Err, Loader, Top } from '../components/ui.jsx';
import { today, addDays, dmy, MODES, MODE_NAME } from '../utils/format.js';

export function datePresets() {
  const t = today(),
    d = n => addDays(t, n);
  const [y, m] = t.split('-').map(Number),
    prevMonthEnd = d(-Number(t.slice(8, 10))),
    fyY = m >= 4 ? y : y - 1;
  return [
    ['Aaj', t, t],
    ['Kal', d(-1), d(-1)],
    ['Ye hafta', d(-((new Date(t).getUTCDay() + 6) % 7)), t], // from Monday
    ['Ye mahina', t.slice(0, 8) + '01', t],
    ['Pichhla mahina', prevMonthEnd.slice(0, 8) + '01', prevMonthEnd],
    ['Ye saal (FY)', `${fyY}-04-01`, t],
    ['Pichhla FY', `${fyY - 1}-04-01`, `${fyY}-03-31`],
  ];
}
const isMoney = c => /^-?₹?[\d,]+\.\d{2,3}( g)?$/.test(String(c)); // numbers go to the right
const CAP = 500; // a year of bills is huge: the screen shows CAP lines per section (totals are of all), the full report is the Excel download

export default function Reports() {
  const { name = 'daybook' } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const s = useSettings();
  const { data: list, error: e1 } = useLoad(() => api.get('/reports'), []);
  const t = today(),
    p = k => sp.get(k) || '',
    from = p('from') || t.slice(0, 8) + '01',
    to = p('to') || t;
  const meta = list && (list.reports.find(r => r.name === name) || list.reports[0]);
  const has = f => meta?.filters.includes(f);
  const status = meta?.statuses ? (sp.has('status') ? p('status') : meta.statuses[0][0]) : '';
  const qs = Object.fromEntries([...sp].filter(([, v]) => v));
  if (has('date')) Object.assign(qs, { from, to });
  const { data: r, error: e2, loading } = useLoad(() => (meta ? api.get('/reports/' + meta.name, qs) : null), [meta?.name, JSON.stringify(qs)]);
  const [find, setFind] = useState('');
  const [cap, setCap] = useState(CAP);
  if (e1) return <Err error={e1} />;
  if (!list || !s) return <Loader />;

  const groups = [...new Set(list.reports.map(x => x.group))];
  const link = (n, extra = {}) => `/reports/${n}?` + new URLSearchParams(Object.fromEntries(Object.entries({ from, to, ...extra }).filter(([, v]) => v)));
  const go = f => {
    nav(`/reports/${meta.name}?` + new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v))));
    setCap(CAP);
  };
  const apply = e => {
    e.preventDefault();
    go(Object.fromEntries(new FormData(e.currentTarget.form || e.currentTarget)));
  };
  // Which filters are on, in words, printed under the title.
  const on = [
    p('q') && `"${p('q')}"`,
    p('mode') && MODE_NAME[p('mode')],
    p('metal') && (p('metal') === 'gold' ? 'Gold' : 'Chandi'),
    p('staff') && 'Staff: ' + (list.staff.find(u => u.id === p('staff'))?.name || ''),
    has('status') && meta.statuses.find(([v]) => v === status)?.[1],
  ].filter(Boolean);
  const f = find.trim().toLowerCase();
  const rows = r ? r.sections.reduce((n, x) => n + x.rows.length, 0) : 0;

  return (
    <>
      <Top title="Reports">
        <button className="btn" onClick={() => download('/reports/' + meta.name, { ...qs, format: 'csv' }).catch(x => alert(x.message))}>
          Excel download
        </button>
        <button className="btn dark" onClick={() => print()}>
          Print / PDF
        </button>
      </Top>
      <div className="card noprint rep-pick">
        <h2>Kaunsi report</h2>
        <select className="rep-select" aria-label="Kaunsi report" value={link(meta.name)} onChange={e => nav(e.target.value)}>
          {groups.map(g => (
            <optgroup key={g} label={g}>
              {list.reports
                .filter(x => x.group === g)
                .map(x => (
                  <option key={x.name} value={link(x.name)}>
                    {x.title}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        {groups.map(g => (
          <div className="rep-grp" key={g}>
            <span>{g}</span>
            <div className="toolbar">
              {list.reports
                .filter(x => x.group === g)
                .map(x => (
                  <Link
                    key={x.name}
                    className={`pill ${x.name === meta.name ? 'on' : ''}`}
                    to={link(x.name)}
                    title={x.about}
                    aria-current={x.name === meta.name ? 'page' : undefined}
                  >
                    {x.title}
                  </Link>
                ))}
            </div>
          </div>
        ))}
      </div>
      <form className="card noprint" key={meta.name + sp.toString()} onSubmit={apply}>
        <h2>
          {meta.title}{' '}
          <small className="muted" style={{ font: '400 14px var(--font)' }}>
            · {meta.about}
          </small>
        </h2>
        {has('date') && (
          <div className="toolbar" style={{ marginBottom: 10 }}>
            {datePresets().map(([l, a, b]) => (
              <button type="button" key={l} className={`pill ${a === from && b === to ? 'on' : ''}`} onClick={() => go({ ...qs, from: a, to: b })}>
                {l}
              </button>
            ))}
          </div>
        )}
        <div className="row">
          {has('date') && (
            <>
              <div>
                <label htmlFor="rfrom">Se</label>
                <input id="rfrom" type="date" name="from" defaultValue={from} />
              </div>
              <div>
                <label htmlFor="rto">Tak</label>
                <input id="rto" type="date" name="to" defaultValue={to} />
              </div>
            </>
          )}
          {has('q') && (
            <div>
              <label htmlFor="rq">Naam / mobile / bill no.</label>
              <input id="rq" name="q" type="search" defaultValue={p('q')} />
            </div>
          )}
          {has('mode') && (
            <div>
              <label htmlFor="rmode">Mode</label>
              <select id="rmode" name="mode" defaultValue={p('mode')} onChange={apply}>
                <option value="">Sab mode</option>
                {MODES.map(m => (
                  <option key={m} value={m}>
                    {MODE_NAME[m]}
                  </option>
                ))}
              </select>
            </div>
          )}
          {has('metal') && (
            <div>
              <label htmlFor="rmetal">Metal</label>
              <select id="rmetal" name="metal" defaultValue={p('metal')} onChange={apply}>
                <option value="">Gold + chandi</option>
                <option value="gold">Gold</option>
                <option value="silver">Chandi</option>
              </select>
            </div>
          )}
          {has('staff') && (
            <div>
              <label htmlFor="rstaff">Staff</label>
              <select id="rstaff" name="staff" defaultValue={p('staff')} onChange={apply}>
                <option value="">Sab staff</option>
                {list.staff.map(u => (
                  <option key={u.id} value={u.id}>
                    {u.name || 'User'}
                  </option>
                ))}
              </select>
            </div>
          )}
          {has('status') && (
            <div>
              <label htmlFor="rstatus">Kaunse</label>
              <select id="rstatus" name="status" defaultValue={status} onChange={apply}>
                {meta.statuses.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button className="btn primary" style={{ flex: '0 0 auto' }}>
            Dikhao
          </button>
          <Link className="btn" style={{ flex: '0 0 auto' }} to={'/reports/' + meta.name}>
            Saaf karo
          </Link>
        </div>
      </form>
      <Err error={e2} />
      {!r || loading ? (
        <Loader />
      ) : (
        <div className="doc rep" style={{ maxWidth: 'none' }}>
          <div className="rep-head">
            <div>
              <h1>{r.title}</h1>
              <p>
                {s.shop.name}
                {r.dated ? ` · ${dmy(r.from)} se ${dmy(r.to)}` : ` · ${dmy(t)} tak`}
                {on.length ? ' · ' + on.join(' · ') : ''}
              </p>
            </div>
            <div className="noprint">
              <label htmlFor="rfind" className="muted" style={{ fontSize: 12 }}>
                Is report mein dhoondo
              </label>
              <input
                id="rfind"
                type="search"
                placeholder="koi bhi shabd / number"
                value={find}
                onChange={e => {
                  setFind(e.target.value);
                  setCap(CAP);
                }}
              />
            </div>
          </div>
          {r.summary.length > 0 && (
            <div className="rep-sum">
              {r.summary.map(([l, v]) => (
                <div key={l}>
                  <span>{l}</span>
                  <b>{v}</b>
                </div>
              ))}
            </div>
          )}
          {!rows && <p className="muted">Is filter mein kuch nahi mila. Tareekh ya filter badal kar dekho.</p>}
          {r.sections.map((sec, si) => {
            const idx = sec.rows.map((_, i) => i).filter(i => !f || sec.rows[i].join(' ').toLowerCase().includes(f));
            return (
              <div key={si}>
                {sec.title && (
                  <div className="sec">
                    {sec.title} <small className="muted">({idx.length})</small>
                  </div>
                )}
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        {sec.columns.map((c, i) => (
                          <th key={i}>{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {!idx.length && (
                        <tr>
                          <td colSpan={sec.columns.length} style={{ color: 'var(--muted)' }}>
                            Kuch nahi
                          </td>
                        </tr>
                      )}
                      {idx.slice(0, cap).map(ri => (
                        <tr key={ri}>
                          {sec.rows[ri].map((c, i) => (
                            <td key={i} className={isMoney(c) ? 'n' : ''}>
                              {i === 0 && sec.links?.[ri] ? <Link to={sec.links[ri]}>{c}</Link> : c}
                            </td>
                          ))}
                        </tr>
                      ))}
                      {sec.total && (
                        <tr className="total">
                          {sec.total.map((c, i) => (
                            <td key={i} className={isMoney(c) ? 'n' : ''}>
                              {c}
                            </td>
                          ))}
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {idx.length > cap && (
                  <p className="rep-more">
                    {cap} / {idx.length} line dikh rahi hain.{' '}
                    <button type="button" className="btn small noprint" onClick={() => setCap(cap + CAP)}>
                      Aur {Math.min(CAP, idx.length - cap)} dikhao
                    </button>{' '}
                    <span className="muted">Poori report: Excel download.</span>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
