// Advance / rate fix helpers shared by the advance pages, the bill form and the grahak profile.
import { M, W, today, metalName } from '../utils/format.js';

export const ADV_STATUS = { chalu: ['Chalu', 'ok'], poora: ['Poora laga', ''], wapas: ['Wapas diya', 'bad'] };
export const expired = a => !!(a.rate && a.valid_till && a.status === 'chalu' && String(a.valid_till).slice(0, 10) < today());
export const AdvTag = ({ a }) => (
  <>
    <span className={`tag ${ADV_STATUS[a.status][1]}`}>{ADV_STATUS[a.status][0]}</span>
    {expired(a) && <span className="tag bad"> Tareekh nikli</span>}
  </>
);
export const advFix = a => (a.rate ? `${metalName(a.metal)} ${a.purity} · ₹${M(a.rate)}/g · ${W(a.weight_mg)} g` : '—');
export const AdvLeft = ({ a }) =>
  a.status === 'wapas' ? (
    '—'
  ) : (
    <>
      ₹{M(a.left)}
      {a.rate && (
        <>
          <br />
          <small className="muted">{W(a.left_mg)} g rate fix</small>
        </>
      )}
    </>
  );
