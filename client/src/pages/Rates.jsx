// Rate board: owner saves today's rates with an optional source/note. A jump of more than 10% asks for a reason.
// Typing 24K fills 22K / 18K / 14K from the % in Settings (they can still be changed). Below: the rate history (owner can delete a wrong entry).
import { useRef, useState } from 'react';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Table, Top, sureDelete } from '../components/ui.jsx';
import { useSettings } from '../hooks/useSettings.js';
import { GOLD_PURITIES, SILVER_PURITIES } from '../utils/calc.js';
import { M, dt, formData, metalName } from '../utils/format.js';

export default function Rates() {
  const { isOwner } = useMe();
  const { data: d, error, reload } = useLoad(() => Promise.all([api.get('/rates'), api.get('/rates/history', { limit: 60 })]), []);
  const [unit, setUnit] = useState('g');
  const [needReason, setNeedReason] = useState(false);
  const [msg, setMsg] = useState(null);
  const form = useRef(null);
  const S = useSettings();
  if (error) return <Err error={error} />;
  if (!d || !S) return <Loader />;
  // 24K typed: the other gold rates = 24K × Settings % (rounded to the rupee)
  const auto = e => {
    const r24 = Number(e.target.value);
    if (!(r24 > 0)) return;
    for (const [p, bp] of Object.entries(S.rate_auto || {})) {
      const el = form.current?.elements[`gold.${p}`];
      if (el && Number(bp) > 0) el.value = String(Math.round((r24 * Number(bp)) / 10000));
    }
  };
  const delHist = async h => {
    const word = sureDelete(`Rate entry ${metalName(h.metal)} ${h.purity} ₹${M(h.paise_per_g)}`);
    if (!word) return;
    try {
      const r = await api.del('/rates/history/' + h._id, word);
      setMsg({ ok: true, text: r.reverted ? 'Entry hata di; rate board pichhle rate par aa gaya' : 'Entry hata di' });
      reload();
    } catch (x) {
      setMsg({ ok: false, text: x.message });
    }
  };
  const [{ rates }, hist] = d;
  const cur = (m, p) => rates.find(r => r.metal === m && r.purity === p);
  const val = (m, p) => {
    const r = cur(m, p);
    return r ? ((r.paise_per_g * (m === 'silver' && unit === 'kg' ? 1000 : 1)) / 100).toFixed(2) : '';
  };
  const save = async e => {
    e.preventDefault();
    const f = formData(e.currentTarget);
    const body = { gold: {}, silver: {}, silver_unit: unit, source: f.source, note: f.note, reason: f.reason };
    for (const [k, v] of Object.entries(f))
      if (k.includes('.')) {
        const [m, p] = k.split('.');
        body[m][p] = v;
      }
    try {
      await api.put('/rates', body);
      setMsg({ ok: true, text: 'Rate save ho gaya' });
      setNeedReason(false);
      reload();
    } catch (x) {
      if (x.code === 'reason_required') setNeedReason(true);
      setMsg({ ok: false, text: x.message });
    }
  };
  const Row = ({ m, p }) => (
    <div>
      <label htmlFor={`r-${m}-${p}`}>{m === 'gold' ? p : 'Chandi (ek rate)'}</label>
      <input
        id={`r-${m}-${p}`}
        name={`${m}.${p}`}
        inputMode="decimal"
        disabled={!isOwner}
        defaultValue={val(m, p)}
        key={unit + val(m, p)}
        onInput={m === 'gold' && p === '24K' ? auto : undefined}
      />
    </div>
  );
  return (
    <>
      <Top title="Rate board" />
      <form className="card" onSubmit={save} ref={form}>
        <h2>
          <span className="tag gold">Gold</span> ₹ per gram
        </h2>
        <div className="grid g4">
          {GOLD_PURITIES.map(p => (
            <Row key={p} m="gold" p={p} />
          ))}
        </div>
        <h2 style={{ marginTop: 18 }}>
          <span className="tag silver">Chandi</span>{' '}
          <select value={unit} onChange={e => setUnit(e.target.value)} style={{ width: 'auto', display: 'inline-block' }} aria-label="Chandi rate unit">
            <option value="g">₹ per gram</option>
            <option value="kg">₹ per kg</option>
          </select>
        </h2>
        <div className="grid g4">
          {SILVER_PURITIES.map(p => (
            <Row key={p} m="silver" p={p} />
          ))}
        </div>
        <p style={{ color: 'var(--muted)' }}>
          24K likhte hi{' '}
          {Object.entries(S.rate_auto || {})
            .map(([p, bp]) => `${p} = ${Number(bp) / 100}%`)
            .join(', ')}{' '}
          apne aap bhar jaata hai (Settings mein % badlo). Purane gold ki value 24K rate se, purani chandi isi chandi rate se (purity % ke hisaab se) nikalti
          hai. Chandi ka ek hi rate hai, purity nahi.
        </p>
        {isOwner ? (
          <>
            <div className="grid g3">
              <div>
                <label htmlFor="r-src">Rate kahan se (optional)</label>
                <input id="r-src" name="source" placeholder="jaise IBJA, association, mandi" maxLength={60} />
              </div>
              <div>
                <label htmlFor="r-note">Note (optional)</label>
                <input id="r-note" name="note" maxLength={250} />
              </div>
              {needReason && (
                <div>
                  <label htmlFor="r-reason">10% se zyada badlav ka kaaran</label>
                  <input id="r-reason" name="reason" required autoFocus />
                </div>
              )}
            </div>
            <p>
              <button className="btn primary">Rate save karo</button> {msg && <span className={msg.ok ? 'msg-ok' : 'err'}>{msg.text}</span>}
            </p>
          </>
        ) : (
          <p>Rate sirf owner badal sakta hai.</p>
        )}
      </form>
      <section className="card">
        <h2>Rate history</h2>
        <Table cols={['Kab', 'Metal', 'Pehle', 'Naya', 'Kahan se / note', 'Kisne', '']} num={[2, 3]}>
          {hist.map(h => (
            <tr key={h._id}>
              <td>{dt(h.created_at)}</td>
              <td>
                {metalName(h.metal)} {h.purity}
              </td>
              <td className="n">{h.previous ? '₹' + M(h.previous) : '—'}</td>
              <td className="n">₹{M(h.paise_per_g)}</td>
              <td>{[h.source, h.note, h.reason && `Kaaran: ${h.reason}`].filter(Boolean).join(' · ')}</td>
              <td>{h.user_id?.name || ''}</td>
              <td>
                {isOwner && (
                  <button type="button" className="btn small danger" onClick={() => delHist(h)}>
                    Delete
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </section>
    </>
  );
}
