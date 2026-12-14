// 80 mm thermal printouts: a narrow one-column receipt (the A4 bill's 10-column table cannot fit on 72 mm of paper).
// ThermalBill = the bill / quotation, UdhaarDoc = a grahak's open udhaar (A4 or 80 mm).
import DocHeader, { lines2list } from './DocHeader.jsx';
import { Table } from './ui.jsx';
import { M, W, dmy, today, MODE_NAME, purText } from '../utils/format.js';

const Row = ({ k, v, b }) => (
  <div className={`rr ${b ? 'b' : ''}`}>
    <span>{k}</span>
    <span>{v}</span>
  </div>
);
const Shop = ({ s }) => (
  <div className="rc">
    <b className="rshop">{s.shop.name}</b>
    <div>{s.shop.address}</div>
    {s.shop.phone && <div>Phone: {s.shop.phone}</div>}
    {s.shop.gstin && <div>GSTIN: {s.shop.gstin}</div>}
  </div>
);

export function ThermalBill({ b, payments = [], open = 0, qr, words, s, copy }) {
  const c = b.data.calc,
    isInv = b.kind === 'invoice',
    gstPct = (Number(s.gst.rate_bp) || 300) / 100;
  const disc = c.lines.reduce((x, l) => x + Number(l.discount || 0), 0);
  const state = {
    cancelled: 'CANCELLED',
    converted: 'INVOICE BAN CHUKA',
    returned: 'WAPSI (CREDIT NOTE)',
  }[b.status];
  return (
    <article className="rcpt">
      <Shop s={s} />
      <div className="rc rtitle">
        {isInv ? 'TAX INVOICE' : 'QUOTATION'}
        {isInv && copy ? ` · ${copy}` : ''}
      </div>
      {(state || b.returned_lines?.length > 0) && <div className="rc rstate">{state || 'KUCH SAAMAAN WAPAS'}</div>}
      <Row k={isInv ? 'Bill No.' : 'Quotation No.'} v={b.number} />
      <Row k="Date" v={dmy(b.date)} />
      <div className="rhr" />
      <div>
        <b>{b.customer_name || 'Cash customer'}</b>
      </div>
      {b.mobile && <div>Mobile: {b.mobile}</div>}
      {b.address && <div>{b.address}</div>}
      {b.gstin && <div>GSTIN: {b.gstin}</div>}
      {b.pan && <div>PAN: {b.pan}</div>}
      <div className="rhr" />
      {c.lines.map((l, i) => (
        <div className="ritem" key={i}>
          <b>
            {i + 1}. {l.desc || (l.metal_type === 'gold' ? 'Gold jewellery' : 'Silver article')} {purText(l)}
            {l.pcs > 1 ? ` · ${l.pcs} pcs` : ''}
          </b>
          {l.huid && <div>HUID {l.huid}</div>}
          <Row k={`${W(l.net_mg)} g × ₹${M(l.rate)}`} v={M(l.metal + (l.wastage || 0))} />
          {l.making > 0 && <Row k="Making" v={M(l.making)} />}
          {l.stone + l.hallmark > 0 && <Row k="Stone + HM" v={M(l.stone + l.hallmark)} />}
          {l.discount > 0 && <Row k="Discount" v={'− ' + M(l.discount)} />}
          <Row k="Amount" v={M(l.amount)} b />
        </div>
      ))}
      <div className="rhr" />
      {disc > 0 && <Row k="Taxable" v={M(c.taxable)} />}
      {b.igst ? (
        <Row k={`IGST ${gstPct}%`} v={M(b.igst)} />
      ) : (
        <>
          <Row k={`CGST ${gstPct / 2}%`} v={M(b.cgst)} />
          <Row k={`SGST ${gstPct / 2}%`} v={M(b.sgst)} />
        </>
      )}
      {b.round_off !== 0 && <Row k="Round off" v={(b.round_off > 0 ? '+ ' : '− ') + M(Math.abs(b.round_off))} />}
      <Row k="TOTAL" v={'₹ ' + M(b.total)} b />
      {c.oldLines.length > 0 && (
        <>
          <div className="rhr" />
          {c.oldLines.map((o, i) => (
            <Row key={i} k={`Purana ${o.metal_type === 'gold' ? 'gold' : 'chandi'} ${W(o.fine_mg)} g fine`} v={'− ' + M(o.value)} />
          ))}
          <Row k="Net payable" v={'₹ ' + M(b.payable)} b />
        </>
      )}
      {isInv && (
        <>
          <Row k="Mila" v={M(b.payable - open)} />
          <Row k="Baaki" v={'₹ ' + M(open)} b />
          {payments.length > 0 && (
            <div className="rsmall">
              {payments
                .map(p => `${p.mode === 'advance' ? 'Advance' : p.mode === 'khata' ? 'Khate se' : MODE_NAME[p.mode] || p.mode} ₹${M(p.amount)}`)
                .join(' · ')}
            </div>
          )}
        </>
      )}
      {words && <div className="rsmall">{words}</div>}
      {qr && (
        <div className="rc">
          <img src={qr} alt="UPI QR" width={110} height={110} />
          <div>UPI: {s.upi.id}</div>
        </div>
      )}
      <div className="rhr" />
      <ol className="rterms">
        {lines2list(s.bill.terms).map(t => (
          <li key={t}>{t}</li>
        ))}
      </ol>
      <div className="rc rsign">For {s.shop.name}</div>
    </article>
  );
}

