// Account: set up the authenticator (2FA), change password. Also shown on its own when the server
// says 2FA must be set up first (forced='mfa') or a new password is needed (forced='password').
import { useState } from 'react';
import { useDispatch } from 'react-redux';
import { api, http } from '../services/api.js';
import { needs, signedIn, signedOut } from '../features/auth/authSlice.js';
import { useMe } from '../hooks/useMe.js';
import { formData } from '../utils/format.js';
import { Top } from '../components/ui.jsx';

export default function Account({ forced }) {
  const { user } = useMe();
  const dispatch = useDispatch();
  const [qr, setQr] = useState(null);
  const [codes, setCodes] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  const run = fn => async e => {
    e?.preventDefault?.();
    setErr('');
    setMsg('');
    try {
      await fn(e?.currentTarget instanceof HTMLFormElement ? formData(e.currentTarget) : {});
    } catch (x) {
      setErr(x.message);
    }
  };
  const start2fa = run(async () => setQr(await api.post('/auth/2fa/setup')));
  const enable2fa = run(async f => {
    const d = await api.post('/auth/2fa/enable', { code: f.code });
    setCodes(d.backup_codes);
    setQr(null);
    // forced: signing in now would leave this screen before the backup codes are read; "Aage badho" does it.
    if (forced) setDone(d);
    else dispatch(signedIn(d));
  });
  const changePw = run(async f => {
    if (f.password !== f.password2) throw new Error('Dono naye password ek jaise nahi hain');
    await api.post('/auth/password', { current: f.current, password: f.password });
    alert('Password badal gaya. Naye password se login karo.');
    dispatch(signedOut());
  });
  const logout = async () => {
    await http.post('/auth/logout').catch(() => {});
    dispatch(signedOut());
  };

  const page = (
    <>
      <Top title={forced ? 'Pehle ye karo' : 'Account / 2FA'}>
        {forced && (
          <button className="btn small" onClick={logout}>
            Logout
          </button>
        )}
      </Top>
      <p className="muted">
        {user.name} · {user.email} · {user.role}
      </p>
      {err && <p className="err">{err}</p>}
      {msg && <p className="msg-ok">{msg}</p>}
      {codes && (
        <div className="card">
          <h2>Backup codes — abhi likh kar rakh lo</h2>
          <p className="muted">Phone kho jaye to inmein se ek code se login hoga. Har code ek hi baar chalega. Ye dobara nahi dikhenge.</p>
          <pre className="codes">{codes.join('\n')}</pre>
          {forced && (
            <button className="btn primary" onClick={() => (done ? dispatch(signedIn(done)) : dispatch(needs(null)))}>
              Aage badho
            </button>
          )}
        </div>
      )}
      {forced !== 'password' && !codes && (
        <div className="card">
          <h2>Authenticator app (2FA)</h2>
          {user.totp_enabled && user.mfa && !qr ? (
            <p className="msg-ok">Chalu hai. Har login par authenticator ka code lagega.</p>
          ) : !qr ? (
            <>
              <p>Google Authenticator / Microsoft Authenticator phone mein daalo, phir neeche button dabao.</p>
              <button className="btn primary" onClick={start2fa}>
                {user.totp_enabled ? 'Naya authenticator lagao' : '2FA chalu karo'}
              </button>
            </>
          ) : (
            <form className="stack-form" onSubmit={enable2fa}>
              <p>App mein QR scan karo (ya key type karo), phir app ka 6 ank ka code daalo.</p>
              <img src={qr.qr} alt="Authenticator QR" width={220} height={220} />
              <code className="secret">{qr.secret}</code>
              <label>
                Code
                <input name="code" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="one-time-code" />
              </label>
              <button className="btn primary">Pakka karo</button>
            </form>
          )}
        </div>
      )}
      {forced !== 'mfa' && (
        <div className="card">
          <h2>{forced === 'password' ? 'Apna naya password banao' : 'Password badlo'}</h2>
          <form className="stack-form" onSubmit={changePw}>
            <label>
              Abhi ka password
              <input name="current" type="password" required autoComplete="current-password" />
            </label>
            <label>
              Naya password (kam se kam 12 akshar)
              <input name="password" type="password" minLength={12} required autoComplete="new-password" />
            </label>
            <label>
              Naya password dobara
              <input name="password2" type="password" minLength={12} required autoComplete="new-password" />
            </label>
            <button className="btn primary">Password badlo</button>
          </form>
        </div>
      )}
    </>
  );
  return forced ? (
    <div className="content" style={{ maxWidth: 640, margin: '0 auto' }}>
      <main id="main">{page}</main>
    </div>
  ) : (
    page
  );
}
