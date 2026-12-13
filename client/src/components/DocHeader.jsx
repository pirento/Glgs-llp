// Letterhead for every printed document: title line, then one boxed frame (like the shop's old bills).
// pairs: [label, value] cells on the right (invoice no, date, ...).
export default function DocHeader({ s, title, copy = '', pairs = [] }) {
  const sh = s.shop,
    cells = pairs.filter(([k]) => k);
  return (
    <>
      <div className="tx-title">
        <span />
        <h2>{title}</h2>
        <span className="copy">{copy}</span>
      </div>
      <div className="box cols head">
        <div className="shop">
          <img src={sh.logo || '/logo.svg'} alt="" />
          <div>
            <h1>{sh.name}</h1>
            <div>{sh.address}</div>
            {(sh.phone || sh.email) && <div>{[sh.phone && 'Phone: ' + sh.phone, sh.email].filter(Boolean).join(' · ')}</div>}
            {sh.gstin && (
              <div>
                GSTIN: <b>{sh.gstin}</b>
                {sh.pan && ' · PAN: ' + sh.pan}
                {sh.llpin && ' · LLPIN: ' + sh.llpin}
              </div>
            )}
            <div>
              State: {sh.state_code}-{sh.state_name}
            </div>
          </div>
        </div>
        <div className={`meta ${cells.length % 2 ? 'odd' : ''}`}>
          {cells.map(([k, v], i) => (
            <div key={k} className={cells.length % 2 && i === cells.length - 1 ? 'wide' : ''}>
              <span>{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

export const lines2list = t =>
  String(t || '')
    .split('\n')
    .map(x => x.trim())
    .filter(Boolean);
// Sign box: the owner's signature (Settings → Dukaan) over the round shop seal (Settings → Bill).
export const SignBox = ({ s }) => (
  <div className="signbox">
    For: {s.shop.name}
    <div className="signspace">
      {s.bill?.stamp !== false && <Stamp s={s} />}
      {s.shop.signature && <img className="sign" src={s.shop.signature} alt="Signature" />}
    </div>
    <b>Authorized Signatory</b>
  </div>
);

// Round rubber-stamp seal drawn from the settings: shop name round the top, town (last part of the address) round
// the bottom, a star in the middle.
export function Stamp({ s }) {
  const name = String(s.shop.name || '').toUpperCase(),
    town = (
      String(s.shop.address || '')
        .split(',')
        .pop()
        .trim() ||
      s.shop.state_name ||
      ''
    ).toUpperCase();
  return (
    <svg className="seal" viewBox="0 0 120 120" role="img" aria-label={`Mohar: ${name}`}>
      <defs>
        <path id="seal-top" d="M 17 60 A 43 43 0 0 1 103 60" />
        <path id="seal-bottom" d="M 12 60 A 48 48 0 0 0 108 60" />
      </defs>
      <circle cx="60" cy="60" r="57" fill="none" stroke="currentColor" strokeWidth="3" />
      <circle cx="60" cy="60" r="37" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <text fontSize={Math.min(10, 165 / Math.max(name.length, 1))} fontWeight="700" letterSpacing="0.5" fill="currentColor">
        <textPath href="#seal-top" startOffset="50%" textAnchor="middle">
          {name}
        </textPath>
      </text>
      <text fontSize={Math.min(8, 120 / Math.max(town.length, 1))} fontWeight="600" fill="currentColor">
        <textPath href="#seal-bottom" startOffset="50%" textAnchor="middle">
          {town}
        </textPath>
      </text>
      <text x="60" y="68" textAnchor="middle" fontSize="22" fill="currentColor">
        ★
      </text>
    </svg>
  );
}
