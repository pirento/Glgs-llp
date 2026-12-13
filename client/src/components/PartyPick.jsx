// "Purana grahak" finder under the name / mobile fields of a form. Typing 3+ letters of a name or 4+ digits of a
// mobile lists matching grahak; "Yahi hain" fills the form so one person keeps one khata (the server keys a grahak
// on the mobile number, so a new name with an old mobile would still land in the old khata).
// Controlled form: pass name, mobile and onPick. Plain form (inputs named name / mobile / address / village): pass
// nothing and it reads and fills those inputs itself; onPick, if given, replaces the filling.
import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { M } from '../utils/format.js';

const FILL = ['name', 'mobile', 'address', 'village'];

export default function PartyPick({ name, mobile, onPick, action = 'Yahi hain' }) {
  const box = useRef(null);
  const plain = name === undefined && mobile === undefined;
  const [typed, setTyped] = useState({ name: '', mobile: '' });
  const [rows, setRows] = useState([]);
  const [shut, setShut] = useState('');

  // plain form: follow what is typed in its name / mobile inputs
  useEffect(() => {
    const form = plain && box.current?.closest('form');
    if (!form) return;
    const read = () => setTyped({ name: form.elements.namedItem('name')?.value || '', mobile: form.elements.namedItem('mobile')?.value || '' });
    read();
    form.addEventListener('input', read);
    return () => form.removeEventListener('input', read);
  }, [plain]);

  const n = String(plain ? typed.name : name || '').trim(),
    m = String(plain ? typed.mobile : mobile || '').trim();
  const q = /^\d{4,10}$/.test(m) ? m : n.length >= 3 ? n : '';
  useEffect(() => {
    if (!q) return setRows([]);
    let live = true;
    const t = setTimeout(
      () =>
        api.get('/parties', { q, limit: 5 }).then(
          r => live && setRows(r),
          () => live && setRows([]),
        ),
      250,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);

  const pick = p => {
    if (onPick) return onPick(p);
    const form = box.current.closest('form');
    for (const k of FILL) {
      const el = form.elements.namedItem(k);
      if (el && (p[k] || k === 'address' || k === 'village')) el.value = p[k] || '';
    }
    setTyped({ name: p.name, mobile: p.mobile });
  };
  const bal = p => (p.balance > 0 ? ` · baaki ₹${M(p.balance)}` : '');
  const same = rows.find(p => p.mobile === m && p.name.trim().toLowerCase() === n.toLowerCase());
  const sameMobile = rows.some(p => p.mobile === m);

  return (
    <div ref={box} className="pp" aria-live="polite">
      {same ? (
        <p className="pp-ok">
          ✓ Purana grahak: <b>{same.name}</b> · {same.mobile}
          {same.village && ' · ' + same.village}
          {bal(same)}. Isi khate mein judega.
        </p>
      ) : rows.length > 0 && shut !== q ? (
        <div className="pp-list">
          <div className="pp-head">
            <span>{sameMobile ? 'Is mobile se pehle se khata hai:' : 'Pehle se hain, inmein se koi hai?'}</span>
            <button type="button" className="pp-x" aria-label="Sujhav band karo" onClick={() => setShut(q)}>
              ✕
            </button>
          </div>
          {rows.map(p => (
            <button type="button" key={p.id} className="pp-row" onClick={() => pick(p)}>
              <span>
                <b>{p.name}</b> · {p.mobile}
                {p.village && ' · ' + p.village}
                <span className="sub">{bal(p)}</span>
              </span>
              <span className="pp-go">{action}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
