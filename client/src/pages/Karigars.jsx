// All karigars with how much metal / money is pending with each, plus a form to add one.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Table, Top } from '../components/ui.jsx';
import { M, W, formData } from '../utils/format.js';

export const KG = mg => `${mg < 0 ? '−' : ''}${W(Math.abs(mg))} g`;
export const kgBal = k => [k.gold_mg && `Gold ${KG(k.gold_mg)}`, k.silver_mg && `Chandi ${KG(k.silver_mg)}`].filter(Boolean).join(' · ') || '—';

export default function Karigars() {
  const { canWrite } = useMe();
  const nav = useNavigate();
  const { data, error } = useLoad(() => api.get('/karigars'), []);
  const [msg, setMsg] = useState('');
  if (error) return <Err error={error} />;
  if (!data) return <Loader />;
  const add = async e => {
    e.preventDefault();
    try {
      const r = await api.post('/karigars', formData(e.currentTarget));
      nav('/karigars/' + r.id);
    } catch (x) {
      setMsg(x.message);
    }
  };
  return (
    <>
      <Top title="Karigar khata" />
      <div className="grid g2 split" style={{ alignItems: 'start' }}>
        <div className="card">
          <p className="muted" style={{ marginTop: 0 }}>
            Fine weight mein hisaab: karigar ke paas kitna sona/chandi baaki hai, aur unki kitni majdoori dena baaki hai.
          </p>
          <Table
            cols={['Karigar', 'Mobile', 'Metal unke paas (fine)', 'Majdoori dena']}
            num={[3]}
            empty={canWrite ? 'Abhi koi karigar nahi. "Naya karigar" form se jodo.' : 'Abhi koi karigar nahi.'}
          >
            {data.map(k => (
              <tr key={k.id}>
                <td>
                  <Link to={'/karigars/' + k.id}>{k.name}</Link>
                  {k.active === false && <span className="tag">band</span>}
                </td>
                <td>{k.mobile}</td>
                <td>{kgBal(k)}</td>
                <td className="n">{k.money ? M(k.money) : '—'}</td>
              </tr>
            ))}
          </Table>
        </div>
        {canWrite && (
          <form className="card" onSubmit={add}>
            <h2>Naya karigar</h2>
            <div className="grid g2">
              <div>
                <label htmlFor="kn">Naam</label>
                <input id="kn" name="name" required />
              </div>
              <div>
                <label htmlFor="km">Mobile</label>
                <input id="km" name="mobile" inputMode="numeric" maxLength={10} />
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <label htmlFor="knote">Note (kaam, pata)</label>
              <input id="knote" name="note" />
            </div>
            {msg && <p className="err">{msg}</p>}
            <button className="btn primary">Karigar jodo</button>
          </form>
        )}
      </div>
    </>
  );
}
