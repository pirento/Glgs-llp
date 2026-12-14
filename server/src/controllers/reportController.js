import { runReport, toCsv, REPORT_LIST } from '../services/reportService.js';
import { dashboard, closeDay } from '../services/dashboardService.js';
import { search } from '../services/searchService.js';
import { User } from '../models/index.js';
import { ok } from '../utils/http.js';

export const dash = async (req, res) => ok(res, await dashboard(req.query, req.user));
export const dayClose = async (req, res) => ok(res, await closeDay(req.body, req.user, req.ip));
export const list = async (req, res) =>
  ok(res, {
    reports: REPORT_LIST,
    staff: (await User.find({}, 'name role').sort({ name: 1 }).lean()).map(u => ({ id: String(u._id), name: u.name, role: u.role })),
  });
export async function run(req, res) {
  const rep = await runReport(req.params.name, req.query);
  if (req.query.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.name}-${rep.from}-${rep.to}.csv"`);
    return res.send('﻿' + toCsv(rep)); // BOM so Excel shows ₹ and Hindi correctly
  }
  ok(res, rep);
}
export const find = async (req, res) => ok(res, await search(req.query));
