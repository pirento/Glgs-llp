// Small helpers every service uses.
export const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
// Owner may change or delete a bill / voucher / payment up to this many days after its date (Settings → Niyam → edit_days).
export const editable = (date, days) => String(date).slice(0, 10) >= addDays(todayIST(), -Math.max(0, Number(days) || 0));
export const tooOld = days => `Sirf ${days} din tak ka purana record badal ya delete kar sakte hain (Settings → Niyam se din badlo)`;
// Delete always needs a second confirmation: the word DELETE typed by the owner.
export const sureDelete = body => { if (String(body?.confirm || '').trim() !== 'DELETE') throw bad('Delete pakka karne ke liye DELETE likho'); };
export const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
export const h = fn => (req, res, next) => fn(req, res, next).catch(next);
export const MOBILE = /^[6-9]\d{9}$/;
export const MODES_IN = ['cash', 'upi', 'card', 'bank', 'cheque'];
export const owner = (req, res, next) => req.user?.role === 'owner' ? next() : next(bad('Sirf owner kar sakta hai', 403));

export const notFound = (req, res) => res.status(404).json({ error: 'Not found' });
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (!err.status) console.error(err);
  res.status(status).json({ error: err.status || status === 400 ? err.message : 'Server mein dikkat aayi. Dobara try karo.', ...(err.code && err.status ? { code: err.code } : {}) });
}
