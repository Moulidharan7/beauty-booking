// Input cleaning/validation helpers. Owner: lead.

// Demo mode only (`npm run demo` sets DEMO=1): also accept 555xxxxxxx numbers. Indian mobile numbers always
// start with 6-9, so these can never reach a real person if someone taps Call/WhatsApp during a demo.
const DEMO = process.env.DEMO === '1';

function normPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  const n = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(n) || (DEMO && /^555\d{7}$/.test(n)) ? n : null;
}
const clean = (s, max) => String(s ?? '').trim().slice(0, max);
const isUpi = (s) => /^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(s);

module.exports = { normPhone, clean, isUpi };
