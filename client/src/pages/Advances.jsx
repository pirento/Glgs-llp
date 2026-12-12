// Advance / rate fix list: totals, filter by status, search.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Table, Top, BtnLink } from '../components/ui.jsx';
import { AdvTag, AdvLeft, advFix, expired } from '../components/advance.jsx';
import { M, W, dmy } from '../utils/format.js';

export default function Advances() {
  const { canWrite } = useMe();
  const [st, setSt] = useState(sessionStorage.getItem('advf') || 'chalu');
  const [q, setQ] = useState(sessionStorage.getItem('advq') || '');
  const [qs, setQs] = useState(q);
  const { data, error } = useLoad(() => Promise.all([api.get('/advances', { status: st, q: qs }), api.get('/advances', { status: 'chalu' })]), [st, qs]);
  if (error) return <Err error={error} />;
  if (!data) return <Loader />;
  const [rows, open] = data;
  const mg = m => open.filter(a => a.metal === m).reduce((s, a) => s + a.left_mg, 0);
  return (
    <>
      <Top title="Advance / rate fix">
        {canWrite && (
          <BtnLink to="/advances/new" kind="primary">
            + Naya advance
          </BtnLink>
        )}
      </Top>
      <p className="muted" style={{ marginTop: -6 }}>
        Grahak abhi paisa deta hai, aur chahe to aaj ka rate kuch gram ke liye fix ho jata hai. Bill banate waqt "Advance / rate fix" chuno: paisa bill mein jud
        jata hai aur fix wale gram par wahi rate lagta hai.
      </p>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="kpi dark">
          <span>Chalu advance</span>
          <b>{open.length}</b>
          <small>{new Set(open.map(a => String(a.party_id))).size} grahak</small>
        </div>
        <div className="kpi">
          <span>Kul bacha paisa (grahak ka)</span>
          <b>₹{M(open.reduce((s, a) => s + a.left, 0))}</b>
          <small>bill mein lagna baaki</small>
        </div>
        <div className="kpi">
          <span>Gold rate fix bacha</span>
          <b>{W(mg('gold'))} g</b>
          <small>{open.filter(a => a.metal === 'gold' && a.left_mg).length} booking</small>
        </div>
        <div className="kpi">
          <span>Chandi rate fix bacha</span>
          <b>{W(mg('silver'))} g</b>
          <small>{open.filter(expired).length} ki tareekh nikal gayi</small>
        </div>
      </div>
      <div className="card">
        <form
          className="row noprint"
          style={{ alignItems: 'end', marginBottom: 10 }}
          onSubmit={e => {
            e.preventDefault();
            sessionStorage.setItem('advq', q);
            setQs(q);
          }}
        >
          <div className="toolbar" role="radiogroup" aria-label="Haalat" style={{ flex: '3 1 380px' }}>
            {[
              ['chalu', 'Chalu'],
              ['poora', 'Poora laga'],
              ['wapas', 'Wapas diya'],
              ['sab', 'Sab'],
            ].map(([k, l]) => (
              <label className="pill" key={k}>
                <input
                  type="radio"
                  name="status"
                  checked={k === st}
                  onChange={() => {
                    sessionStorage.setItem('advf', k);
                    setSt(k);
                  }}
                />{' '}
                {l}
              </label>
            ))}
          </div>
          <div>
            <label htmlFor="advq">Naam, mobile ya number</label>
            <input id="advq" type="search" value={q} onChange={e => setQ(e.target.value)} />
          </div>
        </form>
        <Table cols={['Advance', 'Date', 'Grahak', 'Rakam', 'Rate fix', 'Bacha', 'Kab tak', 'Haalat']} num={[3, 5]} empty="Is haalat mein koi advance nahi">
          {rows.map(a => (
            <tr key={a.id}>
              <td>
                <Link to={`/advances/${a.id}`}>{a.number}</Link>
              </td>
              <td>{dmy(a.date)}</td>
              <td>
                <Link to={`/parties/${a.party_id}`}>{a.name}</Link>
                <br />
                <small className="muted">{a.mobile}</small>
              </td>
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
      </div>
    </>
  );
}
