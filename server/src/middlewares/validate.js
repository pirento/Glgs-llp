import { ApiError } from '../utils/http.js';
// validate(schema): checks req.body with a zod schema and puts the cleaned value back.
export const validate =
  (schema, where = 'body') =>
  (req, res, next) => {
    const r = schema.safeParse(req[where] ?? {});
    if (!r.success) {
      const i = r.error.issues[0];
      return next(
        new ApiError(
          i.message || 'Data galat hai',
          400,
          'validation',
          r.error.issues.map(x => ({ path: x.path.join('.'), message: x.message })),
        ),
      );
    }
    if (where === 'body') req.body = r.data;
    else req.valid = r.data;
    next();
  };
