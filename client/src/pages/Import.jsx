// Old register import (udhaar / girvi) from CSV: check first, save only when every line is right; today's batch can be undone.
import { useState } from 'react';
import { api, download } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { Err, Ok, Table, Top, ActionButton } from '../components/ui.jsx';
import { today, dt } from '../utils/format.js';

const istDay = d => new Date(new Date(d).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

export default function Import() {
  const { data: batches, error, reload } = useLoad(() => api.get('/imports/batches'), []);
  const [kind, setKind] = useState('udhaar');
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [res, setRes] = useState(null);
  const [msg, setMsg] = useState({});
  const check = async e => {
    e.preventDefault();
    setMsg({});
    setRes(null);
    try {
      const f = e.currentTarget.file.files[0];
      const text = await f.text();
      setCsv(text);
      setFileName(f.name);
      setRes(await api.post('/imports/' + kind, { csv: text }));
    } catch (x) {
      setMsg({ err: x.message });
    }
  };
  const commit = async () => {
    const r = await api.post('/imports/' + kind, { csv, commit: true, file_name: fileName });
    setMsg({ ok: `Batch save ho gaya (${r.ok} line). Ab party-wise total purane register se milao.` });
    setRes(null);
    reload();
  };
  const errUrl = res?.errorCsv ? URL.createObjectURL(new Blob(['﻿' + res.errorCsv], { type: 'text/csv' })) : '';
  return (
    <>
      <Top title="Purana data import (udhaar / girvi)" />
      <div className="card">
        <ol style={{ margin: 0, paddingLeft: 20 }}>
          <li>
            Template download karo:{' '}
            <a href="#" onClick={e => (e.preventDefault(), download('/imports/template/udhaar').catch(x => alert(x.message)))}>
              Udhaar template
            </a>{' '}
            ·{' '}
            <a href="#" onClick={e => (e.preventDefault(), download('/imports/template/girvi').catch(x => alert(x.message)))}>
              Girvi template
            </a>
          </li>
          <li>
            Excel mein bharo aur <b>CSV</b> (Save as → CSV UTF-8) mein save karo. Tareekh DD-MM-YYYY. Ek baar mein 2,000 line tak.
          </li>
          <li>Upload karke "Jaancho" dabao. Sab line sahi ho tabhi "Save" chalega. Aaj ka batch wapas bhi liya ja sakta hai.</li>
        </ol>
      </div>
      <form className="card row" onSubmit={check}>
        <div>
          <label htmlFor="ik">Kya import karna hai</label>
          <select id="ik" value={kind} onChange={e => (setKind(e.target.value), setRes(null))}>
            <option value="udhaar">Purana udhaar</option>
            <option value="girvi">Purani girvi</option>
          </select>
        </div>
        <div>
          <label htmlFor="ifile">CSV file</label>
          <input id="ifile" name="file" type="file" accept=".csv,text/csv" required />
        </div>
        <button className="btn" style={{ flex: '0 0 auto' }}>
          Jaancho
        </button>
      </form>
      <Err error={msg.err && { message: msg.err }} />
      <Ok msg={msg.ok} />
      {res && (
        <div className="card">
          <h2>
            Jaanch: {res.total} line · <span className="msg-ok">{res.ok} sahi</span> · <span className="err">{res.bad} galat</span>
          </h2>
          {res.bad ? (
            <>
              <Table cols={['Line', 'Galti']}>
                {res.errors.map(x => (
                  <tr key={x.line}>
                    <td>{x.line}</td>
                    <td>{x.reason}</td>
                  </tr>
                ))}
              </Table>
              <p>
                <a className="btn" href={errUrl} download="galat-lines.csv">
                  Galat lines Excel mein lo
                </a>
              </p>
            </>
          ) : (
            <ActionButton kind="primary" onClick={commit}>
              Haan, {res.ok} line save karo
            </ActionButton>
          )}
        </div>
      )}
      <div className="card">
        <h2>Pichhle import</h2>
        <Err error={error} />
        <Table cols={['Type', 'File', 'Lines', 'Kisne', 'Kab', '']}>
          {(batches || []).map(b => (
            <tr key={b.id}>
              <td>{b.kind}</td>
              <td>{b.file_name || '—'}</td>
              <td>{b.rows_count}</td>
              <td>{b.user}</td>
              <td>{dt(b.created_at)}</td>
              <td>
                {b.undone ? (
                  <span className="tag">wapas liya</span>
                ) : (
                  istDay(b.created_at) === today() && (
                    <ActionButton
                      small
                      kind="danger"
                      confirmText="Poora batch wapas lena hai?"
                      onClick={async () => {
                        await api.post(`/imports/batches/${b.id}/undo`, {});
                        reload();
                      }}
                    >
                      Wapas lo
                    </ActionButton>
                  )
                )}
              </td>
            </tr>
          ))}
        </Table>
      </div>
    </>
  );
}
