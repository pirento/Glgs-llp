// AI munim: turns a line typed in Hindi/Hinglish ("Ramesh ne 5000 UPI diye") into a DRAFT entry.
// Claude only fills a fixed JSON form (see the schema below); it never writes to the database.
// A person checks the draft on screen and saves it with the normal buttons.
// Switched off when ANTHROPIC_API_KEY is empty.
import Anthropic from '@anthropic-ai/sdk';
import { fmtMoney } from '../../shared/calc.js';

// Totals, balances and saving are always done by app code, never by the model.
const MODEL = 'claude-haiku-5-5';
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

let client;
export async function aiDraft(text, { q, one, todayIST, udhaarList }) {
  if (!process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error('AI munim band hai: server par ANTHROPIC_API_KEY set karo'), { status: 503 });
  if (!text.trim()) throw Object.assign(new Error('Kuch likho'), { status: 400 });
  client ??= new Anthropic();
  let msg;
  try {
    msg = await client.messages.create({
      model: MODEL,
      max_tokens: 2000,
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: text }],
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw Object.assign(new Error('AI abhi busy hai, thodi der baad try karo'), { status: 429 });
    if (e instanceof Anthropic.AuthenticationError) throw Object.assign(new Error('AI key galat hai (owner check kare)'), { status: 503 });
    if (e instanceof Anthropic.APIError) throw Object.assign(new Error('AI se jawab nahi mila'), { status: 502 });
    throw e;
  }
  if (msg.stop_reason === 'refusal') return { intent: 'unknown', reply: 'AI ne is baat ka draft nahi banaya. Form se entry karo.' };
  const block = msg.content.find(b => b.type === 'text');
  let d;
  try {
    d = JSON.parse(block?.text || '');
  } catch {
    return { intent: 'unknown', reply: 'Samajh nahi aaya. Thoda saaf likho.' };
  }

  // Match the party in our own DB (party data is never sent to the model).
  const findParty = async () => {
    if (d.mobile && /^\d{10}$/.test(d.mobile)) {
      const p = await one('SELECT id, name, mobile FROM parties WHERE mobile=?', [d.mobile]);
      if (p) return [p];
    }
    if (!d.party_name) return [];
    return q('SELECT id, name, mobile FROM parties WHERE name LIKE ? ORDER BY name LIMIT 5', [`%${d.party_name}%`]);
  };

  if (d.intent === 'question') {
    const today = todayIST();
    if (d.question === 'today_sales') {
      const r = await one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) t FROM invoices WHERE kind='invoice' AND status='active' AND date=?`, [today]);
      return { intent: 'question', reply: `Aaj ${r.n} bill, kul sale ₹${fmtMoney(Number(r.t))}.` };
    }
    if (d.question === 'udhaar_total') {
      const t = (await udhaarList()).filter(u => u.balance > 0).reduce((s, u) => s + u.balance, 0);
      return { intent: 'question', reply: `Kul udhaar baaki: ₹${fmtMoney(t)}.` };
    }
    if (d.question === 'old_gold_month') {
      const first = today.slice(0, 8) + '01';
      const r = await one(`SELECT COALESCE(SUM(total),0) t, COUNT(*) n FROM purchases WHERE status='active' AND date BETWEEN ? AND ?`, [first, today]);
      return {
        intent: 'question',
        reply: `Is mahine ${r.n} purchase voucher, kul ₹${fmtMoney(Number(r.t))} ka purana gold/chandi kharida. (Exchange wala sale report mein dekho.)`,
      };
    }
    if (d.question === 'party_balance') {
      const ps = await findParty();
      if (!ps.length) return { intent: 'question', reply: `"${d.party_name || ''}" naam ki party nahi mili.` };
      const lines = [];
      for (const p of ps) {
        const b = await one('SELECT COALESCE(SUM(debit-credit),0) b FROM ledger WHERE party_id=?', [p.id]);
        const v = Number(b.b);
        lines.push(`${p.name} (${p.mobile}): ${v >= 0 ? 'baaki' : 'dukaan ko dena'} ₹${fmtMoney(Math.abs(v))}`);
      }
      return { intent: 'question', reply: lines.join('\n') };
    }
    return { intent: 'unknown', reply: 'Ye sawaal abhi samajh nahi aata. Reports dekho.' };
  }
  if (d.intent === 'payment')
    return { intent: 'payment', draft: { amount: d.amount, mode: d.mode || 'cash' }, parties: await findParty(), party_name: d.party_name };
  if (d.intent === 'quotation' || d.intent === 'invoice')
    return {
      intent: d.intent,
      draft: {
        customer: { name: d.party_name || '', mobile: d.mobile || '' },
        line: { metal: d.metal || 'gold', purity: d.purity || (d.metal === 'silver' ? '925' : '22K'), gross: d.weight_g ?? '', making: d.making_per_g ?? '' },
      },
    };
  return { intent: 'unknown', reply: 'Samajh nahi aaya. Jaise likho: "Ramesh ne 20 hazaar UPI se diye".' };
}
