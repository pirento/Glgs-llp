// Stock register: pieces in the shop / on approval / sold / out, totals by purity, add / edit, approval,
// labels, camera QR scan, and the movement history of one piece (/stock/:id).
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, download } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { useSettings } from '../hooks/useSettings.js';
import { useQueryForm } from '../hooks/useQueryForm.js';
import { Err, Loader, Table, Top, WaButton, sureDelete } from '../components/ui.jsx';
import QrScan from '../components/QrScan.jsx';
import { GOLD_PURITIES, SILVER_PURITIES } from '../utils/calc.js';
import { W, dmy, dt, daysSince, formData } from '../utils/format.js';

const ST = { in: 'Dukaan mein', approval: 'Approval par (customer ke ghar)', sold: 'Bik gaya', out: 'Bahar (galaya / karigar)' };
const MOVE = {
  add: 'Stock mein aaya',
  edit: 'Badla',
  sold: 'Bik gaya',
  bill_cancel: 'Bill cancel, wapas',
  bill_edit: 'Bill badla, wapas',
  return: 'Wapsi, wapas',
  approval: 'Approval par diya',
  approval_back: 'Approval se wapas',
  back: 'Wapas',
  out: 'Bahar',
  delete: 'Delete',
};

export default function Stock() {
  const { id } = useParams();
  const nav = useNavigate();
  const { isOwner, canWrite } = useMe();
  const S = useSettings();
  const { params, key, submit, set } = useQueryForm();
  const status = params.status || 'in';
  const { data, error, reload } = useLoad(() => api.get('/stock', { status, q: params.q }), [key]);
  const hist = useLoad(() => (id ? api.get('/stock/movements', { stock_id: id }) : Promise.resolve(null)), [id]);
  const [editing, setEditing] = useState(null);
  const [metal, setMetal] = useState('gold');
  const [appr, setAppr] = useState(null);
  const [scan, setScan] = useState(false);
  const [msg, setMsg] = useState('');
  if (error) return <Err error={error} />;
  if (!data || !S) return <Loader />;
  const { rows, summary, approval } = data;
  const run = async fn => {
    try {
      await fn();
      reload();
    } catch (x) {
      alert(x.message);
    }
  };
  const startEdit = it => {
    setEditing(it);
    setMetal(it.metal);
    setMsg('');
    setTimeout(() => document.getElementById('sti')?.focus(), 0);
  };
  const saveItem = async e => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      editing ? await api.put('/stock/' + editing.id, formData(form)) : await api.post('/stock', formData(form));
      setEditing(null);
      form.reset();
      setMsg(editing ? 'Badlav save ho gaya' : 'Stock mein jud gaya');
      reload();
    } catch (x) {
      setMsg(x.message);
    }
  };
  const ed = editing || {};
  return (
    <>
      <Top title="Stock register">
        <button className="btn" onClick={() => setScan(s => !s)}>
          📷 QR scan
        </button>
        <button className="btn" onClick={() => download('/reports/stock', { format: 'csv', status }).catch(x => alert(x.message))}>
          Excel
        </button>
      </Top>
      {scan && (
        <QrScan
          onClose={() => setScan(false)}
          onResult={code => {
            setScan(false);
            set({ q: code, status: '' });
          }}
        />
      )}
      {id && (
        <div className="card">
          <h2>
            Is saamaan ki history{' '}
            <Link className="btn small" to="/stock">
              Band karo
            </Link>
          </h2>
          {hist.error ? (
            <Err error={hist.error} />
          ) : !hist.data ? (
            <Loader />
          ) : (
            <Table cols={['Kab', 'Kya hua', 'Bill / note', 'Kisne']} empty="Koi history nahi">
              {hist.data.map(m => (
                <tr key={m.id}>
                  <td>{dt(m.created_at)}</td>
                  <td>{MOVE[m.kind] || m.kind}</td>
                  <td>{[m.ref, m.note].filter(Boolean).join(' · ')}</td>
                  <td>{m.user_id?.name || ''}</td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      )}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        {summary.length ? (
          summary.map(x => (
            <div className="kpi" key={x.metal + x.purity}>
              <span>
                {x.metal === 'gold' ? 'Gold' : 'Chandi'} {x.purity} · {x.pcs} pcs
              </span>
              <b>{W(x.net_mg)} g</b>
              <small>gross {W(x.gross_mg)} g</small>
            </div>
          ))
        ) : (
          <div className="kpi">
            <span>Dukaan mein</span>
            <b>0 g</b>
            <small>Neeche se saamaan jodo</small>
          </div>
        )}
        {approval.n > 0 && (
          <div className="kpi dark">
            <span>Approval par · {approval.n} piece</span>
            <b>{W(approval.net_mg)} g</b>
            <small>customer ke ghar</small>
          </div>
        )}
      </div>
      {appr && (
        <form
          className="card"
          onSubmit={async e => {
            e.preventDefault();
            await run(() => api.post(`/stock/${appr.id}/approval`, formData(e.currentTarget)));
            setAppr(null);
          }}
        >
          <h2>
            Approval par do: {appr.item} {appr.huid && '· ' + appr.huid}
          </h2>
          <div className="row">
            <div>
              <label htmlFor="apm">Customer mobile</label>
              <input id="apm" name="mobile" inputMode="numeric" maxLength={10} required autoFocus />
            </div>
            <div>
              <label htmlFor="apn">Naam</label>
              <input id="apn" name="name" required />
            </div>
            <button className="btn primary" style={{ flex: '0 0 auto' }}>
              Approval par do
            </button>
            <button type="button" className="btn" style={{ flex: '0 0 auto' }} onClick={() => setAppr(null)}>
              Rehne do
            </button>
          </div>
        </form>
      )}
      <div className="grid g2 split" style={{ alignItems: 'start' }}>
        <div className="card">
          <form className="row" onSubmit={submit} key={key}>
            <div>
              <label htmlFor="sqq">Dhoondo (HUID, saamaan, purity, naam)</label>
              <input id="sqq" name="q" defaultValue={params.q} />
            </div>
            <div>
              <label htmlFor="sqs">Haalat</label>
              <select id="sqs" name="status" defaultValue={status}>
                {Object.entries(ST).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <button className="btn" style={{ flex: '0 0 auto' }}>
              Dhoondo
            </button>
          </form>
          {rows.length > 0 && status !== 'sold' && (
            <div className="toolbar" style={{ margin: '10px 0' }}>
              <Link className="btn small" to={`/labels?ids=${rows.map(x => x.id).join(',')}`}>
                In sab ke label print ({rows.length})
              </Link>
            </div>
          )}
          <Table
            cols={['HUID', 'Saamaan', 'Purity', 'Gross g', 'Net g', status === 'sold' ? 'Bill' : status === 'approval' ? 'Kiske paas' : 'Kab aaya', '']}
            num={[3, 4]}
            empty="Kuch nahi mila"
          >
            {rows.map(x => (
              <tr key={x.id}>
                <td>{x.huid || '—'}</td>
                <td>
                  {x.item}
                  {x.pcs > 1 && ` · ${x.pcs} pcs`}
                </td>
                <td>
                  {x.metal === 'gold' ? 'Gold' : 'Chandi'} {x.purity}
                </td>
                <td className="n">{W(x.gross_mg)}</td>
                <td className="n">{W(x.net_mg)}</td>
                <td>
                  {x.invoice_id ? (
                    <Link to={`/bills/${x.invoice_id._id}`}>{x.bill_no}</Link>
                  ) : x.status === 'approval' ? (
                    <>
                      {x.approval_name}
                      <div className="sub">
                        {x.approval_mobile} · {daysSince(x.approval_date)} din se
                      </div>
                    </>
                  ) : (
                    dmy(x.created_at)
                  )}
                </td>
                <td>
                  <div className="toolbar">
                    <button className="btn small" onClick={() => nav(`/stock/${x.id}?${key}`)}>
                      History
                    </button>
                    {x.status === 'in' && (
                      <>
                        <Link className="btn small" to={`/labels?ids=${x.id}`}>
                          Label
                        </Link>
                        {canWrite && (
                          <button className="btn small" onClick={() => setAppr(x)}>
                            Approval
                          </button>
                        )}
                        {isOwner && (
                          <button
                            className="btn small danger"
                            onClick={() => {
                              const note = prompt('Stock se kyun nikal rahe ho? (galaya, karigar ko diya…)');
                              if (note) run(() => api.post(`/stock/${x.id}/out`, { note }));
                            }}
                          >
                            Bahar
                          </button>
                        )}
                      </>
                    )}
                    {isOwner && ['in', 'approval'].includes(x.status) && (
                      <button className="btn small" onClick={() => startEdit(x)}>
                        Badlo
                      </button>
                    )}
                    {isOwner && x.status !== 'sold' && (
                      <button
                        className="btn small danger"
                        onClick={() => {
                          const word = sureDelete(`Stock ka saamaan "${x.item}"${x.huid ? ' (' + x.huid + ')' : ''}`);
                          if (word) run(() => api.del('/stock/' + x.id, word));
                        }}
                      >
                        Delete
                      </button>
                    )}
                    {x.status === 'approval' && (
                      <>
                        {canWrite && (
                          <button
                            className="btn small primary"
                            onClick={() => confirm('Gehna wapas aa gaya? Stock mein wapas jayega.') && run(() => api.post(`/stock/${x.id}/back`, {}))}
                          >
                            Wapas aaya
                          </button>
                        )}
                        <WaButton
                          mobile={x.approval_mobile}
                          label="Yaad dilao"
                          text={`Namaste ${x.approval_name} ji, ${S.shop.name} se approval par liya ${x.item} (${W(x.net_mg)} g) ${daysSince(x.approval_date)} din se aapke paas hai. Pasand aaye to bill banwa lein, warna wapas kar dein. Dhanyavaad!`}
                        />
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
          {status === 'approval' && <p className="muted">Customer gehna le le to bill mein uska HUID daalo: bill banate hi ye "bik gaya" ho jayega.</p>}
        </div>
        {canWrite && (
          <form className="card" onSubmit={saveItem} key={ed.id || 'new'}>
            <h2>{editing ? `Saamaan badlo: ${ed.item}${ed.huid ? ' · ' + ed.huid : ''}` : 'Naya saamaan jodo'}</h2>
            <div className="grid g2">
              <div>
                <label htmlFor="sth">HUID (6 akshar, ho to)</label>
                <input id="sth" name="huid" maxLength={6} autoComplete="off" defaultValue={ed.huid} />
              </div>
              <div>
                <label htmlFor="sti">Saamaan</label>
                <input id="sti" name="item" required placeholder="Haar, jhumka…" defaultValue={ed.item} />
              </div>
              <div>
                <label htmlFor="stm">Metal</label>
                <select id="stm" name="metal" value={metal} onChange={e => setMetal(e.target.value)}>
                  <option value="gold">Gold</option>
                  <option value="silver">Chandi</option>
                </select>
              </div>
              <div>
                <label htmlFor="stp">Purity</label>
                <select id="stp" name="purity" key={metal} defaultValue={ed.purity || (metal === 'gold' ? '22K' : '925')}>
                  {(metal === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).map(p => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="stg">Gross wt (g)</label>
                <input id="stg" name="gross" inputMode="decimal" required defaultValue={ed.gross_mg ? W(ed.gross_mg) : ''} />
              </div>
              <div>
                <label htmlFor="stl">Stone/less wt (g)</label>
                <input id="stl" name="less" inputMode="decimal" defaultValue={ed.less_mg ? W(ed.less_mg) : ''} />
              </div>
              <div>
                <label htmlFor="stc">Pcs</label>
                <input id="stc" name="pcs" inputMode="numeric" defaultValue={ed.pcs || 1} />
              </div>
              <div>
                <label htmlFor="stn">Note</label>
                <input id="stn" name="note" defaultValue={ed.note} />
              </div>
              {editing && (
                <div>
                  <label htmlFor="str">Badlav ka kaaran (zaroori)</label>
                  <input id="str" name="reason" required placeholder="Galat wajan likha tha…" />
                </div>
              )}
            </div>
            <p className={msg.includes('ho gaya') || msg.includes('jud gaya') ? 'msg-ok' : 'err'}>{msg}</p>
            <button className="btn primary">{editing ? 'Badlav save karo' : 'Stock mein jodo'}</button>{' '}
            {editing && (
              <button type="button" className="btn" onClick={() => setEditing(null)}>
                Rehne do
              </button>
            )}
            <p className="muted">Bill banate waqt HUID daalte hi gehne ki details apne aap bhar jayengi aur bill save hote hi ye "bik gaya" ho jayega.</p>
          </form>
        )}
      </div>
    </>
  );
}
