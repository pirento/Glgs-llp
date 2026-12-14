// Udhaar register: totals on top, then one line per grahak with baaki. Filter, search, sort (kept for the session).
// /udhaar/:id opens that grahak's profile (with "Jama" open when coming from the Jama button).
import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, download } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useSettings } from '../hooks/useSettings.js';
import { Err, Loader, Top, BtnLink } from '../components/ui.jsx';
import Profile from '../components/Profile.jsx';
import { NEXT, TODO, RemindButton, vaadaText, UdhaarAddForm } from '../components/udhaar.jsx';
import { RegisterDoc, gaonList } from '../components/Register.jsx';
import { M, dmy } from '../utils/format.js';

const FILTERS = {
  todo: ['Aaj ka kaam', u => TODO.includes(u.next)],
  all: ['Sab', () => true],
  overdue: ['Overdue', u => u.overdue],
  vaada: ['Vaada wale', u => u.promise && u.next !== 'ok'],
};
// Column sort: key -> [value of a line, first direction]. Empty values (no vaada / no jama) always go last.
const SORTS = {
  name: [u => String(u.name).toLowerCase(), 1],
  gaon: [u => String(u.village || '').toLowerCase() || null, 1],
  balance: [u => u.balance, -1],
  days: [u => u.oldestDays ?? 0, -1],
  vaada: [u => (u.promise && u.next !== 'ok' ? String(u.promise.promise_date).slice(0, 10) : null), 1],
  paid: [u => (u.lastPaid ? String(u.lastPaid.date).slice(0, 10) : null), -1],
};
const PAGE = 200;
const ss = (k, v) => (v === undefined ? sessionStorage.getItem(k) || '' : sessionStorage.setItem(k, v));

export default function Udhaar() {
  const { id } = useParams();
  const loc = useLocation();
  if (id)
    return (
      <>
        <div className="noprint">
          <BtnLink to="/udhaar" small>
            ← Udhaar register
          </BtnLink>
        </div>
        <div style={{ marginTop: 12 }}>
          <Profile id={id} openJama={!!loc.state?.jama} backTo="/udhaar" />
        </div>
      </>
    );
  return <Register />;
}

