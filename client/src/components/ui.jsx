// Building blocks used by every page. Class names come from styles/style.css (same design as the old app).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { waLink } from '../utils/format.js';

export const Icon = ({ name, className = 'ico' }) => (
  <svg className={className} aria-hidden="true">
    <use href={`/icons.svg#i-${name}`} />
  </svg>
);

// Page title row with buttons on the right.
export const Top = ({ title, children }) => (
  <div className="top">
    <h1>{title}</h1>
    <div className="toolbar">{children}</div>
  </div>
);

export const Loader = () => (
  <div className="loading" role="status">
    <div className="lrow">
      <span className="spin" aria-hidden="true" />
      Load ho raha hai…
    </div>
    <div className="sk" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </div>
  </div>
);

export const Err = ({ error }) => (error ? <p className="err">{error.message || String(error)}</p> : null);
export const Ok = ({ msg }) => (msg ? <p className="msg-ok">{msg}</p> : null);

// Table: cols = header names, num = indexes of number columns (right aligned), children = <tr> rows.
export function Table({ cols, num = [], empty = 'Abhi kuch nahi hai', children, foot, cls, nm }) {
  const rows = [].concat(children || []).filter(Boolean);
  return (
    <div className="scroll">
      <table className={cls}>
        <thead>
          <tr>
            {cols.map((c, i) => (
              <th key={i} className={[num.includes(i) && 'n', c === '#' && 'sn', i === nm && 'nm'].filter(Boolean).join(' ')}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows
          ) : (
            <tr>
              <td colSpan={cols.length} style={{ color: 'var(--muted)' }}>
                {empty}
              </td>
            </tr>
          )}
        </tbody>
        {foot && <tfoot>{foot}</tfoot>}
      </table>
    </div>
  );
}

export const Tag = ({ kind = '', children }) => <span className={`tag ${kind}`}>{children}</span>;

export const WaButton = ({ mobile, text, label = 'WhatsApp' }) =>
  mobile ? (
    <a className="btn wa small" target="_blank" rel="noopener noreferrer" href={waLink(mobile, text)}>
      {label}
    </a>
  ) : null;

export const BtnLink = ({ to, children, kind = '', small }) => (
  <Link className={`btn ${kind} ${small ? 'small' : ''}`} to={to}>
    {children}
  </Link>
);

// Delete = two steps: a Yes/No box, then typing DELETE (the server checks the word again). Returns 'DELETE' or null.
export function sureDelete(what) {
  if (!confirm(`${what} delete karna hai?\n\nIske saath iska paisa, khata aur stock ki entry bhi hat jayegi. Ye wapas nahi aata (audit log mein copy rahegi).`))
    return null;
  const t = prompt('Dobara pakka karo: neeche DELETE likho (bade aksharon mein).');
  if (t === null) return null;
  if (t.trim() !== 'DELETE') {
    alert('DELETE nahi likha, isliye kuch delete nahi hua.');
    return null;
  }
  return 'DELETE';
}

// A button that runs an async action, shows "…" while busy and the error under it.
export function ActionButton({ onClick, children, kind = '', small, confirmText, ...rest }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`btn ${kind} ${small ? 'small' : ''}`}
      disabled={busy}
      onClick={async () => {
        if (confirmText && !confirm(confirmText)) return;
        setBusy(true);
        try {
          await onClick();
        } catch (e) {
          alert(e.message);
        } finally {
          setBusy(false);
        }
      }}
      {...rest}
    >
      {busy ? '…' : children}
    </button>
  );
}

export const Field = ({ label, children, hint, wide }) => (
  <label className={wide ? 'wide' : ''}>
    {label}
    {children}
    {hint && <small className="muted">{hint}</small>}
  </label>
);
