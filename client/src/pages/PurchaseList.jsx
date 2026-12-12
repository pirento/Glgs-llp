// List of kharid vouchers (search, dates, paged).
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useQueryForm } from '../hooks/useQueryForm.js';
import { Err, Loader, Table, Top, BtnLink } from '../components/ui.jsx';
import Pager from '../components/Pager.jsx';
import { M, dmy } from '../utils/format.js';

export default function PurchaseList() {
  const { canWrite } = useMe();
  const { params, page, key, submit, setPage } = useQueryForm();
  const { data, error } = useLoad(() => api.getFull('/purchases', { ...params, page }), [key]);
  return (
    <>
      <Top title="Kharid vouchers">
        {canWrite && (
          <BtnLink to="/new/purchase" kind="primary">
            + Naya voucher
          </BtnLink>
        )}
      </Top>
      <form className="card row" onSubmit={submit}>
        <div>
          <label htmlFor="q">Dhoondo (number, naam, mobile)</label>
          <input id="q" name="q" defaultValue={params.q} />
        </div>
        <div>
          <label htmlFor="f">Se</label>
          <input id="f" type="date" name="from" defaultValue={params.from} />
        </div>
        <div>
          <label htmlFor="t">Tak</label>
          <input id="t" type="date" name="to" defaultValue={params.to} />
        </div>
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
            <Table cols={['Number', 'Date', 'Naam', 'Mobile', 'Total', '']} num={[4]}>
              {data.data.map(p => (
                <tr key={p.id}>
                  <td>
                    <Link to={`/purchases/${p.id}`}>{p.number}</Link>
                  </td>
                  <td>{dmy(p.date)}</td>
                  <td>{p.name}</td>
                  <td>{p.mobile}</td>
                  <td className="n">{M(p.total)}</td>
                  <td>{p.status === 'cancelled' && <span className="tag">cancelled</span>}</td>
                </tr>
              ))}
            </Table>
            <Pager page={page} total={data.meta?.total} onPage={setPage} />
          </>
        )}
      </div>
    </>
  );
}
