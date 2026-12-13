// Udhaar helpers shared by the register, the grahak profile and the dashboard.
import { api } from '../services/api.js';
import { WaButton } from './ui.jsx';
import { useState } from 'react';
import { M, dmy, fill, daysSince, today, formData } from '../utils/format.js';
import { udhaarChanged } from '../hooks/useSettings.js';

// What to do next for a party (server: udhaarNext in calc.js) -> label and colour.
export const NEXT = {
  promise_broken: ['Vaada toota', 'bad'],
  promise_today: ['Aaj vaade ka din', 'gold'],
  remind: ['Yaad dilana hai', 'gold'],
  wait: ['Vaada diya hai', 'ok'],
  ok: ['', ''],
};
export const TODO = ['promise_broken', 'promise_today', 'remind'];

// The WhatsApp text for one udhaar row. If a vaada was broken or is due today, the vaada message is used.
export function udhaarMsg(u, S) {
  const promised = u.promise && ['promise_broken', 'promise_today'].includes(u.next);
  return fill(promised ? S.udhaar.promise_reminder : S.udhaar.reminder, {
    name: u.name,
    amount: M(u.balance),
    days: u.oldestDays ?? 0,
    shop: S.shop.name,
    upi: S.upi.id || '',
    promise_date: promised ? dmy(u.promise.promise_date) : '',
    promise_amount: promised ? M(u.promise.promise_amount) : '',
  });
}
// WhatsApp button that also writes "reminder bheja" in the party's diary. The chat still opens normally.
export function RemindButton({ u, S, canWrite, label = 'WhatsApp', onSent }) {
  if (!u.mobile) return null;
  return (
    <span
      onClickCapture={e => {
        if (!canWrite) return;
        const a = e.target.closest('a');
        api
          .post(`/udhaar/${u.id}/followups`, { kind: 'reminder', note: 'WhatsApp' })
          .then(() => {
            if (a) a.textContent = 'Bheja ✓';
            udhaarChanged();
            onSent?.();
          })
          .catch(() => {});
      }}
    >
      <WaButton mobile={u.mobile} text={udhaarMsg(u, S)} label={label} />
    </span>
  );
}
export const lastSent = u => (u.lastReminder ? `${daysSince(u.lastReminder) ? daysSince(u.lastReminder) + ' din pehle' : 'aaj'} · ${u.reminders} baar` : '—');
export const vaadaText = u => (u.promise ? `${dmy(u.promise.promise_date)}${u.promise.promise_amount ? ' · ₹' + M(u.promise.promise_amount) : ''}` : '—');

// Udhaar written by hand (old register bill). Without party: name + mobile make / find the grahak. Jama later pays it off like a bill.
export function UdhaarAddForm({ party, onDone, onClose }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const f = (name, label, props = {}) => (
    <div>
      <label htmlFor={`ua-${name}`}>{label}</label>
      <input id={`ua-${name}`} name={name} {...props} />
    </div>
  );
  return (
    <form
      className="card"
      onSubmit={async e => {
        e.preventDefault();
        setBusy(true);
        try {
          const r = await api.post('/udhaar', { ...formData(e.currentTarget), ...(party ? { party_id: party.id } : {}) });
          udhaarChanged();
          onDone(r);
        } catch (x) {
          setErr(x.message);
          setBusy(false);
        }
      }}
    >
      <h2>Udhaar jodo{party ? `: ${party.name}` : ''}</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Purane register ka udhaar ya bina bill ka udhaar. Jama aane par ye bhi bill ki tarah apne aap kam hoga.
      </p>
      <div className="grid g4">
        {!party && (
          <>
            {f('name', 'Naam', { required: true, autoFocus: true })}
            {f('mobile', 'Mobile', { required: true, maxLength: 10, inputMode: 'numeric' })}
            {f('village', 'Gaon')}
            {f('address', 'Pata')}
          </>
        )}
        {f('amount', 'Udhaar ₹', { required: true, inputMode: 'decimal', autoFocus: !!party })}
        {f('date', 'Kab ka', { type: 'date', defaultValue: today(), max: today(), required: true })}
        {f('bill_no', 'Bill / parchi no. (optional)', { maxLength: 40 })}
        {f('due_date', 'Kab tak (khaali = Settings ke din)', { type: 'date' })}
        <div className="span2">
          <label htmlFor="ua-note">Note</label>
          <input id="ua-note" name="note" maxLength={200} placeholder="jaise: purana register page 12" />
        </div>
      </div>
      <p className="err">{err}</p>
      <div className="toolbar">
        <button className="btn primary" disabled={busy}>
          {busy ? '…' : 'Udhaar save karo'}
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Band karo
        </button>
      </div>
    </form>
  );
}
