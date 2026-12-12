// Owner: backup files on the server, make one now, download to keep a copy elsewhere.
import { useState } from 'react';
import { api, download } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { Err, Loader, Table, Top, Tag, ActionButton } from '../components/ui.jsx';
import { dt } from '../utils/format.js';

export default function Backup() {
  const { data: d, error, reload } = useLoad(() => api.get('/backups'), []);
  const [msg, setMsg] = useState(null);
  if (error) return <Err error={error} />;
  if (!d) return <Loader />;
  const now = async () => {
    try {
      const b = await api.post('/backups');
      setMsg({
        ok: b.offsite === null || b.offsite === 'ok',
        text: `Backup ban gaya: ${b.name} (${b.rows} entries)${b.offsite === 'ok' ? ' · cloud par bhi chala gaya' : b.offsite ? ' · cloud par NAHI gaya: ' + b.offsite : ''}`,
      });
      reload();
    } catch (x) {
      setMsg({ ok: false, text: x.message });
    }
  };
  return (
    <>
      <Top title="Backup">
        <ActionButton kind="primary" onClick={now}>
          Abhi backup banao
        </ActionButton>
      </Top>
      {d.alert && (
        <div className="banner" role="alert">
          <div>{d.alert}</div>
        </div>
      )}
      {msg && <p className={msg.ok ? 'msg-ok' : 'err'}>{msg.text}</p>}
      <div className="card">
        <h2>Backup kaise kaam karta hai</h2>
        <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7 }}>
          <li>
            {d.auto ? (
              'Har din apne aap ek backup file server par banti hai (saara data: bill, udhaar, girvi, stock, karigar, settings). Aakhri 30 din ki rakhi jaati hain.'
            ) : (
              <>
                <b>Roz ka apne aap backup band hai</b> (BACKUP_DIR=off). Hosting ka backup chalu rakho, ya yahan se khud banao.
              </>
            )}
          </li>
          <li>
            {d.offsite ? (
              <>
                Har backup apne aap <b>cloud bucket</b> (Cloudflare R2 / Backblaze) par bhi jaata hai.
              </>
            ) : (
              <>
                <b>Cloud backup set nahi hai</b>: .env mein BACKUP_S3_* bharo to har backup apne aap Cloudflare R2 / Backblaze par bhi jayega.
              </>
            )}
          </li>
          <li>
            <b>Hafte mein ek baar "Download" dabao</b> aur file Google Drive / pen drive mein rakho. Server ya hosting kharab ho jaye to yahi file kaam aayegi.
          </li>
          <li>
            Data wapas laana (restore) server par hota hai: <code>npm run backup -- restore backups/FILE_KA_NAAM</code>. Ye abhi ka saara data badal deta hai,
            aur "RESTORE" likhne par hi chalta hai. Pehle "Abhi backup banao" daba lo.
          </li>
        </ol>
      </div>
      <div className="card">
        <h2>Server par backup files</h2>
        <Table cols={['File', 'Kab bani', 'Size', '']} num={[2]} empty="Abhi koi backup nahi bana">
          {d.files.map((f, i) => (
            <tr key={f.name}>
              <td>
                {f.name} {i === 0 && <Tag kind="ok">Sabse naya</Tag>}
              </td>
              <td>{dt(f.at)}</td>
              <td className="n">{(f.size / 1024).toFixed(1)} KB</td>
              <td>
                <ActionButton small onClick={() => download('/backups/' + encodeURIComponent(f.name))}>
                  Download
                </ActionButton>
              </td>
            </tr>
          ))}
        </Table>
      </div>
    </>
  );
}
