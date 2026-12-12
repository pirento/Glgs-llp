// Default WhatsApp message texts. {placeholders} are filled when the message is made; the owner can change them in Settings.
export const WHATSAPP = {
  bill: 'Namaste {name} ji, {shop} ka bill {number} ({date}). Total ₹{total}, mila ₹{paid}, baaki ₹{balance}. UPI: {upi}. Dhanyavaad!',
  girvi: 'Namaste {name} ji, {shop}: aapki girvi {no} ({item}) par aaj tak ₹{due} banta hai (byaaj ₹{interest}). Kripya jama karke chhuda lein.',
  udhaar: 'Namaste {name} ji, {shop} mein aapka ₹{amount} baaki hai ({days} din se). Kripya jald jama karein. UPI: {upi}. Dhanyavaad!',
  promise:
    'Namaste {name} ji, aapne {promise_date} tak ₹{promise_amount} jama karne ka vaada kiya tha. {shop} mein abhi ₹{amount} baaki hai. Kripya aaj jama karein. UPI: {upi}. Dhanyavaad!',
};
export const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m));
