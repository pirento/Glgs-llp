// One girvi: interest till today, jama, chhudana (release), neelam (owner), printable statement.
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Table, Top, WaButton, BtnLink } from '../components/ui.jsx';
import DocHeader, { SignBox } from '../components/DocHeader.jsx';
import { G_STATUS, girviMsg } from './Girvi.jsx';
import { M, W, dmy, today, formData, MODES, MODE_NAME, rs } from '../utils/format.js';

const METHOD = { month: 'har shuru hua mahina', day: 'din ke hisaab se', compound: 'saal par byaaj judta hai (chakravriddhi)' };
const ModeSelect = ({ id }) => (
  <select id={id} name="mode">
    {MODES.map(m => (
      <option key={m} value={m}>
        {MODE_NAME[m]}
      </option>
    ))}
  </select>
);

export default function GirviView() {
  const { id } = useParams();
  const { isOwner, canWrite } = useMe();
  const { data, error, reload } = useLoad(() => api.get('/girvi/' + id), [id]);
  const [msg, setMsg] = useState({});
  if (error) return <Err error={error} />;
  if (!data) return <Loader />;
  const { girvi: g, payments, settings: s } = data;
  const chalu = g.status === 'chalu';
  const act = (key, fn) => async e => {
    e.preventDefault();
    const f = formData(e.currentTarget);
    try {
      await fn(f);
      setMsg({});
      reload();
    } catch (x) {
      setMsg({ [key]: x.message });
    }
  };
  const neelam = async () => {
    const note = prompt('Neelami ka note (kab, kisko, kitne mein):');
    if (!note) return;
    try {
      await api.post(`/girvi/${id}/neelam`, { note });
      reload();
    } catch (x) {
      alert(x.message);
    }
  };
  return (
    <>
      <Top title={'Girvi ' + g.old_no}>
        {chalu && <WaButton mobile={g.mobile} text={girviMsg(g, s)} />}
        <button className="btn dark" onClick={() => print()}>
          Receipt print
        </button>
        <BtnLink to="/girvi">← Sab girvi</BtnLink>
      </Top>
      {chalu && canWrite && (
        <div className="grid g2 noprint" style={{ alignItems: 'start' }}>
          <form className="card" onSubmit={act('j', f => api.post(`/girvi/${id}/jama`, f))}>
            <h2>Jama (byaaj / thoda mool)</h2>
            <div className="row">
              <div>
                <label htmlFor="ja">Amount ₹</label>
                <input id="ja" name="amount" inputMode="decimal" required />
              </div>
              <div>
                <label htmlFor="jm">Mode</label>
                <ModeSelect id="jm" />
              </div>
              <div>
                <label htmlFor="jn">Note</label>
                <input id="jn" name="note" />
              </div>
            </div>
            <p className="err">{msg.j}</p>
            <button className="btn primary">Jama karo</button>
          </form>
          <form
            className="card"
            onSubmit={act('r', async f => {
              if (!confirm('Saamaan wapas dena hai aur girvi band karni hai?')) throw new Error('Rehne diya');
              await api.post(`/girvi/${id}/release`, f);
            })}
          >
            <h2>Chhudao (poora hisaab)</h2>
            <p>
              Aaj kul banta hai: <b>₹{M(g.due)}</b>
            </p>
            <div className="row">
              <div>
                <label htmlFor="ra">Mila ₹</label>
                <input id="ra" name="amount" inputMode="decimal" defaultValue={rs(g.due)} />
              </div>
              <div>
                <label htmlFor="rm">Mode</label>
                <ModeSelect id="rm" />
              </div>
              {isOwner && (
                <div>
                  <label htmlFor="rw">Maafi ₹ (owner)</label>
                  <input id="rw" name="waive" inputMode="decimal" defaultValue="0" />
                </div>
              )}
            </div>
            <p className="err">{msg.r}</p>
            <button className="btn primary">Saamaan wapas do · chhuda</button>{' '}
            {isOwner && (
              <button type="button" className="btn danger" onClick={neelam}>
                Neelam
              </button>
            )}
          </form>
        </div>
      )}
      <article className="doc inv">
        <DocHeader
          s={s}
          title="Girvi Statement"
          pairs={[
            ['Girvi No.', g.old_no],
            ['Date', dmy(g.date)],
            ['Haalat', G_STATUS[g.status] + (g.released_on ? ' · ' + dmy(g.released_on) : '')],
            ['Aaj', dmy(today())],
          ]}
        />
        <div className="box cols bill-to">
          <div>
            <span className="lbl">Girvi rakhne wala</span>
            <div className="cust">{g.name}</div>
            <div>{[g.mobile && 'Mobile: ' + g.mobile, g.address].filter(Boolean).join(' · ')}</div>
          </div>
          <div>
            Saamaan: <b>{g.item}</b>
            <br />
            Metal: {g.metal}
            <br />
            Weight: {W(g.gross_mg)} g gross · {W(g.net_mg)} g net
          </div>
        </div>
        <div className="box" style={{ padding: 10 }}>
          <table className="sumbox" style={{ maxWidth: 420, marginLeft: 'auto' }}>
            <tbody>
              <tr>
                <td>Mool (principal)</td>
                <td className="n">{M(g.principal)}</td>
              </tr>
              <tr>
                <td>
                  Byaaj {(g.rate_bp / 100).toFixed(2)}% mahina · {g.months} mahine ({g.days} din)
                  <div className="sub">{METHOD[s.girvi.method] || s.girvi.method}</div>
                </td>
                <td className="n">{M(g.interest)}</td>
              </tr>
              <tr>
                <td>Ab tak jama</td>
                <td className="n">− {M(g.paid)}</td>
              </tr>
              <tr className="big">
                <td>{chalu ? 'Aaj chhudane par' : 'Baaki'}</td>
                <td className="n">₹ {M(chalu ? g.due : 0)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="sec">Len-den</div>
        <Table
          cols={['Date', 'Kya', 'Mode', 'Amount', 'Note', 'Kisne']}
          num={[3]}
          empty={g.paid ? 'Import se pehle ka jama upar "Ab tak jama" mein hai.' : 'Abhi koi len-den nahi'}
        >
          {payments.map(p => (
            <tr key={p.id}>
              <td>{dmy(p.date)}</td>
              <td>{p.kind}</td>
              <td>{MODE_NAME[p.mode] || ''}</td>
              <td className="n">{M(p.amount)}</td>
              <td>{p.note}</td>
              <td>{p.user}</td>
            </tr>
          ))}
        </Table>
        {g.note && (
          <p>
            <b>Note:</b> {g.note}
          </p>
        )}
        <div className="box cols bottom two">
          <div>
            Girvi rakhne wale ka sign
            <div className="signspace" />
          </div>
          <SignBox s={s} />
        </div>
      </article>
    </>
  );
}
