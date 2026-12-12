// Udhaar helpers shared by the register, the grahak profile and the dashboard.
import { api } from '../services/api.js';
import { WaButton } from './ui.jsx';
import { M, dmy, fill, daysSince } from '../utils/format.js';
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
