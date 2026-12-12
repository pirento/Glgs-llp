// One advance: printable receipt, where it was used, what is left; WhatsApp, bill with it, edit, give back, delete.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useSettings } from '../hooks/useSettings.js';
import { Err, Loader, Table, Top, WaButton, sureDelete } from '../components/ui.jsx';
import DocHeader from '../components/DocHeader.jsx';
import { AdvTag } from '../components/advance.jsx';
import { M, W, dmy, dt, formData, MODES, MODE_NAME, metalName } from '../utils/format.js';

export default function AdvanceView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { isOwner, canWrite } = useMe();
  const S = useSettings();
  const { data: a, error, reload } = useLoad(() => api.get('/advances/' + id), [id]);
  const [back, setBack] = useState(false);
  const [err, setErr] = useState('');
  if (error) return <Err error={error} />;
  if (!a || !S) return <Loader />;
  const waText =
    `${S.shop.name}: ${a.name} ji, aapka advance ₹${M(a.amount)} mila (${a.number}, ${dmy(a.date)}).` +
    (a.rate
      ? ` ${metalName(a.metal)} ${a.purity} ₹${M(a.rate)}/g par ${W(a.weight_mg)} g ka rate fix${a.valid_till ? ', ' + dmy(a.valid_till) + ' tak' : ''}.`
      : '') +
    ` Abhi bacha: ₹${M(a.left)}. Dhanyavaad.`;
  const unused = !a.uses.length;
  const del = async () => {
    const word = sureDelete(`Advance ${a.number} (₹${M(a.amount)}, ${a.name})`);
    if (!word) return;
    try {
      await api.del('/advances/' + a.id, word);
      nav('/advances');
    } catch (x) {
      alert(x.message);
    }
  };
  return (
    <>
      <Top title={'Advance ' + a.number}>
        <button className="btn dark" onClick={() => print()}>
          Receipt print / PDF
        </button>
        <WaButton mobile={a.mobile} text={waText} />
        {a.status === 'chalu' && canWrite && (
          <button
            className="btn primary"
            onClick={() =>
              nav('/new/invoice', {
                state: { prefill: { customer: { name: a.name, mobile: a.mobile, address: a.party?.address || '' }, advance: { id: a.id } } },
              })
            }
          >
            Bill banao (is advance se)
          </button>
        )}
        {isOwner && !a.refund_date && (
          <Link className="btn" to={`/advances/${a.id}/edit`}>
            Badlo
          </Link>
        )}
        {isOwner && a.status === 'chalu' && (
          <button className="btn danger" onClick={() => setBack(true)}>
            Wapas do
          </button>
        )}
        {isOwner && unused && !a.refund_date && (
          <button className="btn danger" onClick={del}>
            Delete
          </button>
        )}
      </Top>
      {a.edited_at && <p className="muted noprint">Badla gaya: {dt(a.edited_at)} (purana roop Audit log mein)</p>}
      {back && (
        <form
          className="card noprint"
          onSubmit={async e => {
            e.preventDefault();
            if (!confirm(`${a.name} ko ₹${M(a.left)} wapas dena pakka? Advance band ho jayega.`)) return;
            try {
              await api.post(`/advances/${a.id}/refund`, formData(e.currentTarget));
              setBack(false);
              reload();
            } catch (x) {
              setErr(x.message);
            }
          }}
        >
          <h2>Advance wapas do: ₹{M(a.left)}</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Bacha hua poora paisa grahak ko wapas jayega aur ye advance band ho jayega{a.rate && ' (rate fix bhi khatam)'}.
          </p>
          <div className="row">
            <div>
              <label htmlFor="rb-m">Kaise diya</label>
              <select id="rb-m" name="mode">
                {MODES.map(m => (
                  <option key={m} value={m}>
                    {MODE_NAME[m]}
                  </option>
                ))}
              </select>
            </div>
            <button className="btn danger" style={{ flex: '0 0 auto' }}>
              Wapas diya
            </button>
            <button type="button" className="btn" style={{ flex: '0 0 auto' }} onClick={() => setBack(false)}>
              Rehne do
            </button>
          </div>
          <p className="err">{err}</p>
        </form>
      )}
      <div className="doc inv">
        <DocHeader
          s={S}
          title="Advance Receipt"
          pairs={[
            ['Receipt No.', a.number],
            ['Date', dmy(a.date)],
          ]}
        />
        <div className="box cols bill-to">
          <div>
            <span className="lbl">Grahak</span>
            <div className="cust">
              <Link to={`/parties/${a.party_id}`}>{a.name}</Link>
            </div>
            <div>{[a.mobile, a.party?.address].filter(Boolean).join(' · ')}</div>
          </div>
          <div>
            <span className="lbl">Rate fix</span>
            {a.rate ? (
              <>
                <div className="cust">
                  {metalName(a.metal)} {a.purity} · ₹{M(a.rate)}/g
                </div>
                <div>
                  {W(a.weight_mg)} g{a.valid_till && ' · ' + dmy(a.valid_till) + ' tak'}
                </div>
              </>
            ) : (
              <div>Nahi (sirf advance)</div>
            )}
            <div style={{ marginTop: 4 }}>
              <AdvTag a={a} />
            </div>
          </div>
        </div>
        <div className="box" style={{ padding: '8px 12px' }}>
          <Table cols={['Date', 'Kya', 'Gram (rate fix)', 'Rakam ₹']} num={[2, 3]}>
            <tr>
              <td>{dmy(a.date)}</td>
              <td>
                Advance mila ({MODE_NAME[a.mode] || a.mode}){a.note && ' · ' + a.note}
              </td>
              <td className="n">{a.rate ? W(a.weight_mg) : ''}</td>
              <td className="n">{M(a.amount)}</td>
            </tr>
            {a.uses.map(x => (
              <tr key={x._id}>
                <td>{dmy(x.date)}</td>
                <td>
                  Bill <Link to={`/bills/${x.invoice_id?._id}`}>{x.invoice_id?.number}</Link> mein laga
                  {x.cancelled && <span className="tag bad"> bill cancel, wapas khula</span>}
                </td>
                <td className="n">{x.fixed_mg ? '− ' + W(x.fixed_mg) : ''}</td>
                <td className="n">{x.amount ? '− ' + M(x.amount) : ''}</td>
              </tr>
            ))}
            {a.refund_date && (
              <tr>
                <td>{dmy(a.refund_date)}</td>
                <td>Wapas diya ({MODE_NAME[a.refund_mode] || a.refund_mode})</td>
                <td className="n" />
                <td className="n">− {M(a.refunded)}</td>
              </tr>
            )}
            <tr className="total">
              <td />
              <td>
                <b>Bacha</b>
              </td>
              <td className="n">
                <b>{a.rate ? W(a.left_mg) : ''}</b>
              </td>
              <td className="n">
                <b>{M(Math.max(a.left, 0))}</b>
              </td>
            </tr>
          </Table>
          <p className="sub" style={{ margin: '8px 0 0' }}>
            Rate fix sirf upar likhe gram{a.valid_till && ' aur tareekh'} tak. Bill banate waqt ye advance bill mein jud jayega.
          </p>
        </div>
        <div className="box cols" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div className="sub">Grahak ke sign</div>
          <div style={{ textAlign: 'right' }}>
            For {S.shop.name}
            <br />
            <br />
            <b>Authorized Signatory</b>
          </div>
        </div>
      </div>
    </>
  );
}
