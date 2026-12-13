// Small display helpers used on every page.
import { fmtMoney, fmtWt } from './calc.js';

export const M = p => fmtMoney(Number(p || 0)); // paise -> 1,23,456.00
export const W = mg => fmtWt(Number(mg || 0)); // mg -> grams, 3 decimals
export const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // India date
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const dmy = d => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');
export const dt = d => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '');
export const daysSince = d => Math.round((Date.parse(today()) - Date.parse(String(d).slice(0, 10))) / 864e5);
export const MODES = ['cash', 'upi', 'card', 'bank', 'cheque'];
export const MODE_NAME = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank/NEFT', cheque: 'Cheque', advance: 'Advance' };
export const metalName = m => (m === 'gold' ? 'Gold' : 'Chandi');
// Short rupees for chart labels: ₹4.67L, ₹38.1K, ₹950.
export const shortRs = p => {
  const v = Number(p || 0) / 100;
  if (!v) return '';
  if (v >= 1e5) return '₹' + +(v / 1e5).toFixed(2) + 'L';
  if (v >= 1e3) return '₹' + +(v / 1e3).toFixed(1) + 'K';
  return '₹' + Math.round(v);
};
export { toPaise, toMg } from './calc.js';
export const rs = p => (p ? (Number(p) / 100).toFixed(2) : ''); // paise -> '1234.50' for an input box
// WhatsApp: opens the chat with the message filled in. The person presses Send.
// A line whose {placeholder} is empty is left out (same as server templates/whatsapp.js).
export const fill = (t, v) =>
  String(t || '')
    .split('\n')
    .filter(line => [...line.matchAll(/\{(\w+)\}/g)].every(([, k]) => !(k in v) || String(v[k] ?? '') !== ''))
    .map(line => line.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k] ?? '') : m)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
export const waLink = (mobile, text) => `https://wa.me/${/^\d{10}$/.test(mobile || '') ? '91' + mobile : ''}?text=${encodeURIComponent(text)}`;
export const initials = n =>
  String(n || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase();
// Form fields as an object.
export const formData = el => Object.fromEntries(new FormData(el));
