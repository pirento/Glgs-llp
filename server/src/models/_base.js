// Shared schema options: snake_case timestamps, `id` string in JSON, no __v.
import mongoose from 'mongoose';
export const { Schema } = mongoose;
export const Id = Schema.Types.ObjectId;
export const Mixed = Schema.Types.Mixed;
export const opts = (extra = {}) => ({
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: false,
  toJSON: {
    virtuals: true,
    transform: (_d, r) => {
      r.id = String(r._id);
      return r;
    },
  },
  ...extra,
});
// Money (paise) and weight (mg) are whole numbers.
export const int = (def = 0) => ({ type: Number, default: def, validate: { validator: Number.isInteger, message: 'whole number chahiye' } });
export const day = { type: String, match: /^\d{4}-\d{2}-\d{2}$/ };
export const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);
