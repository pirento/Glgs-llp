// The app after login: left menu + top search bar + the page.
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { api, http } from '../services/api.js';
import { signedOut } from '../features/auth/authSlice.js';
import { useMe } from '../hooks/useMe.js';
import { Icon } from '../components/ui.jsx';
import SearchResult from '../components/SearchResult.jsx';

// Menu: one box per kind of work. w = hidden for CA (read-only), o = owner only.
const MENU = [
  [
    'Naya banao',
    'w',
    [
      ['/new/invoice', 'bill', 'Naya bill', 'cta'],
      ['/new/quotation', 'quote', 'Quotation'],
      ['/new/purchase', 'oldgold', 'Purana gold kharid'],
    ],
  ],
  [
    'Aaj',
    '',
    [
      ['/', 'dash', 'Dashboard'],
      ['/rates', 'rate', 'Rate board'],
      ['/ai', 'ai', 'AI munim', '', 'w'],
    ],
  ],
  [
    'Paisa / khata',
    '',
    [
      ['/udhaar', 'udhaar', 'Udhaar'],
      ['/parties', 'party', 'Grahak / party'],
      ['/advances', 'advance', 'Advance / rate fix'],
      ['/girvi', 'girvi', 'Girvi'],
    ],
  ],
  [
    'Maal',
    '',
    [
      ['/stock', 'stock', 'Stock / approval'],
      ['/karigars', 'karigar', 'Karigar khata'],
    ],
  ],
  [
    'Record',
    '',
    [
      ['/bills', 'list', 'Bills'],
      ['/quotations', 'clip', 'Quotations'],
      ['/purchases', 'tag', 'Kharid vouchers'],
      ['/payments', 'rate', 'Payments'],
      ['/reports/daybook', 'clock', 'Day book'],
      ['/reports', 'report', 'Reports'],
    ],
  ],
  [
    'Owner',
    'o',
    [
      ['/backup', 'backup', 'Backup'],
      ['/import', 'import', 'Purana data import'],
      ['/settings', 'gear', 'Settings'],
      ['/users', 'users', 'Users'],
      ['/audit', 'clock', 'Audit log'],
    ],
  ],
];

