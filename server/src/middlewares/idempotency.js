// Idempotency-Key header on save requests: the same key from the same user gets the first answer again
// instead of a second bill / payment (double tap, network retry).
import { IdempotencyKey } from '../models/index.js';
import { bad } from '../utils/http.js';

export function idempotent(req, res, next) {
  const key = String(req.get('Idempotency-Key') || '').trim();
  if (!key) return next();
  if (key.length > 100) return next(bad('Idempotency-Key bahut lamba hai'));
  const route = `${req.method} ${req.baseUrl}${req.path}`;
  IdempotencyKey.findOne({ user_id: req.user.id, key })
    .lean()
    .then(async prev => {
      if (prev) {
        if (prev.route !== route) throw bad('Ye Idempotency-Key kisi aur kaam mein lag chuki hai', 422);
        if (!prev.status) throw bad('Pichli request abhi chal rahi hai, ruko', 409, 'in_progress');
        return res.status(prev.status).set('Idempotent-Replay', 'true').json(prev.body);
      }
      await IdempotencyKey.create({ user_id: req.user.id, key, route });
      const json = res.json.bind(res);
      res.json = body => {
        // only a success is replayed; after an error the same key may try again
        const done =
          res.statusCode < 300
            ? IdempotencyKey.updateOne({ user_id: req.user.id, key }, { status: res.statusCode, body })
            : IdempotencyKey.deleteOne({ user_id: req.user.id, key });
        done.catch(() => {});
        return json(body);
      };
      next();
    })
    .catch(e => (e.code === 11000 ? next(bad('Pichli request abhi chal rahi hai, ruko', 409, 'in_progress')) : next(e)));
}
