// One bill / quotation: printable document (3 copies), colour / thermal print, WhatsApp,
// owner: cancel, return (credit note), edit, delete. Quotation: convert to invoice, reject / reopen.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Top, WaButton, sureDelete } from '../components/ui.jsx';
import InvoiceDoc, { COPIES } from '../components/InvoiceDoc.jsx';
import { ThermalBill } from '../components/Receipt.jsx';
import { M, W, dmy, dt, fill, formData, MODE_NAME, purText } from '../utils/format.js';
import { usePrintMode } from '../hooks/usePrintMode.js';

const QSTATE = { open: ['Khuli', ''], expired: ['Tareekh nikli', 'bad'], rejected: ['Mana kiya', 'bad'], accepted: ['Bill bana', 'ok'] };

export default function BillView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { isOwner, canWrite } = useMe();
  const { data, error, reload } = useLoad(() => api.get('/invoices/' + id), [id]);
  const [copy, setCopy] = useState(() => sessionStorage.getItem('copy') || COPIES[0]);
  const [panel, setPanel] = useState(null); // 'cancel' | 'return' | 'convert'
  const [perr, setPerr] = useState('');
  const { thermal, toggleThermal, colourPrint } = usePrintMode();
  if (error) return <Err error={error} />;
  if (!data) return <Loader />;
  const { bill: b, payments, open, qr, words, settings: s, creditNotes: cns = [], refundable: given = 0 } = data;
  const isInv = b.kind === 'invoice';
  const closed = b.quote_state === 'rejected' || b.quote_state === 'expired';
  const waText = fill(s.bill.whatsapp, {
    name: b.customer_name || '',
    shop: s.shop.name,
    number: b.number,
    date: dmy(b.date),
    total: M(b.total),
    paid: M(b.payable - open),
    balance: M(isInv ? open : b.payable),
    upi: s.upi.id || '',
    upi_due: isInv && open > 0 ? s.upi.id || '' : '',
    status: !isInv ? '' : open > 0 ? `Shesh ₹${M(open)} jald jama karein.` : 'Aapka poora bhugtan prapt ho gaya hai. Dhanyavaad!',
    address: s.shop.address || '',
  });
  const submit = fn => async e => {
    e.preventDefault();
    setPerr('');
    try {
      await fn(formData(e.currentTarget));
    } catch (x) {
      setPerr(x.message);
    }
  };
  const del = async () => {
    const word = sureDelete(`${isInv ? 'Bill' : 'Quotation'} ${b.number}`);
    if (!word) return;
    try {
      await api.del('/invoices/' + id, word);
      nav(isInv ? '/bills' : '/quotations');
    } catch (x) {
      alert(x.message);
    }
  };
  const quote = async status => {
    try {
      await api.post(`/invoices/${id}/quote-status`, { status });
      reload();
    } catch (x) {
      alert(x.message);
    }
  };
  const qs = !isInv && (b.status !== 'active' ? 'accepted' : b.quote_status === 'rejected' ? 'rejected' : null);
  const back = new Set(b.returned_lines || []); // lines already returned (credit notes)
  const lines = b.data?.calc?.lines || [];
  const modesOf = (f, list) => list.filter(m => f[m]).map(m => ({ mode: m, amount: f[m] }));

  return (
    <>
      <Top title={(isInv ? 'Bill ' : 'Quotation ') + b.number}>
        {isInv && (
          <>
            <label className="sr" htmlFor="copy">
              Copy
            </label>
            <select
              id="copy"
              style={{ width: 'auto' }}
              value={copy}
              onChange={e => {
                sessionStorage.setItem('copy', e.target.value);
                setCopy(e.target.value);
              }}
            >
              {COPIES.map(x => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </>
        )}
        <button className="btn dark" onClick={() => print()}>
          Print / PDF
        </button>
        <button className="btn" onClick={colourPrint}>
          Colour print
        </button>
        <button className={`btn ${thermal ? 'dark' : ''}`} onClick={toggleThermal}>
          80mm thermal
        </button>
        <WaButton mobile={b.mobile} text={waText} />
        {isInv && b.status === 'active' && isOwner && (
          <>
            {!back.size && (
              <button className="btn danger" onClick={() => setPanel('cancel')}>
                Cancel
              </button>
            )}
            <button className="btn danger" onClick={() => setPanel('return')}>
              Wapsi (credit note)
            </button>
          </>
        )}
        {!isInv && b.status === 'active' && canWrite && (
          <>
            <button className="btn primary" onClick={() => setPanel('convert')}>
              Invoice banao
            </button>
            {b.quote_status === 'rejected' ? (
              <button className="btn" onClick={() => quote('open')}>
                Dobara kholo
              </button>
            ) : (
              <button className="btn danger" onClick={() => quote('rejected')}>
                Grahak ne mana kiya
              </button>
            )}
          </>
        )}
        {b.status === 'active' && !back.size && isOwner && (
          <Link className="btn" to={`/bills/${b.id}/edit`}>
            Badlo (edit)
          </Link>
        )}
        {b.status !== 'returned' && !back.size && isOwner && (
          <button className="btn danger" onClick={del}>
            Delete
          </button>
        )}
      </Top>
      {qs && (
        <p className="noprint">
          <span className={`tag ${QSTATE[qs][1]}`}>{QSTATE[qs][0]}</span>
          {b.converted_to && (
            <>
              {' '}
              <Link to={`/bills/${b.converted_to}`}>Bana hua bill dekho →</Link>
            </>
          )}
        </p>
      )}
      {b.from_quotation && (
        <p className="muted noprint">
          <Link to={`/bills/${b.from_quotation}`}>Is bill ki quotation dekho →</Link>
        </p>
      )}
      {b.edited_at && <p className="muted noprint">Badla gaya: {dt(b.edited_at)} (purana roop Audit log mein)</p>}
      {b.status === 'cancelled' && b.cancel_reason && <p className="muted noprint">Cancel ka kaaran: {b.cancel_reason}</p>}
      {cns.length > 0 && (
        <p className="muted noprint">
          Wapsi (credit note):{' '}
          {cns.map((c, i) => (
            <span key={c._id}>
              {i > 0 && ', '}
              <Link to={`/credit-notes/${c._id}`}>{c.number}</Link> ₹{M(c.total)}
            </span>
          ))}
        </p>
      )}
      <div className="noprint">
        {panel === 'cancel' && (
          <form className="card row" onSubmit={submit(async f => (await api.post(`/invoices/${id}/cancel`, f), setPanel(null), reload()))}>
            <div>
              <label htmlFor="cr">Cancel ka kaaran</label>
              <input id="cr" name="reason" required autoFocus />
            </div>
            <button className="btn danger" style={{ flex: '0 0 auto' }}>
              Pakka cancel
            </button>
            <span className="err">{perr}</span>
          </form>
        )}
        {panel === 'return' && (
          <form
            className="card"
            onSubmit={submit(async f => {
              const pick = lines.map((_, i) => i).filter(i => f['l' + i]);
              if (!confirm(`${pick.length} line ki wapsi pakki karni hai? Ye ulta nahi hota.`)) return;
              await api.post(`/invoices/${id}/return`, { reason: f.reason, lines: pick, payments: modesOf(f, ['cash', 'upi', 'bank']) });
              setPanel(null);
              reload();
            })}
          >
            <h2>Bill wapsi (credit note)</h2>
            <p>
              Jo saamaan wapas aaya, wo chuno. Un lines ka GST credit note banega aur gehne stock mein wapas jayenge. Sab chuna to poora bill wapas. Customer ka
              is bill par abhi <b>₹{M(given)}</b> laga hai{b.old_value > 0 && ' (purana gold milakar)'}: isse zyada wapas nahi de sakte.
            </p>
            <div style={{ marginBottom: 8 }}>
              {lines.map((l, i) =>
                back.has(i) ? null : (
                  <label key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input type="checkbox" name={'l' + i} defaultChecked style={{ width: 'auto', minHeight: 0 }} />
                    {l.desc || l.metal_type} {purText(l)}
                    {l.huid ? ` · HUID ${l.huid}` : ''} · {W(l.net_mg)} g · ₹{M(l.amount)} + GST
                  </label>
                ),
              )}
            </div>
            <div className="row">
              <div>
                <label htmlFor="rtr">Kaaran</label>
                <input id="rtr" name="reason" required />
              </div>
              {['cash', 'upi', 'bank'].map(m => (
                <div key={m}>
                  <label htmlFor={`rt-${m}`}>{MODE_NAME[m]} wapas ₹</label>
                  <input id={`rt-${m}`} name={m} inputMode="decimal" />
                </div>
              ))}
            </div>
            <p className="muted">
              {b.party_id
                ? 'Jo wapas nahi diya, wo party ke khate mein "dukaan ko dena" rahega.'
                : 'Is bill mein party nahi hai, isliye poora paisa wapas dena hoga.'}
            </p>
            <button className="btn danger">Pakka wapsi</button> <span className="err">{perr}</span>
          </form>
        )}
        {panel === 'convert' && (
          <form
            className="card"
            onSubmit={submit(async f => {
              const r = await api.post(`/invoices/${id}/convert`, {
                keepQuotationRate: !!f.keep,
                override: !!f.override,
                payments: modesOf(f, ['cash', 'upi', 'card', 'bank']),
              });
              nav('/bills/' + r.id);
            })}
          >
            <h2>Quotation se invoice</h2>
            {closed && (
              <p className="err">
                Ye quotation {b.quote_state === 'rejected' ? 'grahak ne mana kar di thi' : 'ki validity khatam ho chuki hai'}.{' '}
                {isOwner ? 'Phir bhi bill banana hai to neeche tick karo.' : 'Sirf owner bill bana sakta hai.'}
              </p>
            )}
            {closed && isOwner && (
              <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" name="override" required style={{ width: 'auto', minHeight: 0 }} /> Haan, phir bhi bill banao
              </label>
            )}
            <RateCompare lines={b.data?.calc?.lines || []} />
            {isOwner ? (
              <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" name="keep" style={{ width: 'auto', minHeight: 0 }} /> Quotation wala rate rakho (warna aaj ka rate)
              </label>
            ) : (
              <p>Aaj ke rate se invoice banega.</p>
            )}
            <div className="row">
              {['cash', 'upi', 'card', 'bank'].map(m => (
                <div key={m}>
                  <label htmlFor={`v-${m}`}>{MODE_NAME[m]} ₹</label>
                  <input id={`v-${m}`} name={m} inputMode="decimal" />
                </div>
              ))}
            </div>
            <p style={{ color: 'var(--muted)' }}>Jo baaki bachega wo party ke udhaar mein jayega.</p>
            <button className="btn primary">Invoice banao</button> <span className="err">{perr}</span>
          </form>
        )}
      </div>
      {thermal ? (
        <ThermalBill b={b} payments={payments} open={open} qr={qr} words={words} s={s} copy={copy} />
      ) : (
        <InvoiceDoc b={b} payments={payments} open={open} qr={qr} words={words} s={s} cns={cns} copy={copy} />
      )}
    </>
  );
}

// Quotation rate vs today's board, per metal line, so the owner sees the difference before converting.
function RateCompare({ lines }) {
  const { data } = useLoad(() => api.get('/rates'), []);
  const rows = lines.filter(l => l.rate);
  if (!data || !rows.length) return null;
  const today = Object.fromEntries(data.rates.map(r => [`${r.metal}|${r.purity}`, r.paise_per_g]));
  return (
    <table style={{ marginBottom: 12 }}>
      <thead>
        <tr>
          <th>Saamaan</th>
          <th className="num">Quotation rate /g</th>
          <th className="num">Aaj ka rate /g</th>
          <th className="num">Farak</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((l, i) => {
          const t = today[`${l.metal_type}|${l.purity}`];
          return (
            <tr key={i}>
              <td>
                {l.desc || l.metal_type} {purText(l)}
              </td>
              <td className="num">₹{M(l.rate)}</td>
              <td className="num">{t ? '₹' + M(t) : '—'}</td>
              <td className="num">{t ? (t >= l.rate ? '+' : '−') + '₹' + M(Math.abs(t - l.rate)) : ''}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
