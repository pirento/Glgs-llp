// Small helpers every service uses.
import zlib from 'node:zlib';
export const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
// Delete always needs a second confirmation: the word DELETE typed by the owner.
export const sureDelete = body => {
  if (String(body?.confirm || '').trim() !== 'DELETE') throw bad('Delete pakka karne ke liye DELETE likho');
};
export const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
export const h = fn => (req, res, next) => fn(req, res, next).catch(next);
export const MOBILE = /^[6-9]\d{9}$/;
export const MODES_IN = ['cash', 'upi', 'card', 'bank', 'cheque'];
export const owner = (req, res, next) => (req.user?.role === 'owner' ? next() : next(bad('Sirf owner kar sakta hai', 403)));

// Big JSON answers (udhaar list, reports) go gzip-compressed when the browser accepts it:
// a 7 MB list is well under 1 MB on a phone connection. Compression runs off the main thread (zlib.gzip).
export function gzipJson(req, res, next) {
  if (!/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return next();
  const send = res.json.bind(res);
  res.json = body => {
    const text = JSON.stringify(body);
    if (text === undefined || text.length < 16384) return send(body);
    zlib.gzip(text, (err, buf) => {
      if (err) return send(body);
      res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }).end(buf);
    });
    return res;
  };
  next();
}

export const notFound = (req, res) => res.status(404).json({ error: 'Not found' });
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (!err.status) console.error(err);
  res.status(status).json({
    error: err.status || status === 400 ? err.message : 'Server mein dikkat aayi. Dobara try karo.',
    ...(err.code && err.status ? { code: err.code } : {}),
  });
}
