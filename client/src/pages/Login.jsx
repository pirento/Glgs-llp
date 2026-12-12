// Home + login. First run: create the owner. Then: email/username + password, and the 6-digit code if 2FA is on.
// Forgot password: email link -> /reset-password?token=… opens the new-password form here.
import { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { api } from '../services/api.js';
import { signedIn } from '../features/auth/authSlice.js';
import { formData } from '../utils/format.js';

export default function Login() {
  const dispatch = useDispatch();
  const [st, setSt] = useState(null);
  const [mfa, setMfa] = useState(null); // mfa_token after the password step
  const [useBackup, setUseBackup] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetToken] = useState(() => (location.pathname === '/reset-password' ? new URLSearchParams(location.search).get('token') : null));
  const [mode, setMode] = useState(resetToken ? 'reset' : 'login'); // login | forgot | reset
  const [note, setNote] = useState('');
  useEffect(() => {
    api
      .get('/auth/status')
      .then(setSt)
      .catch(e => setErr(e.message));
  }, []);

  const submit = fn => async e => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await fn(formData(e.currentTarget));
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  };
  const login = submit(async f => {
    const d = await api.post('/auth/login', f);
    if (d.mfa_token) setMfa(d.mfa_token);
    else dispatch(signedIn(d));
  });
  const twofa = submit(async f => dispatch(signedIn(await api.post('/auth/login/2fa', { mfa_token: mfa, ...f }))));
  const forgot = submit(async f => setNote((await api.post('/auth/password/forgot', f)).message));
  const reset = submit(async f => {
    if (f.password !== f.password2) throw new Error('Dono password ek jaise nahi hain');
    await api.post('/auth/password/reset', { token: resetToken, password: f.password });
    history.replaceState(null, '', '/');
    setMode('login');
    setNote('Naya password ban gaya. Ab login karo.');
  });
  const setup = submit(async f => {
    if (f.password !== f.password2) throw new Error('Dono password ek jaise nahi hain');
    dispatch(signedIn(await api.post('/auth/setup', f)));
  });

  return (
    <div className="home">
      <div className="orb a" aria-hidden="true" />
      <div className="orb b" aria-hidden="true" />
      <div className="orb c" aria-hidden="true" />
      <nav>
        <a className="brand" href="/">
          <span className="lockup">
            <img src="/logo.svg" alt="" />
            <span>
              <b>GLGS Jewellers</b>
              <small>Gold &amp; Silver · Billing</small>
            </span>
          </span>
        </a>
        <a className="btn small" href="#login">
          Login
        </a>
      </nav>
      <section className="hero">
        <div className="rise">
          <span className="eyebrow">Gold · Chandi · Hisaab</span>
          <h1 className="hero-title">
            Dukaan ka poora hisaab, <mark>ek jagah.</mark>
          </h1>
          <p className="lead">
            Gold aur chandi ka GST bill, purana gold weight aur wastage/cut ke saath, ek bill mein cash + UPI + udhaar, girvi ka byaaj aur har party ka khata.
            Saari calculation paise tak pakki.
          </p>
          <ul className="points">
            {[
              'Rate board 24K–14K + chandi',
              'GST invoice + quotation',
              'Purana gold exchange',
              'UPI QR bill par',
              'Udhaar khata',
              'Girvi byaaj',
              'Reports PDF / Excel',
            ].map(x => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <div className="hero-stats">
            <div>
              <b>3%</b>
              <span>GST apne aap, CGST/SGST ya IGST</span>
            </div>
            <div>
              <b>0.001 g</b>
              <span>Weight milligram tak</span>
            </div>
            <div>
              <b>2FA</b>
              <span>Har login par authenticator code</span>
            </div>
          </div>
        </div>
        <div className="login-card rise" id="login">
          {!st && !err && <p className="muted">Login load ho raha hai…</p>}
          {st?.setup_needed ? (
            <form className="stack-form" onSubmit={setup}>
              <h2>Pehli baar: owner account banao</h2>
              <label>
                Naam
                <input name="name" required autoComplete="name" />
              </label>
              <label>
                Email
                <input name="email" type="email" required autoComplete="email" />
              </label>
              <label>
                Password (kam se kam 12 akshar)
                <input name="password" type="password" minLength={12} required autoComplete="new-password" />
              </label>
              <label>
                Password dobara
                <input name="password2" type="password" minLength={12} required autoComplete="new-password" />
              </label>
              {st.setup_key_needed && (
                <label>
                  Setup key (server ki .env mein SETUP_KEY)
                  <input name="setup_key" type="password" required />
                </label>
              )}
              <button className="btn primary" disabled={busy}>
                {busy ? '…' : 'Owner account banao'}
              </button>
            </form>
          ) : mfa ? (
            <form className="stack-form" onSubmit={twofa}>
              <h2>Authenticator code</h2>
              {useBackup ? (
                <label>
                  Backup code
                  <input name="backup_code" required autoComplete="one-time-code" autoFocus />
                </label>
              ) : (
                <label>
                  Authenticator app ka 6 ank ka code
                  <input name="code" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="one-time-code" autoFocus />
                </label>
              )}
              <button className="btn primary" disabled={busy}>
                {busy ? '…' : 'Login'}
              </button>
              <button type="button" className="btn small" onClick={() => setUseBackup(b => !b)}>
                {useBackup ? 'Authenticator code daalo' : 'Phone nahi hai? Backup code daalo'}
              </button>
            </form>
          ) : mode === 'reset' ? (
            <form className="stack-form" onSubmit={reset}>
              <h2>Naya password rakho</h2>
              <label>
                Naya password (kam se kam 12 akshar)
                <input name="password" type="password" minLength={12} required autoComplete="new-password" autoFocus />
              </label>
              <label>
                Password dobara
                <input name="password2" type="password" minLength={12} required autoComplete="new-password" />
              </label>
              <button className="btn primary" disabled={busy}>
                {busy ? '…' : 'Password badlo'}
              </button>
            </form>
          ) : mode === 'forgot' ? (
            <form className="stack-form" onSubmit={forgot}>
              <h2>Password bhool gaye</h2>
              <label>
                Account ka email
                <input name="email" type="email" required autoComplete="email" autoFocus />
              </label>
              <button className="btn primary" disabled={busy}>
                {busy ? '…' : 'Reset link bhejo'}
              </button>
              <button type="button" className="btn small" onClick={() => (setMode('login'), setNote(''))}>
                Wapas login
              </button>
            </form>
          ) : (
            st && (
              <form className="stack-form" onSubmit={login}>
                <h2>Login</h2>
                <label>
                  Email ya username
                  <input name="login" required autoComplete="username" autoFocus />
                </label>
                <label>
                  Password
                  <input name="password" type="password" required autoComplete="current-password" />
                </label>
                <button className="btn primary" disabled={busy}>
                  {busy ? '…' : 'Login'}
                </button>
                {st.email_reset && (
                  <button type="button" className="btn small" onClick={() => (setMode('forgot'), setErr(''), setNote(''))}>
                    Password bhool gaye?
                  </button>
                )}
              </form>
            )
          )}
          {note && (
            <p className="msg-ok" role="status">
              {note}
            </p>
          )}
          {err && (
            <p className="err" role="alert">
              {err}
            </p>
          )}
          <small>
            Owner, staff aur CA — sabka login yahin se. {st?.email_reset ? 'Email ka link kaam na kare to' : 'Password bhool gaye?'} Owner se reset karwao
            (Users page).
          </small>
        </div>
      </section>
      <footer>© GLGS JEWELLERS LLP · glgs.jewellers.llp@gmail.com</footer>
    </div>
  );
}
