// Default WhatsApp message texts. {placeholders} are filled when the message is made; the owner can change them in Settings.
// A line whose placeholder is empty (no UPI ID, no name, ...) is left out of the message.
export const WHATSAPP = {
  bill: [
    'Namaste {name} ji',
    '',
    '{shop} se aapka bill:',
    'Bill No: {number}',
    'Date: {date}',
    '',
    'Kul Rashi: ₹{total}',
    'Bhugtan Prapt: ₹{paid}',
    'Shesh Rashi: ₹{balance}',
    'UPI: {upi_due}',
    '',
    '{status}',
    'Kripya seva ka avsar punah pradan karein.',
    '',
    '— {shop}',
    '{address}',
  ].join('\n'),
  girvi: [
    'Namaste {name} ji',
    '',
    '{shop}: aapki girvi {no} ({item})',
    'Aaj tak kul: ₹{due} (byaaj ₹{interest})',
    '',
    'Kripya jama karke chhuda lein.',
    '',
    '— {shop}',
  ].join('\n'),
  udhaar: [
    'Namaste {name} ji',
    '',
    '{shop} mein aapka ₹{amount} baaki hai ({days} din se).',
    'Kripya jald jama karein.',
    'UPI: {upi}',
    '',
    'Dhanyavaad!',
    '— {shop}',
  ].join('\n'),
  promise: [
    'Namaste {name} ji',
    '',
    'Aapne {promise_date} tak ₹{promise_amount} jama karne ka vaada kiya tha.',
    '{shop} mein abhi ₹{amount} baaki hai. Kripya aaj jama karein.',
    'UPI: {upi}',
    '',
    'Dhanyavaad!',
    '— {shop}',
  ].join('\n'),
};
// Fill {placeholders}; a line with an empty value is dropped, and blank lines never pile up.
export const fill = (tpl, vars) =>
  String(tpl || '')
    .split('\n')
    .filter(line => !/\{(\w+)\}/.test(line) || [...line.matchAll(/\{(\w+)\}/g)].every(([, k]) => !(k in vars) || String(vars[k] ?? '') !== ''))
    .map(line => line.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