// A grahak's open udhaar: every open bill / old udhaar entry, then the total. thermal = 80 mm layout.
export function UdhaarDoc({ p, items, net, s, thermal }) {
  const total = items.reduce((x, b) => x + b.open_amount, 0);
  const other = net - total; // khata balance not tied to a bill (e.g. jama not put on a bill)
  if (thermal)
    return (
      <article className="rcpt">
        <Shop s={s} />
        <div className="rc rtitle">UDHAAR BAAKI</div>
        <Row k="Date" v={dmy(today())} />
        <div className="rhr" />
        <b>{p.name}</b>
        <div>{[p.mobile, p.village || p.address].filter(Boolean).join(' · ')}</div>
        <div className="rhr" />
        {items.map(b => (
          <div className="ritem" key={b.id}>
            <Row k={`${b.number} · ${dmy(b.date)}`} v={M(b.open_amount)} b />
            {b.open_amount !== b.udhaar && (
              <div className="rsmall">
                Udhaar ₹{M(b.udhaar)}, jama ₹{M(b.udhaar - b.open_amount)}
              </div>
            )}
          </div>
        ))}
        {other !== 0 && <Row k={other > 0 ? 'Baaki khata' : 'Jama (bill par nahi)'} v={(other < 0 ? '− ' : '') + M(Math.abs(other))} />}
        <div className="rhr" />
        <Row k="KUL UDHAAR" v={'₹ ' + M(Math.max(net, 0))} b />
        <div className="rc rsign">For {s.shop.name}</div>
      </article>
    );
  return (
    <div className="doc inv">
      <DocHeader
        s={s}
        title="Udhaar Baaki"
        pairs={[
          ['Date', dmy(today())],
          ['Kul udhaar', '₹ ' + M(Math.max(net, 0))],
        ]}
      />
      <div className="box cols bill-to">
        <div>
          <span className="lbl">Grahak</span>
          <div className="cust">{p.name}</div>
          <div>{[p.mobile, p.village, p.address].filter(Boolean).join(' · ')}</div>
        </div>
        <div>{items.length} bill / udhaar baaki</div>
      </div>
      <div className="box" style={{ padding: '8px 12px' }}>
        <Table cols={['Bill / parchi', 'Date', 'Due', 'Udhaar', 'Jama', 'Baaki']} num={[3, 4, 5]}>
          {items.map(b => (
            <tr key={b.id}>
              <td>{b.number}</td>
              <td>{dmy(b.date)}</td>
              <td>{dmy(b.due_date)}</td>
              <td className="n">{M(b.udhaar)}</td>
              <td className="n">{b.udhaar - b.open_amount ? M(b.udhaar - b.open_amount) : ''}</td>
              <td className="n">{M(b.open_amount)}</td>
            </tr>
          ))}
          {other !== 0 && (
            <tr>
              <td colSpan={5}>{other > 0 ? 'Baaki khata (bill ke bina)' : 'Jama jo kisi bill par nahi laga'}</td>
              <td className="n">{(other < 0 ? '− ' : '') + M(Math.abs(other))}</td>
            </tr>
          )}
          <tr className="total">
            <td colSpan={5}>
              <b>Kul udhaar</b>
            </td>
            <td className="n">
              <b>₹ {M(Math.max(net, 0))}</b>
            </td>
          </tr>
        </Table>
      </div>
    </div>
  );
}
