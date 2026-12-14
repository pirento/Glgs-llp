// Payment register: every rupee in or out (bill, khata jama, kharid, wapsi, advance, girvi, karigar, kharcha), with filters and totals.
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useQueryForm } from '../hooks/useQueryForm.js';
import { Err, Loader, Table, Top, BtnLink } from '../components/ui.jsx';
import Pager from '../components/Pager.jsx';
import { M, dmy, MODE_NAME } from '../utils/format.js';

const SOURCE = {
  bill: 'Bill',
  khata: 'Khata jama',
  purchase: 'Kharid',
  return: 'Wapsi',
  advance: 'Advance',
  advance_refund: 'Advance wapas',
  girvi: 'Girvi',
  karigar: 'Karigar',
  kharcha: 'Kharcha',
};
const LIMIT = 100;

export default function Payments() {
  const { params, page, key, submit, setPage } = useQueryForm();
  const { data, error } = useLoad(() => api.getFull('/payments', { ...params, page, limit: LIMIT }), [key]);
  const sel = (id, label, name, opts) => (
    <div>
      <label htmlFor={id}>{label}</label>
      <select id={id} name={name} defaultValue={params[name] || ''}>
        <option value="">Sab</option>
        {Object.entries(opts).map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <>
      <Top title="Payments">
        <BtnLink to="/reports/daybook">Day book</BtnLink>
      </Top>
      <form className="card row" onSubmit={submit}>
        <div>
          <label htmlFor="pq">Dhoondo (number, reference)</label>
          <input id="pq" name="q" defaultValue={params.q} />
        </div>
        <div>
          <label htmlFor="pf">Se</label>
          <input id="pf" type="date" name="from" defaultValue={params.from} />
        </div>
        <div>
          <label htmlFor="pt">Tak</label>
          <input id="pt" type="date" name="to" defaultValue={params.to} />
        </div>
        {sel('pd', 'Aaya / gaya', 'direction', { in: 'Aaya (in)', out: 'Gaya (out)' })}
        {sel('pm', 'Mode', 'mode', { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank/NEFT', cheque: 'Cheque' })}
        {sel('ps', 'Kahan se', 'source', SOURCE)}
        <button className="btn" style={{ flex: '0 0 auto' }}>
          Dhoondo
        </button>
      </form>
      <div className="card">
        <Err error={error} />
        {!data ? (
          <Loader />
        ) : (
          <>
            <p>
              Aaya <b>₹{M(data.meta.in)}</b> · Gaya <b>₹{M(data.meta.out)}</b> · Bacha <b>₹{M(data.meta.in - data.meta.out)}</b>
            </p>
            <Table cols={['Number', 'Date', 'Party', 'Kahan se', 'Mode', 'Aaya', 'Gaya', 'Kisne', '']} num={[5, 6]}>
              {data.data.map(p => (
                <tr key={p.id}>
                  <td>{p.number || '—'}</td>
                  <td>{dmy(p.date)}</td>
                  <td>{p.party ? <Link to={`/parties/${p.party._id}`}>{p.party.name}</Link> : ''}</td>
                  <td>{SOURCE[p.source] || p.source}</td>
                  <td>{MODE_NAME[p.mode] || p.mode}</td>
                  <td className="n">{p.direction === 'in' ? M(p.amount) : ''}</td>
                  <td className="n">{p.direction === 'out' ? M(p.amount) : ''}</td>
                  <td>{p.staff}</td>
                  <td>{p.cancelled && <span className="tag">cancelled</span>}</td>
                </tr>
              ))}
            </Table>
            <Pager page={page} total={data.meta.total} limit={LIMIT} onPage={setPage} />
          </>
        )}
      </div>
    </>
  );
}
