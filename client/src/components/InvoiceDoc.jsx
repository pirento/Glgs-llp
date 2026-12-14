// The printed invoice / quotation (+ assurance page and credit note). Also used for the unsaved preview.
import DocHeader, { lines2list, SignBox } from './DocHeader.jsx';
import { M, W, dmy, addDays, MODE_NAME, purText } from '../utils/format.js';

export const COPIES = ['Original for recipient', 'Duplicate', 'Office copy'];
const R = ({ k, v, cls = '' }) => (
  <tr className={cls}>
    <td>{k}</td>
    <td className="n">{v}</td>
  </tr>
);
const Gst = ({ x, pct }) =>
  x.igst ? (
    <R k={`IGST ${pct}%`} v={M(x.igst)} />
  ) : (
    <>
      <R k={`CGST ${pct / 2}%`} v={M(x.cgst)} />
      <R k={`SGST ${pct / 2}%`} v={M(x.sgst)} />
    </>
  );

export default function InvoiceDoc({ b, payments = [], open = 0, qr, words, s, cns = [], copy }) {
  const c = b.data.calc,
    isInv = b.kind === 'invoice',
    L = c.lines;
  const sum = k => L.reduce((x, l) => x + Number(l[k] || 0), 0);
  const value = l => l.metal + (l.wastage || 0); // bills made before wastage was removed still add up
  const extra = l => l.stone + l.hallmark;
  const hasExtra = L.some(extra),
    hasDisc = L.some(l => l.discount);
  const grossValue = L.reduce((x, l) => x + value(l) + l.making + extra(l), 0);
  const gstPct = (Number(s.gst.rate_bp) || 300) / 100;
  const rates = [
    ...new Map(L.map(l => [l.metal_type + l.purity, `${l.metal_type === 'silver' && l.brand != null ? 'Chandi' : l.purity} ₹${M(l.rate)}/g`])).values(),
  ].join(', ');
  const validTill = !isInv && b.valid_days ? dmy(addDays(b.date, b.valid_days)) : '';
  const cols = [
    '#',
    'Item',
    'HSN',
    'Gross wt',
    'Net wt',
    'Rate/g',
    'Metal value',
    'Making',
    ...(hasExtra ? ['Stone + HM'] : []),
    ...(hasDisc ? ['Discount'] : []),
    'Amount',
  ];
  const terms = lines2list(s.bill.terms),
    assurance = lines2list(s.bill.assurance);
  const oldSum = k => c.oldLines.reduce((x, o) => x + o[k], 0);
  const stamp =
    b.status === 'cancelled' ? (
      <div className="stamp">CANCELLED</div>
    ) : b.status === 'converted' ? (
      <div className="stamp soft">INVOICE BAN CHUKA</div>
    ) : b.status === 'returned' ? (
      <div className="stamp soft">WAPSI · {cns.at(-1)?.number || ''}</div>
    ) : b.returned_lines?.length ? (
      <div className="stamp soft">KUCH SAAMAAN WAPAS</div>
    ) : null;
  // Print: up to 12 rows (items + old gold) fit one A4 page. A longer bill becomes two proper pages, each with the
  // shop header: page 1 = customer and as many items as fit (a long name that wraps counts as two rows),
  // page 2 = the other items, totals and terms.
  const rowsOf = l => (`${l.desc || 'Gold jewellery'} ${purText(l)}`.length + (l.huid ? 8 + l.huid.length : 0) + (l.less_mg > 0 ? 20 : 0) > 34 ? 2 : 1);
  const split = L.reduce((n, l) => n + rowsOf(l), 0) + c.oldLines.length > 12;
  let cut = L.length;
  if (split) {
    cut = 0;
    for (let used = 0; cut < L.length && used + rowsOf(L[cut]) <= 34; cut++) used += rowsOf(L[cut]);
  }
  // more than 8 rows: tighter rows and text
  const dense = L.length + c.oldLines.length > 8 ? ' dense' : '';
  const row = (l, i) => (
    <tr key={i}>
      <td>{i + 1}</td>
      <td className="item">
        <b>
          {l.desc || (l.metal_type === 'gold' ? 'Gold jewellery' : 'Silver article')} {purText(l)}
        </b>
        {l.pcs > 1 && ` · ${l.pcs} pcs`}
        {(l.huid || l.less_mg > 0) && (
          <div className="sub">{[l.huid && 'HUID ' + l.huid, l.less_mg && 'stone/less ' + W(l.less_mg) + ' g'].filter(Boolean).join(' · ')}</div>
        )}
      </td>
      <td>{l.hsn}</td>
      <td className="n">{W(l.gross_mg)}</td>
      <td className="n">{W(l.net_mg)}</td>
      <td className="n">{M(l.rate)}</td>
      <td className="n">{M(value(l))}</td>
      <td className="n">
        {M(l.making)}
        {l.making_type === 'pct' && <div className="sub">{l.making_in}%</div>}
      </td>
      {hasExtra && <td className="n">{extra(l) ? M(extra(l)) : '—'}</td>}
      {hasDisc && <td className="n">{l.discount ? M(l.discount) : '—'}</td>}
      <td className="n">
        <b>{M(l.amount)}</b>
      </td>
    </tr>
  );
  const totalRow = (
    <tr className="total">
      <td />
      <td>Total{sum('pcs') > L.length && ` · ${sum('pcs')} pcs`}</td>
      <td />
      <td className="n">{W(sum('gross_mg'))}</td>
      <td className="n">{W(sum('net_mg'))}</td>
      <td />
      <td className="n">{M(sum('metal') + sum('wastage'))}</td>
      <td className="n">{M(sum('making'))}</td>
      {hasExtra && <td className="n">{M(sum('stone') + sum('hallmark'))}</td>}
      {hasDisc && <td className="n">{M(sum('discount'))}</td>}
      <td className="n">{M(c.taxable)}</td>
    </tr>
  );
  // The items table; on a split bill page 1 ends with a "continued" row and page 2 has the rest and the total.
  const items = (rows, last) => (
    <div className="box">
      <table className="items">
        <thead>
          <tr>
            {cols.map((h, i) => (
              <th key={h} className={i >= 3 ? 'n' : ''}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows}
          {last ? (
            totalRow
          ) : (
            <tr className="cont">
              <td colSpan={cols.length}>Aage page 2 par jaari…</td>
            </tr>
          )}
        </tbody>
      </table>
      {last && <div className="unit">Weight gram mein · HM = hallmark charge</div>}
    </div>
  );
  // Old gold, totals, bank / terms / signature: always on the last page.
  const tail = (
    <>
      {c.oldLines.length > 0 && (
        <div className="box keep">
          <div className="band">Purana gold / chandi (exchange)</div>
          <table className="items">
            <thead>
              <tr>
                {['#', 'Item'].map(h => (
                  <th key={h}>{h}</th>
                ))}
                {['Gross wt', 'Net wt', 'Purity', 'Wastage/cut', 'Fine wt', 'Rate/g (24K/999)', 'Value'].map(h => (
                  <th key={h} className="n">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {c.oldLines.map((o, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>
                    {o.desc || 'Purana gehna'} ({o.metal_type === 'gold' ? 'gold' : 'chandi'})
                  </td>
                  <td className="n">{W(o.gross_mg)}</td>
                  <td className="n">{W(o.net_mg)}</td>
                  <td className="n">{(o.purity_bp / 100).toFixed(2)}%</td>
                  <td className="n">{o.cut_type === 'g' ? W(o.cut) + ' g' : o.cut / 100 + '%'}</td>
                  <td className="n">{W(o.fine_mg)}</td>
                  <td className="n">{M(o.rate)}</td>
                  <td className="n">{M(o.value)}</td>
                </tr>
              ))}
              <tr className="total">
                <td />
                <td>Total (round)</td>
                <td className="n">{W(oldSum('gross_mg'))}</td>
                <td className="n">{W(oldSum('net_mg'))}</td>
                <td />
                <td />
                <td className="n">{W(oldSum('fine_mg'))}</td>
                <td />
                <td className="n">{M(b.old_value)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <div className="box cols sum">
        <div>
          <span className="lbl">Invoice amount in words</span>
          <p className="words">{words}</p>
          {isInv && payments.length > 0 && (
            <>
              <span className="lbl">Payment</span>
              <div>
                {payments
                  .map(
                    p =>
                      `${p.mode === 'advance' ? `Advance${p.number ? ' ' + p.number : ''}` : p.mode === 'khata' ? `Khate se${p.number ? ' ' + p.number : ''}` : MODE_NAME[p.mode]} ₹${M(p.amount)}${
                        p.fixed_mg ? ` (${W(p.fixed_mg)} g rate fix ${p.purity} @ ₹${M(p.rate)}/g)` : ''
                      }${p.date !== b.date ? ' (' + dmy(p.date) + ')' : ''}`,
                  )
                  .join(' · ')}
              </div>
            </>
          )}
          {b.data.input?.note && (
            <>
              <span className="lbl">Note</span>
              <div>{b.data.input.note}</div>
            </>
          )}
        </div>
        <div className="amounts">
          <table>
            <tbody>
              <R k="Sub total" v={M(grossValue)} />
              {hasDisc && <R k="Less: discount" v={'− ' + M(sum('discount'))} />}
              {hasDisc && <R k="Taxable value" v={M(c.taxable)} />}
              <Gst x={b} pct={gstPct} />
              {b.round_off !== 0 && <R k="Round off" v={(b.round_off > 0 ? '+ ' : '− ') + M(Math.abs(b.round_off))} />}
              <R k="Total" v={'₹ ' + M(b.total)} cls="big" />
              {b.old_value > 0 && (
                <>
                  <R k="Less: purana gold/chandi" v={'− ' + M(b.old_value)} />
                  <R k="Net payable" v={'₹ ' + M(b.payable)} cls="mid" />
                </>
              )}
              {isInv && (
                <>
                  <R k="Received" v={M(b.payable - open)} />
                  <R k="Balance" v={'₹ ' + M(open)} cls="mid" />
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className="box cols bottom">
        <div>
          <span className="lbl">Bank details</span>
          <div className="bank">
            {qr && <img src={qr} alt={`UPI QR ₹${M(isInv ? open : b.payable)}`} width={92} height={92} />}
            <div>
              {s.bank.bank && (
                <>
                  Name: {s.bank.bank}
                  {s.bank.branch && ', ' + s.bank.branch}
                  <br />
                </>
              )}
              {s.bank.account_no && (
                <>
                  Account No.: <b>{s.bank.account_no}</b>
                  <br />
                </>
              )}
              {s.bank.ifsc && (
                <>
                  IFSC code: <b>{s.bank.ifsc}</b>
                  <br />
                </>
              )}
              {s.bank.account_name && `Account holder: ${s.bank.account_name}`}
              {qr && (
                <>
                  <br />
                  UPI: {s.upi.id}
                </>
              )}
            </div>
          </div>
        </div>
        <div>
          <span className="lbl">Terms and conditions</span>
          <ol className="terms">
            {terms.map(t => (
              <li key={t}>{t}</li>
            ))}
          </ol>
        </div>
        <SignBox s={s} />
      </div>
      {assurance.length > 0 && (
        <p className="assure">
          <b>Hamara Bharosa:</b> {assurance.join(' · ')}
        </p>
      )}
      <p className="decl">{s.bill.declaration}</p>
    </>
  );
  return (
    <>
      <article className={`doc inv${dense}`}>
        {stamp}
        <DocHeader
          s={s}
          title={isInv ? 'Tax Invoice' : 'Quotation'}
          copy={isInv ? copy : validTill ? 'Valid till ' + validTill : ''}
          pairs={[
            [isInv ? 'Invoice No.' : 'Quotation No.', b.number],
            ['Date', dmy(b.date)],
            ['Place of supply', `${b.state_code || s.shop.state_code}${b.igst ? ' (other state)' : ''}`],
            ['Sales person', b.staff],
            ['Rate today', rates],
            ...(split ? [['Page', '1 / 2']] : []),
          ]}
        />
        <div className="box cols bill-to">
          <div>
            <span className="lbl">Bill To</span>
            <div className="cust">{b.customer_name || 'Cash customer'}</div>
            <div>{[b.mobile && 'Mobile: ' + b.mobile, b.address].filter(Boolean).join(' · ')}</div>
          </div>
          <div>
            {b.gstin && (
              <>
                GSTIN: <b>{b.gstin}</b>
                <br />
              </>
            )}
            {b.pan && (
              <>
                PAN: {b.pan}
                <br />
              </>
            )}
            State code: {b.state_code || s.shop.state_code}
          </div>
        </div>
        {items(L.slice(0, cut).map(row), cut === L.length)}
        {!split && tail}
      </article>
      {split && (
        <article className={`doc inv page2 cont${dense}`}>
          {stamp}
          <DocHeader
            s={s}
            title={isInv ? 'Tax Invoice' : 'Quotation'}
            copy={isInv ? copy : validTill ? 'Valid till ' + validTill : ''}
            pairs={[
              [isInv ? 'Invoice No.' : 'Quotation No.', b.number],
              ['Date', dmy(b.date)],
              ['Grahak', b.customer_name || 'Cash customer'],
              ['Page', '2 / 2'],
            ]}
          />
          {cut < L.length &&
            items(
              L.slice(cut).map((l, i) => row(l, cut + i)),
              true,
            )}
          {tail}
        </article>
      )}
      {cns.map(cn => (
        <CreditNoteDoc key={cn._id} b={b} cn={cn} s={s} />
      ))}
    </>
  );
}

export function CreditNoteDoc({ b, cn, s }) {
  const gstPct = (Number(s.gst.rate_bp) || 300) / 100;
  return (
    <article className="doc inv page2">
      <DocHeader
        s={s}
        title="Credit Note"
        copy="Sales return"
        pairs={[
          ['Credit note No.', cn.number],
          ['Date', dmy(cn.date)],
          ['Original invoice', b.number],
          ['Invoice date', dmy(b.date)],
        ]}
      />
      <div className="box cols bill-to">
        <div>
          <span className="lbl">Customer</span>
          <div className="cust">{b.customer_name || 'Cash customer'}</div>
          <div>{b.mobile}</div>
        </div>
        <div>
          {b.gstin && (
            <>
              GSTIN: <b>{b.gstin}</b>
              <br />
            </>
          )}
          Kaaran: {cn.reason}
        </div>
      </div>
      <div className="box cols sum">
        <div>
          <span className="lbl">Wapas</span>
          {cn.data?.lines && !cn.data.full ? (
            <>
              <p>Bill {b.number} se ye saamaan wapas liya gaya (stock mein wapas):</p>
              <ul>
                {cn.data.lines.map(i => {
                  const l = b.data.calc.lines[i];
                  return (
                    <li key={i}>
                      {l.desc || (l.metal_type === 'gold' ? 'Gold jewellery' : 'Silver article')} {purText(l)}
                      {l.huid ? ` · HUID ${l.huid}` : ''} · {W(l.net_mg)} g · ₹{M(l.amount)}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p>Poora bill {b.number} wapas liya gaya. Gehne stock mein wapas.</p>
          )}
        </div>
        <div className="amounts">
          <table>
            <tbody>
              <R k="Taxable value" v={M(cn.taxable)} />
              <Gst x={cn} pct={gstPct} />
              <R k="Credit note total" v={'₹ ' + M(cn.total)} cls="big" />
              <R k="Customer ko wapas diya" v={M(cn.refund)} cls="mid" />
              {cn.total - cn.refund > 0 && b.party_id && <R k="Khate mein jama (dukaan ko dena)" v={M(cn.total - cn.refund)} />}
            </tbody>
          </table>
        </div>
      </div>
      <div className="box cols bottom two">
        <div>
          Customer signature
          <div className="signspace" />
        </div>
        <SignBox s={s} />
      </div>
    </article>
  );
}
