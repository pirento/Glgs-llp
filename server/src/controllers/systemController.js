import { listAudit } from '../services/auditQueryService.js';
import * as ai from '../services/aiService.js';
import * as bk from '../services/backupService.js';
import { audit } from '../services/auditService.js';
import { ok, bad } from '../utils/http.js';

export async function auditList(req, res) {
  const r = await listAudit(req.query);
  ok(res, r.rows, { total: r.total, actions: r.actions });
}
export const aiStatus = (req, res) => ok(res, { enabled: ai.aiEnabled() });
export const aiDraft = async (req, res) => ok(res, await ai.aiDraft(req.user, req.body.text));
export const aiLog = async (req, res) => ok(res, await ai.aiLog(req.query));
export async function aiUsed(req, res) {
  await ai.markUsed(req.params.id);
  ok(res, { ok: true });
}
export const backups = async (req, res) => ok(res, { ...(await bk.backupStatus()), dir: bk.backupDir(), files: bk.listBackups() });
export const backupNow = async (req, res) => ok(res, await bk.makeBackup({ user: req.user, kind: 'manual' }));
export async function backupDownload(req, res) {
  const file = bk.backupPath(req.params.name);
  if (!file) throw bad('Backup file nahi mili', 404);
  await audit(req.user, 'backup_download', 'backup', req.params.name, '');
  res.download(file, req.params.name);
}
