// One search result row (top-bar drop-down and the full results page).
import { Link } from 'react-router-dom';
import { M, W, dmy } from '../utils/format.js';

const Mark = ({ text, q }) => {
  const t = String(text ?? '');
  if (!q) return t;
  const parts = t.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'));
  return parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p));
};
const St = ({ st }) => (st && !['active', 'in', 'chalu'].includes(st) ? <span className="tag"> {st}</span> : null);

const RESULT = {
  bill: b => ({
    to: `/bills/${b.id}`,
    title: `${b.number} · ${b.customer_name || 'Cash'}`,
    sub: `${dmy(b.date)} · ${b.mobile || ''}`,
    right: (
      <>
        ₹{M(b.total)}
        {Number(b.udhaar) > 0 && b.status === 'active' && <span className="tag bad"> udhaar</span>}
        <St st={b.status} />
      </>
    ),
  }),
  party: x => ({
    to: `/parties/${x.id}`,
    title: x.name,
    sub: `${x.mobile || ''}${x.address ? ' · ' + x.address : ''}`,
    right: x.balance > 0 ? <span className="tag bad">₹{M(x.balance)} lena</span> : x.balance < 0 ? `₹${M(-x.balance)} dena` : '',
  }),
  purchase: x => ({
    to: `/purchases/${x.id}`,
    title: `${x.number} · ${x.name}`,
    sub: `${dmy(x.date)} · ${x.mobile || ''}`,
    right: (
      <>
        ₹{M(x.total)}
        <St st={x.status} />
      </>
    ),
  }),
  girvi: g => ({
    to: `/girvi/${g.id}`,
    title: `${g.old_no} · ${g.name}`,
    sub: `${g.item} · ${g.mobile || ''}`,
    right: (
      <>
        ₹{M(g.principal)}
        <St st={g.status} />
      </>
    ),
  }),
  stock: x => ({
    to: x.invoice_id ? `/bills/${x.invoice_id}` : `/stock?status=${x.status}&q=${encodeURIComponent(x.huid || x.item)}`,
    title: `${x.huid || '—'} · ${x.item}`,
    sub: `${x.metal === 'gold' ? 'Gold' : 'Chandi'} ${x.purity} · ${W(x.net_mg)} g`,
    right: x.status === 'in' ? <span className="tag ok">dukaan mein</span> : <St st={x.status} />,
  }),
  karigar: k => ({ to: `/karigars/${k.id}`, title: k.name, sub: k.mobile, right: '' }),
};
RESULT.quotation = RESULT.bill;

export default function SearchResult({ kind, row, q, onPick }) {
  const r = RESULT[kind](row);
  return (
    <Link className="gs-item" to={r.to} onClick={onPick}>
      <span>
        <b>
          <Mark text={r.title} q={q} />
        </b>
        <small>
          <Mark text={r.sub} q={q} />
        </small>
      </span>
      <span className="gs-right">{r.right}</span>
    </Link>
  );
}
