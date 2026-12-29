// Input cleaning/validation helpers. Owner: lead.

// Demo mode (the worker's DEMO=1 var, see wrangler.jsonc) also accepts 555xxxxxxx numbers. Indian mobile
// numbers always start with 6-9, so these can never reach a real person if someone taps Call/WhatsApp in a demo.
export function normPhone(p, demo = false) {
  const d = String(p || '').replace(/\D/g, '');
  const n = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(n) || (demo && /^555\d{7}$/.test(n)) ? n : null;
}
export const clean = (s, max) => String(s ?? '').trim().slice(0, max);
export const isUpi = (s) => /^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(s);
// A row id from user input (path param, query or JSON) for binding to SQL. D1 rejects undefined/objects, so
// anything that isn't a plain number becomes 0, which matches no row (same outcome as before: not found).
export const toId = (x) => (/^\d{1,15}$/.test(String(x)) ? Number(x) : 0);
