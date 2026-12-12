import { AuditLog } from '../models/index.js';

// Write one audit line. Inside a transaction pass the session, so the line is saved only if the change is.
export async function audit(user, action, entity, entityId, detail, session, ip) {
  await AuditLog.create(
    [{ user_id: user?.id || null, user_name: user?.name || '', action, entity: entity || '', entity_id: String(entityId ?? ''), detail: detail ?? null, ip }],
    { session },
  );
}
