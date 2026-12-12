// Owner: add staff / CA / owner with a temporary password, change role, switch off, reset password / 2FA / unlock.
import { useState } from 'react';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { useMe } from '../hooks/useMe.js';
import { Err, Loader, Table, Top, Tag, ActionButton } from '../components/ui.jsx';
import { formData, dt } from '../utils/format.js';

const ROLES = [
  ['staff', 'Staff (bill, payment)'],
  ['ca', 'CA (sirf dekhna)'],
  ['owner', 'Owner (sab kuch)'],
];

export default function Users() {
  const { user: me } = useMe();
  const { data: rows, error, reload } = useLoad(() => api.get('/users'), []);
  const [msg, setMsg] = useState(null);
  if (error) return <Err error={error} />;
  if (!rows) return <Loader />;
  const patch = async (id, body) => {
    try {
      await api.patch('/users/' + id, body);
    } catch (x) {
      alert(x.message);
    }
    reload();
  };
  const reset = async (u, what) => {
    let body;
    if (what === 'password') {
      const password = prompt(`${u.name || u.email} ka naya temporary password (kam se kam 10 akshar). Pehli login par wo ise badlega.`);
      if (!password) return;
      body = { password };
    } else if (what === '2fa') {
      if (!confirm('Inka authenticator (2FA) hata dein? Agli login par naya lagana padega.')) return;
      body = { reset_2fa: true };
    } else body = { unlock: true };
    await api.post(`/users/${u.id}/reset`, body);
    alert('Ho gaya. Unka purana login band ho gaya.');
    reload();
  };
  const add = async e => {
    e.preventDefault();
    const f = e.currentTarget;
    try {
      await api.post('/users', formData(f));
      f.reset();
      setMsg({ ok: 'Jod diya. Unhe email/username aur temporary password batao: pehli login par password badalna aur 2-step code lagana hoga.' });
      reload();
    } catch (x) {
      setMsg({ err: x.message });
    }
  };
  return (
    <>
      <Top title="Users" />
      <div className="grid g2 split" style={{ alignItems: 'start' }}>
        <div className="card">
          <Table cols={['Naam / email', 'Role', 'Login', 'Haalat', '']}>
            {rows.map(u => {
              const self = u.id === me?.id,
                locked = u.locked_until && new Date(u.locked_until) > new Date();
              return (
                <tr key={u.id}>
                  <td>
                    {u.name || '—'}
                    <div className="sub">
                      {u.email}
                      {u.username ? ' · ' + u.username : ''}
                    </div>
                  </td>
                  <td>
                    {self ? (
                      u.role
                    ) : (
                      <select aria-label="Role" style={{ minWidth: 96 }} value={u.role} onChange={e => patch(u.id, { role: e.target.value })}>
                        {ROLES.map(([v]) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td>
                    {u.last_login_at ? <span className="sub">{dt(u.last_login_at)}</span> : <Tag>Abhi nahi</Tag>}
                    {u.totp_enabled ? <Tag kind="ok">2FA</Tag> : <Tag kind="bad">2FA nahi</Tag>}
                    {u.must_change_password && <Tag>temp password</Tag>}
                  </td>
                  <td>
                    {u.active ? <Tag kind="ok">Chalu</Tag> : <Tag kind="bad">Band</Tag>}
                    {locked && <Tag kind="bad">Lock</Tag>}
                  </td>
                  <td>
                    {!self && (
                      <div className="toolbar">
                        <ActionButton small onClick={() => patch(u.id, { active: !u.active })}>
                          {u.active ? 'Band karo' : 'Chalu karo'}
                        </ActionButton>
                        <ActionButton small onClick={() => reset(u, 'password')}>
                          Password
                        </ActionButton>
                        {u.totp_enabled && (
                          <ActionButton small onClick={() => reset(u, '2fa')}>
                            2FA hatao
                          </ActionButton>
                        )}
                        {locked && (
                          <ActionButton small onClick={() => reset(u, 'unlock')}>
                            Unlock
                          </ActionButton>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        </div>
        <form className="card" onSubmit={add}>
          <h2>Naya user jodo</h2>
          <div className="grid g2">
            <div>
              <label htmlFor="ue">Email</label>
              <input id="ue" name="email" type="email" required autoComplete="off" />
            </div>
            <div>
              <label htmlFor="un">Naam</label>
              <input id="un" name="name" />
            </div>
            <div>
              <label htmlFor="uu">Username (optional)</label>
              <input id="uu" name="username" autoComplete="off" />
            </div>
            <div>
              <label htmlFor="ur">Role</label>
              <select id="ur" name="role">
                {ROLES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div className="span-all">
              <label htmlFor="up">Temporary password (kam se kam 10 akshar)</label>
              <input id="up" name="password" type="text" required minLength={10} autoComplete="new-password" />
            </div>
          </div>
          {msg?.ok && <p className="msg-ok">{msg.ok}</p>}
          {msg?.err && <p className="err">{msg.err}</p>}
          <button className="btn primary">User jodo</button>
        </form>
      </div>
    </>
  );
}
