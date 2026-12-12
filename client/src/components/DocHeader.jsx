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
export const SignBox = ({ s }) => (
  <div className="signbox">
    For: {s.shop.name}
    <div className="signspace" />
    <b>Authorized Signatory</b>
  </div>
);
