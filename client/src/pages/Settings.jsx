// Owner: all shop settings in one form, built from FIELDS. Saved values are typed like the current ones (number / yes-no / text).
import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useLoad } from '../hooks/useLoad.js';
import { refreshSettings } from '../hooks/useSettings.js';
import { Err, Loader, Top } from '../components/ui.jsx';

const YN = [
  [true, 'Haan'],
  [false, 'Nahi'],
];
// [label, type]: 'text' (default), 'area' (multi-line), 'money' (₹ → paise), 'pct' (% → basis points), 'img' (signature
// photo), or a list of [value, label].
const FIELDS = {
  shop: [
    'Dukaan (bill ke upar)',
    {
      name: 'Naam',
      tagline: 'Tagline',
      address: ['Pata', 'area'],
      phone: 'Phone',
      email: 'Email',
      gstin: 'GSTIN',
      pan: 'PAN',
      llpin: 'LLPIN',
      state_name: 'State',
      state_code: 'State code (jaise 09 UP)',
      logo: 'Logo (/logo.svg ya URL)',
      signature: ['Signature (safed kagaz par sign ki photo)', 'img'],
    },
  ],
  bank: ['Bank (bill ke neeche)', { account_name: 'Account ka naam', bank: 'Bank', account_no: 'Account number', ifsc: 'IFSC', branch: 'Branch' }],
  upi: ['UPI (bill par QR)', { id: 'UPI ID', payee: 'Payee naam', qr: ['Bill par QR', YN] }],
  gst: ['GST', { rate_bp: ['GST rate %', 'pct'], hsn_gold: 'HSN gold gehna', hsn_silver: 'HSN chandi' }],
  oldgold: [
    'Purana gold',
    {
      default_cut_type: [
        'Default wastage/cut',
        [
          ['pct', '% mein'],
          ['g', 'gram mein'],
        ],
      ],
      default_cut: 'Default wastage/cut',
      default_test: 'Default test',
    },
  ],
  newbill: [
    'Naya bill (har line mein apne aap)',
    { gold_making: ['Gold making ₹/g', 'money'], silver_making: ['Chandi making ₹/g', 'money'], hallmark: ['Hallmark ₹ (har gold line)', 'money'] },
  ],
  bill: [
    'Bill format',
    {
      number_style: [
        'Bill number ka tareeka',
        [
          ['year', '2026/061 (saal / number)'],
          ['prefix', 'SS/26-27/0001'],
        ],
      ],
      invoice_start: 'Agla bill number kam se kam (purane bill ke aage chalane ke liye, jaise 62)',
      invoice_prefix: 'Invoice series (dusre tareeke mein)',
      credit_prefix: 'Credit note (wapsi) series',
      quotation_prefix: 'Quotation series',
      purchase_prefix: 'Voucher series',
      advance_prefix: 'Advance receipt series',
      receipt_prefix: 'Jama receipt series',
      quotation_valid_days: 'Quotation kitne din valid',
      edit_days: 'Bill kitne din tak badal sakte ho (0 = kabhi bhi)',
      stamp: ['Sign ke saath gol mohar (stamp)', YN],
      declaration: ['Declaration (bill par)', 'area'],
      terms: ['Terms and conditions (har line ek point)', 'area'],
      assurance: ['Hamara bharosa / assurance (bill ke neeche ek line; khaali chhodo to nahi chhapega)', 'area'],
      whatsapp: [
        'Bill ka WhatsApp message ({name} {number} {date} {total} {paid} {balance} {upi_due} {status} {shop} {address}; jo khaali ho wo line nahi jaati)',
        'area',
      ],
    },
  ],
  udhaar: [
    'Udhaar',
    {
      due_days: 'Udhaar kitne din mein wapas (default)',
      remind_every_days: 'Overdue party ko kitne din par dobara yaad dilayein',
      reminder: ['WhatsApp yaad dilana ({name} {amount} {days} {upi} {shop})', 'area'],
      promise_reminder: ['Vaada toota / aaj vaada ho to ye message ({name} {promise_date} {promise_amount} {amount} {upi} {shop})', 'area'],
    },
  ],
  girvi: [
    'Girvi byaaj',
    {
      allow_new: ['Nayi girvi rakh sakte hain (license ho tabhi)', YN],
      default_rate: ['Byaaj % mahina (nayi girvi ke form mein pehle se; 0 = har baar likho)', 'pct'],
      method: [
        'Byaaj ka tareeka',
        [
          ['month', 'Har shuru hua mahina'],
          ['day', 'Din ke hisaab se'],
          ['compound', 'Saal baad byaaj mool mein judta hai'],
        ],
      ],
      min_months: 'Kam se kam mahine ka byaaj',
      overdue_months: 'Itne mahine baad "purani"',
      reminder: ['WhatsApp message ({name} {no} {item} {due} {interest} {shop})', 'area'],
    },
  ],
  rules: [
    'Niyam (CA se confirm karke)',
    {
      cash_limit: ['Cash limit ₹ (ek aadmi, ek din; is se kam lena)', 'money'],
      pan_limit: ['PAN limit ₹ (is se zyada par PAN zaroori)', 'money'],
      pan_basis: [
        'PAN kab maange',
        [
          ['cash', 'Jab bill mein cash is limit se zyada ho'],
          ['bill', 'Jab bill ka total is limit se zyada ho'],
        ],
      ],
      staff_discount_limit: ['Staff ka max discount ₹ per bill', 'money'],
    },
  ],
  rate_auto: ['Rate board: 24K se baaki karat (24K rate ka %)', { '22K': ['22K %', 'pct'], '18K': ['18K %', 'pct'], '14K': ['14K %', 'pct'] }],
  security: [
    'Login suraksha',
    {
      require_2fa: ['Har login par 2-step code zaroori', YN],
      lock_attempts: 'Itni galat koshish par account lock',
      lock_minutes: 'Lock kitne minute',
    },
  ],
  system: [
    'System',
    {
      maintenance: ['Maintenance mode (owner ke alawa koi app nahi khol sakta)', YN],
      maintenance_message: 'Maintenance ka message',
      backup_alert_hours: 'Itne ghante backup na bane to chetavni',
    },
  ],
};
// A photo of a signature on white paper → dark ink on a transparent background, cropped to the ink, at most
// 600 × 240, as a PNG data URL (what the server accepts for shop.signature).
async function toSignature(file) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1600 / img.width);
  const W = Math.round(img.width * k),
    H = Math.round(img.height * k);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; // a see-through PNG counts as white paper
  g.fillRect(0, 0, W, H);
  g.drawImage(img, 0, 0, W, H);
  // Paper brightness near each point: shrink the photo a lot and stretch it back. Thin pen lines vanish in
  // the shrink, so a shadow or a dim corner counts as paper, not ink (a fixed cut-off greyed the whole photo).
  // Halve five times (one big shrink samples only a few pixels, and a sample on ink makes a dark "paper").
  const bgc = document.createElement('canvas');
  bgc.width = W;
  bgc.height = H;
  const bg = bgc.getContext('2d');
  bg.drawImage(c, 0, 0);
  let sw = W,
    sh = H;
  for (let n = 0; n < 5; n++) {
    const [nw, nh] = [Math.max(1, sw >> 1), Math.max(1, sh >> 1)];
    bg.drawImage(bgc, 0, 0, sw, sh, 0, 0, nw, nh);
    [sw, sh] = [nw, nh];
  }
  bg.drawImage(bgc, 0, 0, sw, sh, 0, 0, W, H);
  const lumOf = (q, i) => 0.3 * q[i] + 0.59 * q[i + 1] + 0.11 * q[i + 2];
  const d = g.getImageData(0, 0, W, H),
    p = d.data,
    b = bg.getImageData(0, 0, W, H).data;
  const rows = new Uint32Array(H),
    cols = new Uint32Array(W);
  for (let i = 0; i < p.length; i += 4) {
    // ink = clearly darker than the paper around it; in between fades so the edges stay smooth
    p[i + 3] = Math.round(255 * Math.min(1, Math.max(0, (lumOf(b, i) - lumOf(p, i) - 25) / 45)));
    if (p[i + 3] > 60) {
      rows[Math.floor(i / 4 / W)]++;
      cols[(i / 4) % W]++;
    }
  }
  // crop to the ink; a row or column with only a speck or two of dirt does not count
  const first = a => a.findIndex(n => n > 2),
    last = a => a.findLastIndex(n => n > 2);
  const x0 = first(cols),
    x1 = last(cols),
    y0 = first(rows),
    y1 = last(rows);
  if (x0 < 0 || y0 < 0) throw new Error('Photo mein sign nahi mila: safed kagaz par gaadhe pen se sign karke photo lo');
  g.putImageData(d, 0, 0);
  const w = x1 - x0 + 9,
    h = y1 - y0 + 9,
    f = Math.min(1, 600 / w, 240 / h);
  const out = document.createElement('canvas');
  out.width = Math.round(w * f);
  out.height = Math.round(h * f);
  out.getContext('2d').drawImage(c, x0 - 4, y0 - 4, w, h, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

// Picture setting: preview, choose a photo, remove. The value travels in a hidden input like the other fields.
function ImgField({ id, name, value }) {
  const [v, setV] = useState(value || '');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  return (
    <>
      <input type="hidden" name={name} value={v} />
      {v && <img className="sign-preview" src={v} alt="Abhi ka signature" />}
      <input
        id={id}
        type="file"
        accept="image/*"
        onChange={async e => {
          setErr('');
          setNote('');
          try {
            if (e.target.files[0]) {
              setV(await toSignature(e.target.files[0]));
              setNote('Sign taiyaar. Ab neeche "Settings save karo" dabao, tabhi bill par chhapega.');
            }
          } catch (x) {
            setErr(x.message);
          }
          e.target.value = '';
        }}
      />
      {v && (
        <button
          type="button"
          className="btn small"
          onClick={() => {
            setV('');
            setNote('Ab neeche "Settings save karo" dabao.');
          }}
        >
          Signature hatao
        </button>
      )}
      {note && <p className="msg-ok">{note}</p>}
      {err && <p className="err">{err}</p>}
    </>
  );
}

const typeOf = def => (Array.isArray(def) ? def[1] : 'text');
const labelOf = def => (Array.isArray(def) ? def[0] : def);

export default function Settings() {
  const { data: s, error } = useLoad(() => api.get('/settings'), []);
  const [msg, setMsg] = useState(null);
  // /settings#s-girvi-allow_new: jump to that field
  useEffect(() => {
    if (s && location.hash) document.getElementById(location.hash.slice(1))?.focus();
  }, [s]);
  if (error) return <Err error={error} />;
  if (!s) return <Loader />;
  const save = async e => {
    e.preventDefault();
    const body = {};
    for (const [key, v] of new FormData(e.currentTarget)) {
      const [k, f] = key.split('.');
      const def = FIELDS[k][1][f],
        type = typeOf(def),
        cur = s[k]?.[f];
      body[k] ??= {};
      if (type === 'money' || type === 'pct' || typeof cur === 'number') {
        if (!/^\d+(\.\d+)?$/.test(v.trim())) return setMsg({ err: `"${labelOf(def)}": sahi number likho` });
        body[k][f] = type === 'money' || type === 'pct' ? Math.round(Number(v) * 100) : Number(v);
      } else body[k][f] = typeof cur === 'boolean' || (Array.isArray(type) && typeof type[0][0] === 'boolean') ? v === 'true' : v;
    }
    try {
      await api.put('/settings', body);
      refreshSettings();
      setMsg({ ok: 'Save ho gaya' });
    } catch (x) {
      setMsg({ err: x.message });
    }
  };
  return (
    <>
      <Top title="Settings" />
      <form onSubmit={save}>
        {Object.entries(FIELDS).map(([k, [title, fields]]) => (
          <div className="card" key={k}>
            <h2>{title}</h2>
            <div className="grid g3">
              {Object.entries(fields).map(([f, def]) => {
                const type = typeOf(def),
                  id = `s-${k}-${f}`,
                  v = s[k]?.[f] ?? '',
                  name = `${k}.${f}`;
                return (
                  <div key={f} className={type === 'area' && f !== 'address' ? 'span-all' : ''}>
                    <label htmlFor={id}>{labelOf(def)}</label>
                    {type === 'money' || type === 'pct' ? (
                      <input id={id} name={name} inputMode="decimal" defaultValue={String(Number(v) / 100)} />
                    ) : type === 'area' ? (
                      <textarea id={id} name={name} rows={f === 'address' ? 2 : /whatsapp|reminder/.test(f) ? 12 : 5} defaultValue={v} />
                    ) : type === 'img' ? (
                      <ImgField id={id} name={name} value={v} />
                    ) : Array.isArray(type) ? (
                      <select id={id} name={name} defaultValue={String(v)}>
                        {type.map(([o, l]) => (
                          <option key={String(o)} value={String(o)}>
                            {l}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input id={id} name={name} defaultValue={v} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        <div className="savebar">
          <button className="btn primary">Settings save karo</button> {msg?.ok && <span className="msg-ok">{msg.ok}</span>}
          {msg?.err && <span className="err">{msg.err}</span>}
        </div>
      </form>
    </>
  );
}