function Register() {
  const { canWrite } = useMe();
  const S = useSettings();
  const nav = useNavigate();
  const { data, error, reload } = useLoad(() => api.get('/udhaar'), []);
  const all = useMemo(() => (data || []).filter(u => u.balance > 0), [data]);
  const todo = all.filter(u => TODO.includes(u.next));
  const [f, setF] = useState(() => (FILTERS[ss('uf')] ? ss('uf') : ''));
  const [q, setQ] = useState(ss('uq'));
  const [gaon, setGaon] = useState(ss('ug'));
  const [byGaon, setByGaon] = useState(false);
  const [sort, setSort] = useState(() => {
    const [k, d] = ss('us').split(':');
    return SORTS[k] ? [k, Number(d)] : ['', 0];
  });
  const [shown, setShown] = useState(PAGE);
  const [adding, setAdding] = useState(false);
  const loc = useLocation();
  useEffect(() => setAdding(!!loc.state?.add), [loc.key, loc.state]); // menu "Udhaar jodo" opens the form
  if (error) return <Err error={error} />;
  if (!data || !S) return <Loader />;
  const filter = f || (todo.length ? 'todo' : 'all');
  const sum = list => list.reduce((x, u) => x + u.balance, 0);
  const s = q.trim().toLowerCase();
  const villages = gaonList(all);
  const rows = all
    .filter(FILTERS[filter][1])
    .filter(u => !gaon || u.village === gaon)
    .filter(u => !s || String(u.name).toLowerCase().includes(s) || String(u.mobile).includes(s));
  const doPrint = g => {
    flushSync(() => setByGaon(g));
    print();
  };
  const [sk, sd] = sort;
  if (sk) {
    const v = SORTS[sk][0];
    rows.sort((a, b) => {
      const x = v(a),
        y = v(b);
      return x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? -sd : sd;
    });
  }
  const setSortKey = k => {
    const n = [k, sk === k ? -sd : SORTS[k][1]];
    ss('us', n.join(':'));
    setSort(n);
  };
  const Th = ({ k, label, cls = '' }) => (
    <th className={cls} aria-sort={sk === k ? (sd > 0 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="sortb" onClick={() => setSortKey(k)}>
        {label}
      </button>
    </th>
  );
  return (
    <>
      <Top title="Udhaar">
        {canWrite && (
          <button className="btn primary" onClick={() => setAdding(a => !a)}>
            + Udhaar jodo
          </button>
        )}
        <button className="btn" onClick={() => download('/reports/udhaar', { format: 'csv' }).catch(x => alert(x.message))}>
          Excel
        </button>
        <button className="btn" onClick={() => doPrint(false)}>
          Print / PDF
        </button>
        <button className="btn" onClick={() => doPrint(true)}>
          Gaon-wise print
        </button>
      </Top>
      {adding && <UdhaarAddForm onClose={() => setAdding(false)} onDone={r => nav('/udhaar/' + r.party_id)} />}
      <RegisterDoc
        s={S}
        title="Udhaar Register"
        byGaon={byGaon}
        rows={rows}
        filter={[FILTERS[filter][0], gaon && 'Gaon: ' + gaon, q.trim() && `"${q.trim()}"`].filter(Boolean).join(' · ')}
        pairs={[['Kul baaki', '₹ ' + M(sum(rows))]]}
        cols={[
          { h: 'Grahak', v: u => u.name, w: true },
          { h: 'Mobile', v: u => u.mobile },
          { h: 'Gaon', v: u => u.village },
          { h: 'Baaki ₹', v: u => M(u.balance), n: true, sum: l => M(sum(l)) },
          { h: 'Din', v: u => u.oldestDays ?? 0, n: true },
          { h: 'Haalat', v: u => [u.overdue && 'Overdue', NEXT[u.next][0]].filter(Boolean).join(' · '), w: true },
          { h: 'Vaada', v: u => (u.promise && u.next !== 'ok' ? vaadaText(u) : ''), w: true },
          { h: 'Aakhri jama', v: u => (u.lastPaid ? `₹${M(u.lastPaid.amount)} · ${dmy(u.lastPaid.date)}` : '') },
        ]}
      />
      <div className="grid g4 ukpi noprint" style={{ marginBottom: 16 }}>
        <div className="kpi dark">
          <span>Kul udhaar baaki</span>
          <b>₹{M(sum(all))}</b>
          <small>{all.length} grahak</small>
        </div>
        <div className="kpi">
          <span>Overdue (due date nikal gayi)</span>
          <b>₹{M(sum(all.filter(u => u.overdue)))}</b>
          <small>{all.filter(u => u.overdue).length} grahak</small>
        </div>
        <div className="kpi">
          <span>Aaj ka kaam</span>
          <b>{todo.length} grahak</b>
          <small>
            Yaad dilana {all.filter(u => u.next === 'remind').length} · vaada {all.filter(u => u.next.startsWith('promise')).length}
          </small>
        </div>
        <div className="kpi">
          <span>Vaade aage ke</span>
          <b>{all.filter(u => u.next === 'wait').length} grahak</b>
          <small>₹{M(sum(all.filter(u => u.next === 'wait')))} aane wala</small>
        </div>
      </div>
      <div className="card noprint">
        <div className="ubar">
          <div className="toolbar" role="radiogroup" aria-label="Kaunse dikhayein">
            {Object.entries(FILTERS).map(([k, [label, fn]]) => (
              <label className="pill" key={k}>
                <input
                  type="radio"
                  name="uf"
                  value={k}
                  checked={k === filter}
                  onChange={() => {
                    ss('uf', k);
                    setF(k);
                    setShown(PAGE);
                  }}
                />{' '}
                {label} ({all.filter(fn).length})
              </label>
            ))}
          </div>
          <div className="only-stack">
            <label htmlFor="usort" className="sr">
              Kram
            </label>
            <select
              id="usort"
              value={sk ? `${sk}:${sd}` : ''}
              onChange={e => {
                const [k, d] = e.target.value.split(':');
                ss('us', e.target.value);
                setSort(k ? [k, Number(d)] : ['', 0]);
              }}
            >
              <option value="">Kram: jaisa hai</option>
              <option value="balance:-1">Baaki: zyada pehle</option>
              <option value="balance:1">Baaki: kam pehle</option>
              <option value="days:-1">Din: purana pehle</option>
              <option value="name:1">Naam: A-Z</option>
              <option value="gaon:1">Gaon: A-Z</option>
              <option value="vaada:1">Vaada: jaldi wala pehle</option>
              <option value="paid:-1">Aakhri jama: naya pehle</option>
            </select>
          </div>
          <div>
            <label htmlFor="ug" className="sr">
              Gaon
            </label>
            <select
              id="ug"
              value={gaon}
              onChange={e => {
                ss('ug', e.target.value);
                setGaon(e.target.value);
                setShown(PAGE);
              }}
            >
              <option value="">Sab gaon</option>
              {villages.map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="uq" className="sr">
              Naam ya mobile
            </label>
            <input
              id="uq"
              type="search"
              placeholder="Naam ya mobile se dhoondo"
              value={q}
              onChange={e => {
                ss('uq', e.target.value);
                setQ(e.target.value);
                setShown(PAGE);
              }}
            />
          </div>
        </div>
        <p className="muted noprint" style={{ margin: '8px 0 0' }}>
          Line par click karo: grahak ka poora khata khulega. Paisa aaye to <b>Jama</b> dabao.
          <span className="hide-stack"> Column ka naam (Baaki, Din…) dabao to us hisaab se line lagengi.</span>
        </p>
        <div className="scroll">
          <table className="ureg xl">
            <thead>
              <tr>
                <th className="sn">#</th>
                <Th k="name" label="Grahak" cls="nm" />
                <Th k="gaon" label="Gaon" />
                <Th k="balance" label="Baaki ₹" cls="n" />
                <Th k="days" label="Din" cls="n" />
                <th>Haalat</th>
                <Th k="vaada" label="Vaada" cls="opt" />
                <Th k="paid" label="Aakhri jama" cls="opt" />
                <th className="noprint">
                  <span className="sr">Kaam</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.length ? (
                rows.slice(0, shown).map((u, i) => {
                  const [label, cls] = NEXT[u.next];
                  return (
                    <tr key={u.id} onClick={e => !e.target.closest('a, button') && nav('/udhaar/' + u.id)}>
                      <td className="sn">{i + 1}</td>
                      <td className="nm">
                        <Link to={`/udhaar/${u.id}`}>
                          <b>{u.name}</b>
                        </Link>
                        <br />
                        <small className="muted">{u.mobile}</small>
                      </td>
                      <td>{u.village}</td>
                      <td className="n">
                        <b>{M(u.balance)}</b>
                      </td>
                      <td className="n">{u.oldestDays ?? 0}</td>
                      <td className="wrap">
                        {u.overdue && <span className="tag bad">Overdue </span>}
                        {label && <span className={`tag ${cls}`}>{label}</span>}
                      </td>
                      <td className="opt">{u.promise && u.next !== 'ok' ? vaadaText(u) : '—'}</td>
                      <td className="opt">
                        {u.lastPaid ? (
                          <>
                            ₹{M(u.lastPaid.amount)}
                            <br />
                            <small className="muted">{dmy(u.lastPaid.date)}</small>
                          </>
                        ) : (
                          <span className="muted">kuch nahi</span>
                        )}
                      </td>
                      <td className="noprint">
                        <div className="uacts">
                          <RemindButton u={u} S={S} canWrite={canWrite} onSent={reload} />
                          {canWrite && (
                            <Link className="btn small" to={`/udhaar/${u.id}`} state={{ jama: true }}>
                              Jama
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={9} className="muted">
                    {filter === 'todo' ? 'Aaj kisi ko yaad dilana nahi hai' : 'Koi grahak nahi mila'}
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <th colSpan={3}>Kul ({rows.length} grahak)</th>
                  <th className="n">{M(sum(rows))}</th>
                  <th colSpan={5} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {rows.length > shown && (
          <p className="umore">
            {shown} / {rows.length} grahak dikh rahe hain.{' '}
            <button type="button" className="btn noprint" onClick={() => setShown(n => n + PAGE)}>
              Aur {Math.min(PAGE, rows.length - shown)} dikhao
            </button>{' '}
            <span className="muted">Poori list: Excel. Kisi ko dhoondna ho to upar naam ya mobile likho.</span>
          </p>
        )}
      </div>
    </>
  );
}