export default function AppLayout() {
  const { user, isOwner, canWrite } = useMe();
  const dispatch = useDispatch();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [badge, setBadge] = useState(0);
  const mainRef = useRef(null);
  const allowed = f => (f === 'o' ? isOwner : f === 'w' ? canWrite : true);

  useEffect(() => {
    setOpen(false);
    mainRef.current?.focus({ preventScroll: true });
  }, [loc.pathname]);
  useEffect(() => {
    const load = () =>
      api
        .get('/udhaar/summary')
        .then(s => setBadge(s.todo || 0))
        .catch(() => {});
    load();
    window.addEventListener('udhaar-changed', load);
    return () => window.removeEventListener('udhaar-changed', load);
  }, [loc.pathname]);
  // Phone: tables turn into cards; each cell shows its column name from the header.
  useEffect(() => {
    const el = mainRef.current;
    const label = () =>
      el.querySelectorAll('table:not(.sumbox)').forEach(t => {
        if (t.closest('.inv, .doc')) return;
        if (!t.classList.contains('lines')) t.classList.add('stack');
        const h = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
        t.querySelectorAll('tbody tr').forEach(tr => [...tr.children].forEach((td, i) => h[i] && !td.dataset.label && (td.dataset.label = h[i])));
      });
    const mo = new MutationObserver(label);
    mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);

  // Internet gone: say so at once, so nobody types a bill that cannot be saved.
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true),
      off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  const logout = async () => {
    await http.post('/auth/logout').catch(() => {});
    dispatch(signedOut());
  };

  return (
    <div className="shell">
      <aside className={`side ${open ? 'open' : ''}`}>
        <NavLink className="brand" to="/">
          <span className="lockup">
            <img src="/logo.svg" alt="" />
            <span>
              <b>GLGS Jewellers</b>
              <small>Gold &amp; Silver · Billing</small>
            </span>
          </span>
        </NavLink>
        <button className="btn small side-btn menu-btn" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          ☰ Menu
        </button>
        {MENU.filter(([, f]) => allowed(f)).map(([grp, , items]) => (
          <nav className="navgrp" aria-label={grp} key={grp}>
            <div className="grp">{grp}</div>
            {items
              .filter(i => allowed(i[4]))
              .map(([to, ico, label, cls]) => (
                <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `nav ${cls || ''} ${isActive ? 'on' : ''}`}>
                  <Icon name={ico} />
                  <span>
                    {label}
                    {to === '/udhaar' && badge > 0 && <b className="badge"> {badge}</b>}
                  </span>
                </NavLink>
              ))}
          </nav>
        ))}
        <div className="who">
          <span>
            {user.name} · {user.role}
          </span>
          <div className="toolbar" style={{ marginTop: 8 }}>
            <NavLink className="btn small side-btn" to="/account">
              Account / 2FA
            </NavLink>
            <button className="btn small side-btn" onClick={logout}>
              Logout
            </button>
          </div>
        </div>
      </aside>
      <div className="content">
        <TopSearch />
        <main id="main" tabIndex={-1} ref={mainRef}>
          {!online && (
            <div className="banner noprint" role="alert">
              Internet band hai. Jo bhi save karoge wo abhi nahi jayega: net aane ka intezaar karo.
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}

// Search on every page. 2+ letters: a drop-down with matches; Enter opens the full results page.
// "/" anywhere jumps to the box, Esc closes, arrow keys move through results.
function TopSearch() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const box = useRef(null);
  const input = useRef(null);
  const seq = useRef(0);

  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) return setRes(null);
    const n = ++seq.current;
    const timer = setTimeout(async () => {
      const d = await api.get('/search', { q: t }).catch(e => ({ groups: [], error: e.message }));
      if (n === seq.current) setRes({ ...d, q: t });
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    const key = e => {
      if (e.key === '/' && !e.target.closest('input, textarea, select, [contenteditable]')) {
        e.preventDefault();
        input.current.focus();
        input.current.select();
      }
    };
    const click = e => !box.current?.contains(e.target) && setRes(null);
    document.addEventListener('keydown', key);
    document.addEventListener('click', click);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('click', click);
    };
  }, []);
  const pick = () => {
    setQ('');
    setRes(null);
  };
  const onKey = e => {
    if (e.key === 'Escape') return (setRes(null), input.current.focus());
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !res) return;
    const items = [...box.current.querySelectorAll('.gs-pop a')];
    const i = items.indexOf(document.activeElement);
    e.preventDefault();
    (items[e.key === 'ArrowDown' ? Math.min(i + 1, items.length - 1) : i - 1] || input.current).focus();
  };
  return (
    <header className="topbar noprint" ref={box} onKeyDown={onKey}>
      <form
        className="gsearch"
        role="search"
        autoComplete="off"
        onSubmit={e => {
          e.preventDefault();
          if (q.trim().length >= 2) {
            nav('/search?q=' + encodeURIComponent(q.trim()));
            pick();
          }
        }}
      >
        <Icon name="search" />
        <input
          ref={input}
          type="search"
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Dhoondo: bill no., naam, mobile, HUID, girvi no., ₹ amount"
          aria-label="Sab jagah dhoondo"
          aria-expanded={!!res}
        />
        <kbd title="Kahin bhi / dabao">/</kbd>
      </form>
      {res && (
        <div className="gs-pop">
          {res.groups.length ? (
            <>
              {res.groups.map(g => (
                <div key={g.kind}>
                  <div className="gs-grp">{g.title}</div>
                  {g.rows.map(r => (
                    <SearchResult key={r.id} kind={g.kind} row={r} q={res.q} onPick={pick} />
                  ))}
                </div>
              ))}
              <a
                className="gs-all"
                href={'/search?q=' + encodeURIComponent(res.q)}
                onClick={e => {
                  e.preventDefault();
                  nav('/search?q=' + encodeURIComponent(res.q));
                  pick();
                }}
              >
                Sab results dekho (Enter) →
              </a>
            </>
          ) : (
            <p className="gs-none">{res.error || `"${res.q}" se kuch nahi mila`}</p>
          )}
        </div>
      )}
    </header>
  );
}
