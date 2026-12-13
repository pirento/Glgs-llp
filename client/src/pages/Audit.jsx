// Owner: who did what, newest first, with filters. Nobody can change or delete this log.
import { Fragment } from 'react';
import { useQueryForm } from '../hooks/useQueryForm.js';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { Err, Loader, Table, Top } from '../components/ui.jsx';
import Pager from '../components/Pager.jsx';
import { dt } from '../utils/format.js';

const LIMIT = 100;
// One value of a log entry in words: "old → new" for a change, plain text for the rest.
const val = v => {
  if (v == null || v === '') return '—';
  if (typeof v !== 'object') return String(v);
  const k = Object.keys(v);
  if (k.length === 2 && 'from' in v && 'to' in v) return `${val(v.from)} → ${val(v.to)}`;
  if (Array.isArray(v)) return v.map(val).join(' · ');
  return k.map(x => `${x} ${val(v[x])}`).join(', ');
};
// The log detail as a key / value list; a long one (a deleted bill's full copy) stays folded until opened.
function Detail({ d }) {
  if (d == null || d === '') return null;
  if (typeof d !== 'object') return String(d);
  const rows = Object.entries(d);
  if (!rows.length) return null;
  const list = (
    <dl className="kv">
      {rows.map(([k, v]) => (
        <Fragment key={k}>
          <dt>{k}</dt>
          <dd>{val(v)}</dd>
        </Fragment>
      ))}
    </dl>
  );
  return rows.length > 4 ? (
    <details>
      <summary>{rows.length} cheezein dekho</summary>
      {list}
    </details>
  ) : (
    list
  );
}

export default function Audit() {
  const { params, page, key, submit, setPage } = useQueryForm();
  const { data, error } = useLoad(() => Promise.all([api.getFull('/audit', { ...params, limit: LIMIT }), api.get('/users')]), [key]);
  if (error) return <Err error={error} />;
  if (!data) return <Loader />;
  const [{ data: rows, meta }, users] = data;
  return (
    <>
      <Top title="Audit log" />
      <form className="card row filters" key={key} onSubmit={submit}>
        <div>
          <label htmlFor="af">Se</label>
          <input id="af" type="date" name="from" defaultValue={params.from} />
        </div>
        <div>
          <label htmlFor="at">Tak</label>
          <input id="at" type="date" name="to" defaultValue={params.to} />
        </div>
        <div>
          <label htmlFor="au">Kisne</label>
          <select id="au" name="user" defaultValue={params.user || ''}>
            <option value="">Sab</option>
            {users.map(u => (
              <option key={u.id} value={u.id}>
                {u.name || u.email}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="aa">Kya</label>
          <select id="aa" name="action" defaultValue={params.action || ''}>
            <option value="">Sab</option>
            {meta.actions.map(a => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="aq">Dhoondo (id, naam)</label>
          <input id="aq" name="q" type="search" defaultValue={params.q} />
        </div>
        <button className="btn primary" style={{ flex: '0 0 auto' }}>
          Dikhao
        </button>
      </form>
      <div className="card">
        <p className="muted">Ye log koi badal ya mita nahi sakta. Kul {meta.total} entry.</p>
        <Table cols={['Kab', 'Kisne', 'Kya', 'Kis par', 'Detail']}>
          {rows.map(a => (
            <tr key={a.id}>
              <td>{dt(a.created_at)}</td>
              <td>{a.user_name}</td>
              <td>{a.action}</td>
              <td>
                {a.entity} <span className="sub">{a.entity_id}</span>
              </td>
              <td className="wide-cell detail">
                <Detail d={a.detail} />
              </td>
            </tr>
          ))}
        </Table>
        <Pager page={page} total={meta.total} limit={LIMIT} onPage={setPage} />
      </div>
    </>
  );
}
