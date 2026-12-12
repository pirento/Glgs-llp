// One kharid voucher, printable. Owner: cancel, edit, delete.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Top, sureDelete } from '../components/ui.jsx';
import DocHeader, { SignBox } from '../components/DocHeader.jsx';
import { M, W, dmy, dt, formData, MODE_NAME } from '../utils/format.js';

export default function PurchaseView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { isOwner } = useMe();
  const { data, error, reload } = useLoad(() => api.get('/purchases/' + id), [id]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [perr, setPerr] = useState('');
  if (error) return <Err error={error} />;
  if (!data) return <Loader />;
  const { purchase: p, settings: s, words } = data;
  const cancelled = p.status === 'cancelled';
  const del = async () => {
    const word = sureDelete(`Voucher ${p.number}`);
    if (!word) return;
    try {
      await api.del('/purchases/' + id, word);
      nav('/purchases');
    } catch (x) {
      alert(x.message);
    }
  };
  return (
    <>
      <Top title={'Voucher ' + p.number}>
        <button className="btn dark" onClick={() => print()}>
          Print / PDF
        </button>
        {!cancelled && isOwner && (
          <>
            <button className="btn danger" onClick={() => setCancelOpen(true)}>
              Cancel
            </button>
            <Link className="btn" to={`/purchases/${p.id}/edit`}>
              Badlo (edit)
            </Link>
          </>
        )}
        {isOwner && (
          <button className="btn danger" onClick={del}>
            Delete
          </button>
        )}
      </Top>
      {p.edited_at && <p className="muted noprint">Badla gaya: {dt(p.edited_at)} (purana roop Audit log mein)</p>}
      {cancelOpen && (
        <form
          className="card row noprint"
          onSubmit={async e => {
            e.preventDefault();
            try {
              await api.post(`/purchases/${id}/cancel`, formData(e.currentTarget));
              setCancelOpen(false);
              reload();
            } catch (x) {
              setPerr(x.message);
            }
          }}
        >
          <div>
            <label htmlFor="pcr">Cancel ka kaaran</label>
            <input id="pcr" name="reason" required autoFocus />
          </div>
          <button className="btn danger" style={{ flex: '0 0 auto' }}>
            Pakka cancel
          </button>
          <span className="err">{perr}</span>
        </form>
      )}
      <article className="doc inv">
        {cancelled && <div className="stamp">CANCELLED</div>}
        <DocHeader
          s={s}
          title="Purchase Voucher"
          pairs={[
            ['Voucher No.', p.number],
            ['Date', dmy(p.date)],
            ['Test', p.test_method],
          ]}
        />
        <div className="box cols bill-to">
          <div>
            <span className="lbl">Bechne wala (seller)</span>
            <div className="cust">{p.name}</div>
            <div>Mobile: {p.mobile}</div>
          </div>
          <div>{p.id_last4 && 'ID proof: xxxx' + p.id_last4}</div>
        </div>
        <div className="box">
          <table className="items">
            <thead>
              <tr>
                <th>#</th>
                <th>Item</th>
                <th>Metal</th>
                {['Gross wt', 'Less wt', 'Net wt', 'Purity %', 'Wastage/cut', 'Fine wt', 'Rate ₹/g', 'Value ₹'].map(h => (
                  <th key={h} className="n">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.data.lines.map((o, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{o.desc}</td>
                  <td>{o.metal_type === 'gold' ? 'Gold' : 'Silver'}</td>
                  <td className="n">{W(o.gross_mg)}</td>
                  <td className="n">{W(o.less_mg)}</td>
                  <td className="n">{W(o.net_mg)}</td>
                  <td className="n">{(o.purity_bp / 100).toFixed(2)}</td>
                  <td className="n">{o.cut_type === 'g' ? W(o.cut) + ' g' : o.cut / 100 + '%'}</td>
                  <td className="n">{W(o.fine_mg)}</td>
                  <td className="n">{M(o.rate)}</td>
                  <td className="n">{M(o.value)}</td>
                </tr>
              ))}
              <tr className="total">
                <td />
                <td colSpan={9}>Total (round)</td>
                <td className="n">₹ {M(p.total)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="box cols sum">
          <div>
            <span className="lbl">Amount in words</span>
            <p className="words">{words}</p>
          </div>
          <div className="amounts">
            <table>
              <tbody>
                {p.data.payments.length ? (
                  p.data.payments.map((x, i) => (
                    <tr key={i}>
                      <td>Paid: {MODE_NAME[x.mode]}</td>
                      <td className="n">{M(x.amount)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td>Paid</td>
                    <td className="n">abhi nahi</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        <div className="box cols bottom two">
          <div>
            Maine upar likha saamaan apni marzi se becha hai aur ye mera apna hai.
            <div className="signspace" />
            <b>Bechne wale ka sign</b>
          </div>
          <SignBox s={s} />
        </div>
        <p className="decl">GST: aam aadmi se purana gehna kharid par RCM nahi.</p>
      </article>
    </>
  );
}
