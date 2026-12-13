// Purana gold / chandi kharid (purchase voucher): new, or owner edits a saved one (/purchases/:id/edit).
// Value per line is worked out here with the same calc as the server (24K / 999 board rate).
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import PartyPick from '../components/PartyPick.jsx';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Top } from '../components/ui.jsx';
import { oldLine } from '../utils/calc.js';
import { M, W, MODE_NAME, rs, formData } from '../utils/format.js';

const newOld = () => ({ metal: 'gold', desc: '', gross: '', less: '', purity: '91.6', cutType: 'pct', cut: '2', rate: '' });

export default function PurchaseForm() {
  const { id } = useParams();
  const { isOwner, canWrite } = useMe();
  const nav = useNavigate();
  const [edit, setEdit] = useState(null);
  const [lines, setLines] = useState(null);
  const [rates, setRates] = useState([]);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    (async () => {
      setRates((await api.get('/rates')).rates);
      if (!id) return setLines([newOld()]);
      if (!isOwner) throw new Error('Sirf owner voucher badal sakta hai');
      const { purchase } = await api.get('/purchases/' + id);
      setEdit(purchase);
      setLines(
        purchase.data.lines.map(o => ({
          metal: o.metal_type,
          desc: o.desc,
          gross: W(o.gross_mg),
          less: o.less_mg ? W(o.less_mg) : '',
          purity: String(o.purity_bp / 100),
          cutType: o.cut_type,
          cut: o.cut_type === 'g' ? W(o.cut) : String(o.cut / 100),
          rate: rs(o.rate),
        })),
      );
    })().catch(setLoadErr);
  }, [id, isOwner]);
  if (loadErr) return <Err error={loadErr} />;
  if (!canWrite) return <p className="err">CA voucher nahi bana sakta</p>;
  if (!lines) return <Loader />;

  const r24 = rates.find(r => r.metal === 'gold' && r.purity === '24K'),
    r999 = rates.find(r => r.metal === 'silver' && r.purity === '999');
  const values = lines.map(o => {
    try {
      const r = o.metal === 'gold' ? r24 : r999;
      return o.gross ? oldLine({ ...o, rate: o.rate ? Math.round(Number(o.rate) * 100) : r?.paise_per_g }).value : null;
    } catch {
      return null;
    }
  });
  const total = Math.round(values.reduce((s, v) => s + (v || 0), 0) / 100) * 100;
  const set = (i, k, v) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const paid = m => (edit ? edit.data.payments.filter(x => x.mode === m).reduce((t, x) => t + x.amount, 0) : 0);
  const v = edit || {};

  const save = async e => {
    e.preventDefault();
    const f = formData(e.currentTarget);
    setBusy(true);
    try {
      const b = {
        ...f,
        lines: lines.filter(l => l.gross),
        payments: ['cash', 'upi', 'bank'].filter(m => f['pay_' + m]).map(m => ({ mode: m, amount: f['pay_' + m] })),
      };
      if (edit) {
        await api.put('/purchases/' + edit.id, b);
        nav('/purchases/' + edit.id);
      } else nav('/purchases/' + (await api.post('/purchases', b)).id);
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  };
  return (
    <>
      <Top title={edit ? `Voucher ${edit.number} badlo` : 'Purana gold / chandi kharid (purchase voucher)'}>
        {edit && (
          <Link className="btn" to={`/purchases/${edit.id}`}>
            Rehne do
          </Link>
        )}
      </Top>
      <form onSubmit={save}>
        {edit && (
          <p className="card">
            Number aur tareekh wahi rahenge. Rate wahi hai jo voucher mein tha. Save karte hi payment aur khata naye voucher ke hisaab se ho jayenge.
          </p>
        )}
        <div className="card">
          <h2>Bechne wala</h2>
          <div className="grid g3">
            <div>
              <label htmlFor="pn">Naam</label>
              <input id="pn" name="name" required defaultValue={v.name} />
            </div>
            <div>
              <label htmlFor="pm">Mobile</label>
              <input id="pm" name="mobile" inputMode="numeric" maxLength={10} required defaultValue={v.mobile} />
            </div>
            <div>
              <label htmlFor="pa">Pata</label>
              <input id="pa" name="address" defaultValue={v.address} />
            </div>
            {!edit && <PartyPick />}
            <div>
              <label htmlFor="pi">ID proof (sirf aakhri 4 ank)</label>
              <input id="pi" name="id_last4" inputMode="numeric" maxLength={4} defaultValue={v.id_last4} />
            </div>
            <div>
              <label htmlFor="pt">Test ka tareeka</label>
              <select id="pt" name="test_method" defaultValue={v.test_method}>
                {['XRF', 'Kasauti', 'Fire assay'].map(t => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
        <div className="card">
          <h2>Saamaan</h2>
          <div className="scroll">
            <table className="lines">
              <thead>
                <tr>
                  {['Metal', 'Gehna', 'Gross g', 'Less g', 'Purity %', 'Wastage/cut', 'Kitna'].map(h => (
                    <th key={h}>{h}</th>
                  ))}
                  {isOwner && <th>Rate (24K/999)</th>}
                  <th className="n">Value</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((o, i) => (
                  <tr key={i}>
                    <td>
                      <select aria-label="Metal" value={o.metal} onChange={e => set(i, 'metal', e.target.value)}>
                        <option value="gold">Gold</option>
                        <option value="silver">Chandi</option>
                      </select>
                    </td>
                    {['desc', 'gross', 'less', 'purity'].map(k => (
                      <td key={k}>
                        <input aria-label={k} value={o[k]} inputMode={k === 'desc' ? undefined : 'decimal'} onChange={e => set(i, k, e.target.value)} />
                      </td>
                    ))}
                    <td>
                      <select aria-label="Cut type" value={o.cutType} onChange={e => set(i, 'cutType', e.target.value)}>
                        <option value="pct">% wastage</option>
                        <option value="g">gram wastage</option>
                      </select>
                    </td>
                    <td>
                      <input aria-label="Cut" value={o.cut} inputMode="decimal" onChange={e => set(i, 'cut', e.target.value)} />
                    </td>
                    {isOwner && (
                      <td>
                        <input aria-label="Rate" value={o.rate} inputMode="decimal" placeholder="board" onChange={e => set(i, 'rate', e.target.value)} />
                      </td>
                    )}
                    <td className="n">{values[i] != null ? M(values[i]) : '—'}</td>
                    <td>
                      <button type="button" className="btn small danger" aria-label="Hatao" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ color: 'var(--muted)', fontSize: 13 }}>
            Rate: gold 24K ₹{r24 ? M(r24.paise_per_g) : '—'}/g, chandi 999 ₹{r999 ? M(r999.paise_per_g) : '—'}/g
          </p>
          <button type="button" className="btn small" onClick={() => setLines(ls => [...ls, newOld()])}>
            + Line
          </button>
        </div>
        <div className="card">
          <h2>Payment (dukaan se gaya)</h2>
          <div className="row">
            {['cash', 'upi', 'bank'].map(m => (
              <div key={m}>
                <label htmlFor={`pp-${m}`}>{MODE_NAME[m]} ₹</label>
                <input id={`pp-${m}`} name={'pay_' + m} inputMode="decimal" defaultValue={paid(m) ? rs(paid(m)) : ''} />
              </div>
            ))}
          </div>
          <p style={{ color: 'var(--muted)' }}>Jo nahi diya wo party ke khate mein "dukaan ko dena" ban jayega.</p>
          <p>
            <b>Kul value: ₹{M(total)}</b>
          </p>
          <p className="err" role="alert">
            {err}
          </p>
          <button className="btn primary" disabled={busy}>
            {busy ? '…' : edit ? 'Badlav save karo' : 'Voucher save karo'}
          </button>
        </div>
      </form>
    </>
  );
}
