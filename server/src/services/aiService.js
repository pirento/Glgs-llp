// AI munim: turns a line typed in Hindi/Hinglish ("Ramesh ne 5000 UPI diye") into a DRAFT entry or answers a small question.
// Claude only fills a fixed JSON form; it never writes to the database and party data is never sent to it.
// A person checks the draft on screen and saves it with the normal buttons. Off when ANTHROPIC_API_KEY is empty.
import Anthropic from '@anthropic-ai/sdk';
import { AiDraft, Invoice, Purchase, Party, LedgerEntry } from '../models/index.js';
import { fmtMoney } from '../utils/calc.js';
import { bad, like } from '../utils/http.js';
import { todayIST, dayStartIST } from '../utils/dates.js';
import { env } from '../config/env.js';
import { udhaarList } from './khataService.js';

const n = t => ({ type: [t, 'null'] });
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'party_name', 'mobile', 'amount', 'mode', 'metal', 'purity', 'weight_g', 'making_per_g', 'question'],
  properties: {
    intent: { type: 'string', enum: ['payment', 'quotation', 'invoice', 'question', 'unknown'] },
    party_name: n('string'),
    mobile: n('string'),
    amount: n('number'),
    mode: { type: ['string', 'null'], enum: ['cash', 'upi', 'card', 'bank', 'cheque', null] },
    metal: { type: ['string', 'null'], enum: ['gold', 'silver', null] },
    purity: { type: ['string', 'null'], enum: ['24K', '22K', '18K', '14K', '999', '925', '800', '700', null] },
    weight_g: n('number'),
    making_per_g: n('number'),
    question: { type: ['string', 'null'], enum: ['today_sales', 'party_balance', 'old_gold_month', 'udhaar_total', null] },
  },
};
const SYSTEM = `You read short Hinglish notes from an Indian jewellery shop and fill a JSON draft. Never invent values: use null when not stated.
"hazaar"/"hajar"/"k" = thousand, "lakh" = 100000. Amounts are rupees. "diye"/"jama" from a party = payment received.
Questions: "aaj kitni sale" -> today_sales; "X ka kitna baaki" -> party_balance with party_name; "is mahine kitna purana gold" -> old_gold_month; "kul udhaar" -> udhaar_total.
Silver touch 92.5 -> "925". Gold without karat for a gehna -> null.`;

export const aiEnabled = () => !!env.anthropicKey;
let client;

async function monthUsed() {
  return AiDraft.countDocuments({ created_at: { $gte: dayStartIST(todayIST().slice(0, 8) + '01') } });
}

