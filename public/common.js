// tiny helpers shared by all pages. All user text goes through textContent, never innerHTML.
async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Something went wrong.'); e.status = r.status; throw e; }
  return j;
}
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
const rupee = (n) => '₹' + Number(n).toLocaleString('en-IN');
const $ = (s, r = document) => r.querySelector(s);
function prettyDate(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }); }
function prettyTime(t) { const [H, M] = t.split(':').map(Number); return `${((H + 11) % 12) + 1}:${String(M).padStart(2, '0')} ${H < 12 ? 'AM' : 'PM'}`; }
function waLink(phone, text) { return `https://wa.me/91${phone}?text=${encodeURIComponent(text)}`; }
// UPI deep link. amount (whole ₹) and note are optional. Same format as the server's upi_link (docs/API.md).
function upiLink(upi, name, amount, note) {
  let u = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(name || '')}`;
  if (amount) u += `&am=${Number(amount)}`;
  u += '&cu=INR';
  if (note) u += `&tn=${encodeURIComponent(note)}`;
  return u;
}
// Copy text to the clipboard. Resolves true on success, false if the browser refused.
async function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch {}
  // fallback for plain-http pages (e.g. testing on a phone over the LAN)
  const t = document.createElement('textarea');
  t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.append(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  t.remove();
  return ok;
}
