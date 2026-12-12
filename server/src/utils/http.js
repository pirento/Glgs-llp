// API envelope, errors and small request helpers used by every controller.
export class ApiError extends Error {
  constructor(message, status = 400, code, details) {
    super(message);
    this.status = status;
    if (code) this.code = code;
    if (details) this.details = details;
  }
}
export const bad = (msg, status = 400, code) => new ApiError(msg, status, code);
export const notFoundErr = what => new ApiError(`${what} nahi mila`, 404, 'not_found');

// Every success answer: { success: true, data, meta? }
export const ok = (res, data, meta) => res.json(meta ? { success: true, data, meta } : { success: true, data });

// Wrap an async controller so a thrown error reaches the error middleware.
export const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const MOBILE = /^[6-9]\d{9}$/;
export const GSTIN = /^\d{2}[A-Z0-9]{13}$/;
export const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
export const MODES_IN = ['cash', 'upi', 'card', 'bank', 'cheque'];
export const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Delete always needs a second confirmation: the word DELETE typed by the owner.
export const sureDelete = body => {
  if (String(body?.confirm || '').trim() !== 'DELETE') throw bad('Delete pakka karne ke liye DELETE likho');
};
export const str = (v, max = 250) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
export const escapeRegex = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const like = s => (s ? new RegExp(escapeRegex(s), 'i') : null);
