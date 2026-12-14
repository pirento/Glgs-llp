// Bills started but not saved (kept in this browser): open one to finish it, or delete it.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMe } from '../hooks/useMe.js';
import { Table, Top, BtnLink } from '../components/ui.jsx';
import { W, dt } from '../utils/format.js';
import { dropDraft, listDrafts } from '../utils/drafts.js';

export default function Drafts() {
  const { user } = useMe();
  const nav = useNavigate();
  const [list, setList] = useState(() => listDrafts(user.id));
  useEffect(() => {
    const load = () => setList(listDrafts(user.id));
    window.addEventListener('drafts-changed', load);
    return () => window.removeEventListener('drafts-changed', load);
  }, [user.id]);
  const del = d => confirm(`Ye draft (${d.st.customer.name || 'bina naam'}) hata dein? Wapas nahi aayega.`) && dropDraft(user.id, d.id);

  return (
    <>
      <Top title="Draft bill">
        <BtnLink to="/new/invoice" kind="primary">
          + Naya bill
        </BtnLink>
      </Top>
      <p className="muted">
        Jo bill shuru kiya par save nahi hua, wo yahan apne aap aa jaata hai. Kholo to wahin se aage likho; bill save hote hi draft yahan se hat jaata hai.
        Draft sirf isi computer / phone ke browser mein rehta hai.
      </p>
      <Table cols={['#', 'Kab', 'Kya', 'Grahak', 'Gehne', '']} num={[4]} empty="Koi adhura bill nahi hai">
        {list.map((d, i) => {
          const lines = d.st.lines.filter(l => l.gross);
          const g = lines.reduce((s, l) => s + Number(l.gross || 0), 0);
          return (
            <tr key={d.id}>
              <td>{i + 1}</td>
              <td>{dt(d.at)}</td>
              <td>{d.kind === 'quotation' ? 'Quotation' : 'Bill'}</td>
              <td>
                {d.st.customer.name || <span className="muted">bina naam</span>}
                {d.st.customer.mobile && <div className="muted">{d.st.customer.mobile}</div>}
              </td>
              <td className="n">{lines.length ? `${lines.length} · ${W(Math.round(g * 1000))} g` : '—'}</td>
              <td>
                <div className="toolbar">
                  <button className="btn small primary" onClick={() => nav(`/new/${d.kind}`, { state: { draft: d.id } })}>
                    Kholo
                  </button>
                  <button className="btn small danger" onClick={() => del(d)}>
                    Hatao
                  </button>
                </div>
              </td>
            </tr>
          );
        })}
      </Table>
    </>
  );
}
