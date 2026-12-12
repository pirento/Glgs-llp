// Grahak / party list (search, archived, paged) and "nayi party".
import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useQueryForm } from '../hooks/useQueryForm.js';
import { Err, Loader, Table, Top } from '../components/ui.jsx';
import Pager from '../components/Pager.jsx';
import { M, formData } from '../utils/format.js';

export const balText = b => (b > 0 ? `₹${M(b)} lena` : b < 0 ? `₹${M(-b)} dena` : '—');

export default function Parties() {
  const { canWrite } = useMe();
  const nav = useNavigate();
  const { params, page, key, submit, setPage } = useQueryForm();
  const { data, error } = useLoad(() => api.getFull('/parties', { ...params, page }), [key]);
  const [msg, setMsg] = useState('');
  return (
    <>
      <Top title="Grahak / party" />
      <div className="grid g2 split" style={{ alignItems: 'start' }}>
        <div className="card">
          <form className="row" onSubmit={submit}>
            <div>
              <label htmlFor="pq">Naam ya mobile</label>
              <input id="pq" name="q" defaultValue={params.q} />
            </div>
            <div style={{ flex: '0 0 auto' }}>
              <label htmlFor="parch">Dikhao</label>
              <select id="parch" name="archived" defaultValue={params.archived || ''}>
                <option value="">Chalu party</option>
                <option value="true">Archive ki hui</option>
              </select>
            </div>
            <button className="btn" style={{ flex: '0 0 auto' }}>
              Dhoondo
            </button>
          </form>
          <div style={{ marginTop: 10 }}>
            <Err error={error} />
            {!data ? (
              <Loader />
            ) : (
              <>
                <Table cols={['Naam', 'Mobile', 'Balance']} num={[2]}>
                  {data.data.map(p => (
                    <tr key={p.id}>
                      <td>
                        <Link to={`/parties/${p.id}`}>{p.name}</Link>
                        {p.archived && <span className="tag"> archive</span>}
                      </td>
                      <td>{p.mobile}</td>
                      <td className="n">{balText(p.balance)}</td>
                    </tr>
                  ))}
                </Table>
                <Pager page={page} total={data.meta?.total} onPage={setPage} />
              </>
            )}
          </div>
        </div>
        {canWrite && (
          <form
            className="card"
            onSubmit={async e => {
              e.preventDefault();
              try {
                const r = await api.post('/parties', formData(e.currentTarget));
                nav('/parties/' + r.id);
              } catch (x) {
                setMsg(x.message);
              }
            }}
          >
            <h2>Nayi party</h2>
            <div className="grid g2">
              <div>
                <label htmlFor="na">Naam</label>
                <input id="na" name="name" required />
              </div>
              <div>
                <label htmlFor="nm">Mobile</label>
                <input id="nm" name="mobile" required maxLength={10} inputMode="numeric" />
              </div>
              <div>
                <label htmlFor="nd">Pata</label>
                <input id="nd" name="address" />
              </div>
              <div>
                <label htmlFor="ng">GSTIN</label>
                <input id="ng" name="gstin" maxLength={15} />
              </div>
            </div>
            <p className="err">{msg}</p>
            <button className="btn primary">Party jodo</button>
          </form>
        )}
      </div>
    </>
  );
}
