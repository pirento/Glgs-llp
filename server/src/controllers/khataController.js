import * as k from '../services/khataService.js';
import * as adv from '../services/advanceService.js';
import * as g from '../services/girviService.js';
import * as kg from '../services/karigarService.js';
import * as imp from '../services/importService.js';
import { ok, sureDelete } from '../utils/http.js';
const done = res => ok(res, { ok: true });

export const payCreate = async (req, res) => ok(res, await k.createPayment(req.user, req.body));
export const kharcha = async (req, res) => ok(res, await k.createKharcha(req.user, req.body));
export const payEdit = async (req, res) => done(res, await k.editPayment(req.user, req.params.id, req.body));
export async function payDelete(req, res) {
  sureDelete(req.body);
  await k.deletePayment(req.user, req.params.id);
  done(res);
}
export async function payList(req, res) {
  const r = await k.listPayments(req.query);
  ok(res, r.rows, { total: r.total, in: r.in, out: r.out });
}
export const udhaar = async (req, res) => ok(res, await k.udhaarList(req.query.party || null));
export const udhaarSummary = async (req, res) => ok(res, await k.udhaarSummary());
export const followups = async (req, res) => ok(res, await k.followups(req.params.partyId));
export const udhaarAdd = async (req, res) => ok(res, await k.addOpening(req.user, req.body));
export async function udhaarDelete(req, res) {
  sureDelete(req.body);
  done(res, await k.deleteOpening(req.user, req.params.id));
}
export const addFollowup = async (req, res) => ok(res, await k.addFollowup(req.user, req.params.partyId, req.body));

export const advList = async (req, res) => ok(res, await adv.listAdvances(req.query));
export const advGet = async (req, res) => ok(res, await adv.getAdvance(req.params.id));
export const advCreate = async (req, res) => ok(res, await adv.createAdvance(req.user, req.body));
export const advEdit = async (req, res) => done(res, await adv.updateAdvance(req.user, req.params.id, req.body));
export const advRefund = async (req, res) => done(res, await adv.refundAdvance(req.user, req.params.id, req.body));
export async function advDelete(req, res) {
  sureDelete(req.body);
  await adv.deleteAdvance(req.user, req.params.id);
  done(res);
}

export const girviList = async (req, res) => ok(res, await g.listGirvi(req.query));
export const girviGet = async (req, res) => ok(res, await g.getGirvi(req.params.id));
export const girviCreate = async (req, res) => ok(res, await g.createGirvi(req.user, req.body));
export const girviJama = async (req, res) => done(res, await g.girviJama(req.user, req.params.id, req.body));
export const girviRelease = async (req, res) => done(res, await g.girviRelease(req.user, req.params.id, req.body));
export const girviNeelam = async (req, res) => done(res, await g.girviNeelam(req.user, req.params.id, req.body));

export const kgList = async (req, res) => ok(res, await kg.listKarigars());
export const kgCreate = async (req, res) => ok(res, await kg.createKarigar(req.user, req.body));
export const kgUpdate = async (req, res) => ok(res, await kg.updateKarigar(req.user, req.params.id, req.body));
export const kgGet = async (req, res) => ok(res, await kg.getKarigar(req.params.id));
export const kgTxn = async (req, res) => ok(res, await kg.addTxn(req.user, req.params.id, req.body));
export const kgCancel = async (req, res) => done(res, await kg.cancelTxn(req.user, req.params.id, req.body));

export function impTemplate(req, res) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.kind}-template.csv"`);
  res.send('﻿' + imp.importTemplate(req.params.kind));
}
export const impRun = async (req, res) => ok(res, await imp.importRows(req.params.kind, req.body.csv, !!req.body.commit, req.user, req.body.file_name));
export const impBatches = async (req, res) => ok(res, await imp.listBatches());
export const impUndo = async (req, res) => done(res, await imp.undoBatch(req.user, req.params.id));
