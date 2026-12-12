// One karigar: issue metal, receive jewellery, pay labour, printable statement. Owner can cancel an entry.
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useSettings } from '../hooks/useSettings.js';
import { Err, Loader, Table, Top, BtnLink, ActionButton } from '../components/ui.jsx';
import DocHeader, { SignBox } from '../components/DocHeader.jsx';
import { KG, kgBal } from './Karigars.jsx';
import { M, W, dmy, today, formData, MODES, MODE_NAME } from '../utils/format.js';

const KIND = { issue: 'Diya (metal)', receive: 'Wapas aaya', pay: 'Majdoori di' };

export default function KarigarView() {
  const { id } = useParams();
  const { isOwner, canWrite } = useMe();
  const s = useSettings();
  const { data, error, reload } = useLoad(() => api.get('/karigars/' + id), [id]);
  const [kind, setKind] = useState('issue');
  const [msg, setMsg] = useState('');
  if (error) return <Err error={error} />;
  if (!data || !s) return <Loader />;
  const { karigar: k, txns, balance: b } = data;
  const save = async e => {
    e.preventDefault();
    const f = e.currentTarget;
    try {
      await api.post(`/karigars/${id}/txns`, formData(f));
      f.reset();
      setKind('issue');
      setMsg('');
      reload();
    } catch (x) {
      setMsg(x.message);
    }
  };
  const cut = async t => {
    const reason = prompt('Ye entry kyun hata rahe ho?');
    if (!reason) return;
    await api.post(`/karigars/txns/${t}/cancel`, { reason });
    reload();
  };
  return (
    <>
      <Top title={k.name}>
        <button className="btn dark" onClick={() => print()}>
          Statement print
        </button>
        <BtnLink to="/karigars">← Sab karigar</BtnLink>
      </Top>
      <div className="grid g3 noprint" style={{ marginBottom: 16 }}>
        <div className="kpi dark">
          <span>Gold unke paas (fine)</span>
          <b>{KG(b.gold_mg)}</b>
          <small>{b.gold_mg < 0 ? 'unka dukaan par baaki' : 'dukaan ka unke paas'}</small>
        </div>
        <div className="kpi">
          <span>Chandi unke paas (fine)</span>
          <b>{KG(b.silver_mg)}</b>
        </div>
        <div className="kpi">
          <span>Majdoori dena baaki</span>
          <b>₹{M(b.money)}</b>
          {k.mobile && <small>{k.mobile}</small>}
        </div>
      </div>
      {canWrite && (
        <form className="card noprint" onSubmit={save}>
          <h2>Nayi entry</h2>
          <div className="toolbar" role="radiogroup" aria-label="Entry type" style={{ marginBottom: 10 }}>
            {Object.entries(KIND).map(([v, l]) => (
              <label className="pill" key={v}>
                <input type="radio" name="kind" value={v} checked={kind === v} onChange={() => setKind(v)} /> {l}
              </label>
            ))}
          </div>
          <div className="grid g4" key={kind}>
            {kind === 'pay' ? (
              <>
                <div>
                  <label htmlFor="kt-amount">Kitna diya ₹</label>
                  <input id="kt-amount" name="amount" inputMode="decimal" required />
                </div>
                <div>
                  <label htmlFor="kt-mode">Mode</label>
                  <select id="kt-mode" name="mode">
                    {MODES.map(m => (
                      <option key={m} value={m}>
                        {MODE_NAME[m]}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label htmlFor="kt-metal">Metal</label>
                  <select id="kt-metal" name="metal">
                    <option value="gold">Gold</option>
                    <option value="silver">Chandi</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="kt-item">{kind === 'issue' ? 'Kya diya (pasa, purana gehna…)' : 'Kya aaya (gehna)'}</label>
                  <input id="kt-item" name="item" />
                </div>
                <div>
                  <label htmlFor="kt-gross">{kind === 'issue' ? 'Weight' : 'Net weight (bina stone)'} g</label>
                  <input id="kt-gross" name="gross" inputMode="decimal" required />
                </div>
                <div>
                  <label htmlFor="kt-purity">Purity %</label>
                  <input id="kt-purity" name="purity" inputMode="decimal" defaultValue={kind === 'issue' ? '99.5' : '91.6'} required />
                </div>
                {kind === 'receive' && (
                  <>
                    <div>
                      <label htmlFor="kt-wastage">Wastage chhoot (fine g)</label>
                      <input id="kt-wastage" name="wastage" inputMode="decimal" />
                    </div>
                    <div>
                      <label htmlFor="kt-labour">Majdoori ₹</label>
                      <input id="kt-labour" name="labour" inputMode="decimal" />
                    </div>
                  </>
                )}
              </>
            )}
            <div className="span-all">
              <label htmlFor="kt-note">Note</label>
              <input id="kt-note" name="note" />
            </div>
          </div>
          {msg && <p className="err">{msg}</p>}
          <button className="btn primary">Entry save karo</button>
        </form>
      )}
      <article className="doc inv">
        <DocHeader
          s={s}
          title="Karigar Statement"
          pairs={[
            ['Karigar', k.name + (k.mobile ? ' · ' + k.mobile : '')],
            ['Date', dmy(today())],
          ]}
        />
        <div className="box">
          <Table
            cols={['Date', 'Kya', 'Saamaan', 'Weight g', 'Purity', 'Fine g', 'Wastage chhoot', 'Majdoori ₹', 'Diya ₹', 'Note', '']}
            num={[3, 5, 6, 7, 8]}
            empty="Abhi koi entry nahi"
          >
            {txns.map(t => (
              <tr key={t.id} className={t.cancelled ? 'cut' : ''}>
                <td>{dmy(t.date)}</td>
                <td>
                  {KIND[t.kind]}
                  {t.metal ? ` · ${t.metal === 'gold' ? 'gold' : 'chandi'}` : ''}
                </td>
                <td>{t.item}</td>
                <td className="n">{t.gross_mg ? W(t.gross_mg) : ''}</td>
                <td className="n">{t.purity_bp ? (t.purity_bp / 100).toFixed(2) + '%' : ''}</td>
                <td className="n">{t.fine_mg ? (t.kind === 'receive' ? '− ' : '+ ') + W(t.fine_mg) : ''}</td>
                <td className="n">{t.wastage_mg ? '− ' + W(t.wastage_mg) : ''}</td>
                <td className="n">{t.labour ? M(t.labour) : ''}</td>
                <td className="n">
                  {t.amount ? (
                    <>
                      {M(t.amount)} <span className="sub">{MODE_NAME[t.mode] || ''}</span>
                    </>
                  ) : (
                    ''
                  )}
                </td>
                <td>
                  {t.note}
                  {t.cancelled && <span className="tag bad">hataya</span>}
                </td>
                <td className="noprint">
                  {!t.cancelled && isOwner && (
                    <ActionButton small kind="danger" onClick={() => cut(t.id)}>
                      Hatao
                    </ActionButton>
                  )}
                </td>
              </tr>
            ))}
          </Table>
          <p style={{ padding: '6px 10px', margin: 0 }}>
            <b>Baaki:</b> {kgBal(b)}
            {b.money ? ` · Majdoori dena ₹${M(b.money)}` : ''}
          </p>
        </div>
        <div className="box cols bottom two">
          <div>
            Karigar signature
            <div className="signspace" />
          </div>
          <SignBox s={s} />
        </div>
      </article>
    </>
  );
}