export async function aiDraft(user, raw) {
  const text = String(raw || '').slice(0, 1000);
  if (!aiEnabled()) throw bad('AI munim band hai: server par ANTHROPIC_API_KEY set karo', 503);
  if (!text.trim()) throw bad('Kuch likho');
  if ((await monthUsed()) >= env.aiMonthlyLimit) throw bad(`Is mahine ki AI limit (${env.aiMonthlyLimit}) poori ho gayi. Form se entry karo.`, 429);
  client ??= new Anthropic({ apiKey: env.anthropicKey });
  const log = await AiDraft.create({ user_id: user.id, prompt: text });
  let msg;
  try {
    msg = await client.messages.create({
      model: env.aiModel,
      max_tokens: 2000,
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: text }],
    });
  } catch (e) {
    await AiDraft.updateOne({ _id: log._id }, { error: e.message?.slice(0, 200) || 'error' });
    if (e instanceof Anthropic.RateLimitError) throw bad('AI abhi busy hai, thodi der baad try karo', 429);
    if (e instanceof Anthropic.AuthenticationError) throw bad('AI key galat hai (owner check kare)', 503);
    if (e instanceof Anthropic.APIError) throw bad('AI se jawab nahi mila', 502);
    throw e;
  }
  const tokens = (msg.usage?.input_tokens || 0) + (msg.usage?.output_tokens || 0);
  const done = async out => {
    await AiDraft.updateOne({ _id: log._id }, { draft: out, tokens });
    return { ...out, draft_id: String(log._id) };
  };
  if (msg.stop_reason === 'refusal') return done({ intent: 'unknown', reply: 'AI ne is baat ka draft nahi banaya. Form se entry karo.' });
  if (msg.stop_reason === 'max_tokens') return done({ intent: 'unknown', reply: 'Jawab adhoora reh gaya. Chhota likho.' });
  let d;
  try {
    d = JSON.parse(msg.content.find(b => b.type === 'text')?.text || '');
  } catch {
    return done({ intent: 'unknown', reply: 'Samajh nahi aaya. Thoda saaf likho.' });
  }
  const findParty = async () => {
    if (d.mobile && /^\d{10}$/.test(d.mobile)) {
      const p = await Party.findOne({ mobile: d.mobile }, 'name mobile').lean();
      if (p) return [{ ...p, id: String(p._id) }];
    }
    if (!d.party_name) return [];
    return (
      await Party.find({ name: like(d.party_name) }, 'name mobile')
        .sort({ name: 1 })
        .limit(5)
        .lean()
    ).map(p => ({ ...p, id: String(p._id) }));
  };
  if (d.intent === 'question') {
    const today = todayIST();
    if (d.question === 'today_sales') {
      const [r] = await Invoice.aggregate([
        { $match: { kind: 'invoice', status: 'active', date: today } },
        { $group: { _id: null, n: { $sum: 1 }, t: { $sum: '$total' } } },
      ]);
      return done({ intent: 'question', reply: `Aaj ${r?.n || 0} bill, kul sale ₹${fmtMoney(r?.t || 0)}.` });
    }
    if (d.question === 'udhaar_total') {
      const t = (await udhaarList()).filter(u => u.balance > 0).reduce((s, u) => s + u.balance, 0);
      return done({ intent: 'question', reply: `Kul udhaar baaki: ₹${fmtMoney(t)}.` });
    }
    if (d.question === 'old_gold_month') {
      const [r] = await Purchase.aggregate([
        { $match: { status: 'active', date: { $gte: today.slice(0, 8) + '01', $lte: today } } },
        { $group: { _id: null, n: { $sum: 1 }, t: { $sum: '$total' } } },
      ]);
      return done({
        intent: 'question',
        reply: `Is mahine ${r?.n || 0} purchase voucher, kul ₹${fmtMoney(r?.t || 0)} ka purana gold/chandi kharida. (Exchange wala sale report mein dekho.)`,
      });
    }
    if (d.question === 'party_balance') {
      const ps = await findParty();
      if (!ps.length) return done({ intent: 'question', reply: `"${d.party_name || ''}" naam ki party nahi mili.` });
      const lines = [];
      for (const p of ps) {
        const [b] = await LedgerEntry.aggregate([
          { $match: { party_id: p._id } },
          { $group: { _id: null, b: { $sum: { $subtract: ['$debit', '$credit'] } } } },
        ]);
        const v = b?.b || 0;
        lines.push(`${p.name} (${p.mobile}): ${v >= 0 ? 'baaki' : 'dukaan ko dena'} ₹${fmtMoney(Math.abs(v))}`);
      }
      return done({ intent: 'question', reply: lines.join('\n') });
    }
    return done({ intent: 'unknown', reply: 'Ye sawaal abhi samajh nahi aata. Reports dekho.' });
  }
  if (d.intent === 'payment')
    return done({ intent: 'payment', draft: { amount: d.amount, mode: d.mode || 'cash' }, parties: await findParty(), party_name: d.party_name });
  if (d.intent === 'quotation' || d.intent === 'invoice')
    return done({
      intent: d.intent,
      draft: {
        customer: { name: d.party_name || '', mobile: d.mobile || '' },
        line: { metal: d.metal || 'gold', purity: d.purity || (d.metal === 'silver' ? '925' : '22K'), gross: d.weight_g ?? '', making: d.making_per_g ?? '' },
      },
    });
  return done({ intent: 'unknown', reply: 'Samajh nahi aaya. Jaise likho: "Ramesh ne 20 hazaar UPI se diye".' });
}

export async function aiLog({ page = 1 }) {
  const rows = await AiDraft.find()
    .sort({ _id: -1 })
    .skip((Math.max(Number(page) || 1, 1) - 1) * 100)
    .limit(100)
    .populate('user_id', 'name')
    .lean();
  return { rows: rows.map(r => ({ ...r, id: String(r._id), user: r.user_id?.name || '' })), used: await monthUsed(), limit: env.aiMonthlyLimit };
}
export const markUsed = id => AiDraft.updateOne({ _id: id }, { used: true });
