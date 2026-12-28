// Input cleaning/validation helpers. Owner: lead.
function normPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  const n = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(n) ? n : null;
}
const clean = (s, max) => String(s ?? '').trim().slice(0, max);
const isUpi = (s) => /^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(s);

module.exports = { normPhone, clean, isUpi };
