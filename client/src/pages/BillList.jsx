// Bills or quotations: search, date range, status, paged.
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useQueryForm } from '../hooks/useQueryForm.js';
import { Err, Loader, Table, Top, BtnLink } from '../components/ui.jsx';
import Pager from '../components/Pager.jsx';
import { M, dmy, MODE_NAME } from '../utils/format.js';

const QSTATE = { open: ['Khuli', ''], expired: ['Tareekh nikli', 'bad'], rejected: ['Mana kiya', 'bad'], accepted: ['Bill bana', 'ok'] };

export default function BillList({ kind }) {
  const { canWrite } = useMe();
  const { params, page, key, submit, setPage } = useQueryForm();
  const { data, error } = useLoad(() => api.getFull('/invoices', { kind, ...params, page }), [kind, key]);
  const isInv = kind === 'invoice';
  return (
    <>
      <Top title={isInv ? 'Bills' : 'Quotations'}>
        {canWrite && (
          <BtnLink to={`/new/${kind}`} kind="primary">
            + Naya
          </BtnLink>
        )}
      </Top>
      <form className="card row" onSubmit={submit} key={kind}>
        <div>
          <label htmlFor="q">Dhoondo (number, naam, mobile, rakam)</label>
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
        <div>
          <label htmlFor="st">Status</label>
          <select id="st" name="status" defaultValue={params.status || ''}>
            <option value="">Sab</option>
            <option value="active">Chalu</option>
            {isInv ? (
              <>
                <option value="cancelled">Cancel</option>
                <option value="returned">Wapsi</option>
              </>
            ) : (
              <option value="converted">Invoice bani</option>
            )}
          </select>
        </div>
        <div>
          <label htmlFor="mt">Metal</label>
          <select id="mt" name="metal" defaultValue={params.metal || ''}>
            <option value="">Sab</option>
            <option value="gold">Gold</option>
            <option value="silver">Chandi</option>
          </select>
        </div>
        {isInv && (
          <div>
            <label htmlFor="md">Payment mode</label>
            <select id="md" name="mode" defaultValue={params.mode || ''}>
              <option value="">Sab</option>
              {['cash', 'upi', 'card', 'bank', 'cheque'].map(m => (
                <option key={m} value={m}>
                  {MODE_NAME[m]}
                </option>
              ))}
            </select>
          </div>
        )}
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
            <Table cols={['Number', 'Date', 'Customer', 'Mobile', 'Total', isInv ? 'Udhaar' : 'Dena', 'Staff', 'Status']} num={[4, 5]}>
              {data.data.map(b => (
                <tr key={b.id}>
                  <td>
                    <Link to={`/bills/${b.id}`}>{b.number}</Link>
                  </td>
                  <td>{dmy(b.date)}</td>
                  <td>{b.customer_name}</td>
                  <td>{b.mobile}</td>
                  <td className="n">{M(b.total)}</td>
                  <td className="n">{isInv ? (b.udhaar ? M(b.udhaar) : '') : M(b.payable)}</td>
                  <td>{b.staff}</td>
                  <td>
                    {b.quote_state ? (
                      <span className={`tag ${QSTATE[b.quote_state][1]}`}>{QSTATE[b.quote_state][0]}</span>
                    ) : (
                      b.status !== 'active' && <span className="tag">{b.status}</span>
                    )}
                  </td>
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
