// New advance (or owner edits one: /advances/:id/edit). Rate fix: metal, purity, rate (board; owner may type
// another), grams (blank = what the money buys), till when. Once used in a bill only "kab tak" and note change.
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Top } from '../components/ui.jsx';
import PartyPick from '../components/PartyPick.jsx';
import { GOLD_PURITIES, toPaise, toMg } from '../utils/calc.js';
import { M, W, dmy, MODES, MODE_NAME, metalName, rs } from '../utils/format.js';

export default function AdvanceForm() {
  const { id } = useParams();
  const { isOwner, canWrite } = useMe();
  const nav = useNavigate();
  const loc = useLocation();
  const [edit, setEdit] = useState(null);
  const [v, setV] = useState(null);
  const [rates, setRates] = useState([]);
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState(null);
  useEffect(() => {
    (async () => {
      setRates((await api.get('/rates')).rates);
      if (id) {
        const a = await api.get('/advances/' + id);
        setEdit(a);
        setV({
          name: a.name,
          mobile: a.mobile,
          address: a.party?.address || '',
          amount: rs(a.amount),
          mode: a.mode,
          note: a.note || '',
          fix: !!a.rate,
          metal: a.metal || 'gold',
          purity: a.purity || '22K',
          rate: a.rate ? rs(a.rate) : '',
          weight: a.rate ? W(a.weight_mg) : '',
          valid_till: String(a.valid_till || '').slice(0, 10),
        });
      } else {
        const pre = loc.state?.prefill || {};
        setV({
          name: pre.name || '',
          mobile: pre.mobile || '',
          address: pre.address || '',
          amount: '',
          mode: 'cash',
          note: '',
          fix: false,
          metal: 'gold',
          purity: '18K',
          rate: '',
          weight: '',
          valid_till: '',
        });
      }
    })().catch(setLoadErr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (loadErr) return <Err error={loadErr} />;
  if (!canWrite) return <p className="err">CA advance nahi le sakta</p>;
  if (!v) return <Loader />;
  const used = edit && (edit.used || edit.used_mg);
  const set = (k, val) => setV(x => ({ ...x, [k]: val }));
  const board = (m, p) => rates.find(r => r.metal === m && r.purity === p)?.paise_per_g || 0;
  const safe = fn => {
    try {
      return fn();
    } catch {
      return 0;
    }
  };
  const amt = safe(() => toPaise(v.amount));
  const r = v.rate ? safe(() => toPaise(v.rate)) : board(v.metal, v.purity);
  const mgs = v.weight ? safe(() => toMg(v.weight)) : r ? Math.floor((amt * 1000) / r) : 0;
  const fillCustomer = p => setV(x => ({ ...x, name: p.name, mobile: p.mobile, address: p.address || '' }));
  const onMobile = async m => {
    if (!/^\d{10}$/.test(m)) return;
    const p = (await api.get('/parties', { q: m }).catch(() => [])).find(x => x.mobile === m);
    if (p) fillCustomer(p);
  };
  const save = async e => {
    e.preventDefault();
    const b = {
      customer: { name: v.name, mobile: v.mobile, address: v.address },
      amount: v.amount,
      mode: v.mode,
      note: v.note,
      valid_till: v.valid_till || null,
      fix: v.fix,
      metal: v.metal,
      purity: v.purity,
      rate: isOwner ? v.rate : '',
      weight: v.weight,
    };
    try {
      if (edit) {
        await api.put('/advances/' + edit.id, b);
        nav('/advances/' + edit.id);
      } else nav('/advances/' + (await api.post('/advances', b)).id);
    } catch (x) {
      setErr(x.message);
    }
  };
  const field = (k, label, props = {}) => (
    <div>
      <label htmlFor={`af-${k}`}>{label}</label>
      <input id={`af-${k}`} value={v[k]} onChange={e => set(k, e.target.value)} {...props} />
    </div>
  );
  return (
    <>
      <Top title={edit ? `Advance ${edit.number} badlo` : 'Naya advance / rate fix'}>
        <Link className="btn" to={edit ? '/advances/' + edit.id : '/advances'}>
          {edit ? 'Rehne do' : '← Advance list'}
        </Link>
      </Top>
      <form className="grid bill-grid" onSubmit={save}>
        <div>
          <div className="card">
            <h2>Grahak</h2>
            <div className="grid g3">
              {field('mobile', 'Mobile', { inputMode: 'numeric', maxLength: 10, required: true, disabled: !!edit, onBlur: e => onMobile(e.target.value) })}
              {field('name', 'Naam', { required: true, disabled: !!edit })}
              {field('address', 'Pata', { disabled: !!edit })}
              {!edit && <PartyPick name={v.name} mobile={v.mobile} onPick={fillCustomer} />}
            </div>
            <p className="muted" style={{ margin: '8px 0 0' }}>
              Purana grahak naam ya mobile likhte hi neeche dikhega.
            </p>
          </div>
          {used ? (
            <p className="card">
              Is advance ko bill mein lagaya ja chuka hai, isliye ab sirf "Kab tak" aur note badlega. Rakam ya rate badalna ho to pehle bill se advance hatao.
            </p>
          ) : null}
          <div className="card">
            <h2>Paisa</h2>
            <div className="grid g3">
              {field('amount', 'Kitna ₹ diya', { inputMode: 'decimal', required: true, disabled: !!used })}
              <div>
                <label htmlFor="af-mode">Kaise</label>
                <select id="af-mode" value={v.mode} disabled={!!used} onChange={e => set('mode', e.target.value)}>
                  {MODES.map(m => (
                    <option key={m} value={m}>
                      {MODE_NAME[m]}
                    </option>
                  ))}
                </select>
              </div>
              {field('note', 'Note', { placeholder: 'jaise: shaadi ka set' })}
            </div>
          </div>
          <div className="card">
            <h2>
              <label className="pill">
                <input type="checkbox" checked={v.fix} disabled={!!used} onChange={e => set('fix', e.target.checked)} /> Rate fix karna hai
              </label>
            </h2>
            {v.fix && (
              <>
                <div className="grid g3">
                  <div>
                    <label htmlFor="af-metal">Metal</label>
                    <select
                      id="af-metal"
                      value={v.metal}
                      disabled={!!used}
                      onChange={e => setV(x => ({ ...x, metal: e.target.value, purity: e.target.value === 'gold' ? '18K' : '999' }))}
                    >
                      <option value="gold">Gold</option>
                      <option value="silver">Chandi</option>
                    </select>
                  </div>
                  {v.metal === 'gold' && (
                    <div>
                      <label htmlFor="af-purity">Purity</label>
                      <select id="af-purity" value={v.purity} disabled={!!used} onChange={e => set('purity', e.target.value)}>
                        {GOLD_PURITIES.map(p => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  {field('rate', `Rate ₹/g ${isOwner ? '(khaali = aaj ka board)' : '(aaj ka board)'}`, {
                    inputMode: 'decimal',
                    disabled: !isOwner || !!used,
                    placeholder: board(v.metal, v.purity) ? M(board(v.metal, v.purity)) : 'rate nahi',
                  })}
                  {field('weight', 'Kitne gram ka rate fix', { inputMode: 'decimal', disabled: !!used })}
                </div>
                <p className="muted" style={{ margin: '8px 0 0' }}>
                  Gram khaali chhodo to rakam ÷ rate jitne gram fix honge.
                </p>
              </>
            )}
            <div className="grid g3" style={{ marginTop: 10 }}>
              {field('valid_till', 'Kab tak (rate fix ki aakhri tareekh)', { type: 'date' })}
            </div>
          </div>
        </div>
        <div className="card sumcard">
          <h2>Saar</h2>
          <table className="sumbox">
            <tbody>
              <tr>
                <td>Advance</td>
                <td className="n">₹{M(amt)}</td>
              </tr>
              <tr>
                <td>Mode</td>
                <td className="n">{MODE_NAME[v.mode]}</td>
              </tr>
              {v.fix ? (
                <>
                  <tr>
                    <td>Rate fix</td>
                    <td className="n">
                      {metalName(v.metal)} {v.purity}
                    </td>
                  </tr>
                  <tr>
                    <td>Rate</td>
                    <td className="n">{r ? '₹' + M(r) + '/g' : '—'}</td>
                  </tr>
                  <tr className="big">
                    <td>Fix gram</td>
                    <td className="n">{W(mgs)} g</td>
                  </tr>
                  {mgs > 0 && r > 0 && (
                    <tr>
                      <td>In gram ki keemat</td>
                      <td className="n">₹{M(Math.round((mgs * r) / 1000))}</td>
                    </tr>
                  )}
                </>
              ) : (
                <tr>
                  <td>Rate fix</td>
                  <td className="n">nahi</td>
                </tr>
              )}
              {v.valid_till && (
                <tr>
                  <td>Kab tak</td>
                  <td className="n">{dmy(v.valid_till)}</td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="err" role="alert">
            {err}
          </p>
          <button className="btn primary" style={{ width: '100%' }}>
            {edit ? 'Badlav save karo' : 'Advance save karo'}
          </button>
        </div>
      </form>
    </>
  );
}
