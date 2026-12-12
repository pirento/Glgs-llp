// AI munim: Hinglish text → a draft (payment / bill / quotation) or a short answer. The app does the maths; saving is always a Confirm click.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { udhaarChanged } from '../hooks/useSettings.js';
import { Table, Top } from '../components/ui.jsx';
import { MODES, MODE_NAME, formData, dt } from '../utils/format.js';

function PaymentDraft({ r }) {
  const [done, setDone] = useState('');
  if (!r.parties.length) return <>"{r.party_name || ''}" naam ki party nahi mili. Pehle party jodo.</>;
  if (done) return <>{done}</>;
  return (
    <form
      className="grid"
      style={{ gap: 6 }}
      onSubmit={async e => {
        e.preventDefault();
        const f = formData(e.currentTarget);
        try {
          const x = await api.post('/payments', { ...f, direction: 'in', auto_allocate: true });
          api.post(`/ai/${r.draft_id}/used`).catch(() => {});
          udhaarChanged();
          setDone(`Save ho gaya (${x.number}). ₹${f.amount} ${MODE_NAME[f.mode]}.`);
        } catch (x) {
          alert(x.message);
        }
      }}
    >
      Payment ka draft:
      <select name="party_id" aria-label="Party">
        {r.parties.map(p => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.mobile})
          </option>
        ))}
      </select>
      <input name="amount" defaultValue={r.draft.amount ?? ''} inputMode="decimal" aria-label="Amount" required />
      <select name="mode" aria-label="Mode" defaultValue={r.draft.mode}>
        {MODES.map(m => (
          <option key={m} value={m}>
            {MODE_NAME[m]}
          </option>
        ))}
      </select>
      <button className="btn primary small">Confirm karke save</button>
    </form>
  );
}

export default function Ai() {
  const { isOwner } = useMe();
  const nav = useNavigate();
  const { data: st } = useLoad(() => api.get('/ai'), []);
  const { data: log } = useLoad(() => (isOwner ? api.get('/ai/log') : null), [isOwner]);
  const [chat, setChat] = useState([]);
  const send = async e => {
    e.preventDefault();
    const f = e.currentTarget,
      text = f.text.value;
    f.reset();
    const n = chat.length + 1;
    setChat(c => [...c, { who: 'me', text }, { who: 'ai', text: '…' }]);
    const put = v => setChat(c => c.map((m, i) => (i === n ? { who: 'ai', ...v } : m)));
    try {
      const r = await api.post('/ai', { text });
      if (r.intent === 'payment') put({ node: <PaymentDraft r={r} /> });
      else if (r.intent === 'quotation' || r.intent === 'invoice')
        put({
          node: (
            <>
              {r.intent === 'quotation' ? 'Quotation' : 'Bill'} ka draft: {r.draft.customer.name} · {r.draft.line.purity} {r.draft.line.gross} g · making{' '}
              {r.draft.line.making}/g
              <br />
              <button
                className="btn primary small"
                onClick={() => {
                  api.post(`/ai/${r.draft_id}/used`).catch(() => {});
                  nav('/new/' + r.intent, { state: { prefill: r.draft } });
                }}
              >
                Form kholo
              </button>
            </>
          ),
        });
      else put({ text: r.reply });
    } catch (x) {
      put({ text: x.message });
    }
  };
  return (
    <>
      <Top title="AI munim" />
      <div className="card">
        {st && !st.enabled && (
          <div className="banner" role="status">
            <div>
              AI munim abhi band hai: server par Claude ki API key nahi lagi.{' '}
              {isOwner ? (
                <>
                  Chalu karne ke liye: platform.claude.com par account → API keys → nayi key → server ki .env mein <code>ANTHROPIC_API_KEY=</code> ke aage daalo
                  → app restart.
                </>
              ) : (
                'Owner se chalu karwao.'
              )}{' '}
              Tab tak baaki sab (bill, khata, girvi) normal chalta hai.
            </div>
          </div>
        )}
        <p style={{ color: 'var(--muted)', marginTop: 0 }}>
          Hinglish mein likho. AI sirf draft banata hai; hisaab app karta hai aur save aap Confirm se karte ho.
          <br />
          Jaise: "Ramesh ne 20 hazaar UPI se diye" · "Sunita ji ke liye 15 gram 22K haar ki quotation, making 600 per gram" · "aaj kitni sale hui" · "Ramesh ka
          kitna baaki hai"
        </p>
        <div className="chat" aria-live="polite">
          {chat.map((m, i) => (
            <div key={i} className={'bubble ' + m.who} style={{ whiteSpace: 'pre-line' }}>
              {m.node || m.text}
            </div>
          ))}
        </div>
        <form className="row" style={{ marginTop: 12 }} onSubmit={send}>
          <div>
            <label htmlFor="at" className="sr">
              Likho
            </label>
            <input id="at" name="text" required autoComplete="off" placeholder="Yahan likho…" maxLength={500} />
          </div>
          <button className="btn primary" style={{ flex: '0 0 auto' }}>
            Bhejo
          </button>
        </form>
      </div>
      {log && (
        <div className="card">
          <h2>
            AI ka hisaab{' '}
            <small className="muted">
              (is mahine {log.used} / {log.limit} draft)
            </small>
          </h2>
          <Table cols={['Kab', 'Kisne', 'Likha', 'Nateeja', 'Use hua']}>
            {log.rows.map(a => (
              <tr key={a.id}>
                <td>{dt(a.created_at)}</td>
                <td>{a.user}</td>
                <td>{a.prompt}</td>
                <td>{a.error ? <span className="err">{a.error}</span> : a.draft?.intent || ''}</td>
                <td>{a.used ? 'Haan' : ''}</td>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </>
  );
}
