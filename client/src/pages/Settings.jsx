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
// [label, type]: 'text' (default), 'area' (multi-line), 'money' (₹ → paise), 'pct' (% → basis points), or a list of [value, label].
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
