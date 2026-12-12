import { logger } from '../utils/logger.js';

export const notFound = (req, res) => res.status(404).json({ success: false, error: { message: 'Ye API nahi mili', code: 'not_found' } });

// Every error answer: { success: false, error: { message, code?, details? } }. Unknown errors never leak internals.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  let status = err.status || 500,
    message = err.message,
    code = err.code,
    details = err.details;
  if (err.type === 'entity.parse.failed') ((status = 400), (message = 'Request ka JSON galat hai'));
  else if (err.type === 'entity.too.large') ((status = 413), (message = 'Data bahut bada hai'));
  else if (err.name === 'ValidationError') ((status = 400), (message = Object.values(err.errors)[0]?.message || 'Data galat hai'));
  else if (err.name === 'CastError') ((status = 400), (message = 'ID galat hai'));
  else if (err.code === 11000) ((status = 409), (message = 'Ye pehle se maujood hai'), (code = 'duplicate'));
  if (status >= 500) {
    logger.error('request failed', { request_id: req.id, path: req.originalUrl, err: err.stack || String(err) });
    message = 'Server mein dikkat aayi. Dobara try karo.';
    code = undefined;
    details = undefined;
  }
  res.status(status).json({
    success: false,
    error: { message, ...(req.id ? { request_id: req.id } : {}), ...(typeof code === 'string' ? { code } : {}), ...(details ? { details } : {}) },
  });
}
