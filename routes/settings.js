// Owner settings. Owner: W2 (payments).
import { DAYS, DEPOSIT_RULES } from '../lib/config.js';
import { hm } from '../lib/time.js';
import { clean, isUpi, normPhone } from '../lib/validate.js';
import { getProvider, publicProvider } from '../lib/providers.js';
import { json, error } from '../src/http.js';

// Unknown fields (e.g. the old deposit_percent) are ignored. client_whatsapp / deposit_rule keep their
// current value when left out, so older clients that don't send them don't wipe them.
async function putSettings({ db, body: b, providerId, demo }) {
  const cur = await getProvider(db, providerId);
  const business = clean(b.business, 60), upi = clean(b.upi_id, 60);
  const slot = Number(b.slot_minutes), buf = Number(b.travel_buffer_minutes);
  const rule = b.deposit_rule === undefined ? cur.deposit_rule : b.deposit_rule;
  let wa = cur.client_whatsapp;
  if (b.client_whatsapp !== undefined) {
    const raw = clean(b.client_whatsapp, 20);
    wa = raw === '' ? '' : normPhone(raw, demo);
    if (wa === null) return error(400, 'WhatsApp number must be a valid 10-digit mobile number, or left empty.');
  }
  if (!business) return error(400, 'Business name is required.');
  if (upi && !isUpi(upi)) return error(400, 'UPI ID looks invalid.');
  if (!DEPOSIT_RULES.includes(rule)) return error(400, 'Deposit rule must be all, new_and_noshow or none.');
  if (![15, 30, 60].includes(slot)) return error(400, 'Slot size must be 15, 30 or 60 minutes.');
  if (!Number.isInteger(buf) || buf < 0 || buf > 180) return error(400, 'Travel buffer must be 0–180 minutes.');
  const hours = {};
  for (const d of DAYS) {
    const h = b.hours?.[d];
    if (!h) { hours[d] = null; continue; }
    if (!/^\d{2}:\d{2}$/.test(h.open) || !/^\d{2}:\d{2}$/.test(h.close) || hm(h.open) >= hm(h.close) || hm(h.close) > 24 * 60)
      return error(400, `Invalid hours for ${d}.`);
    hours[d] = { open: h.open, close: h.close };
  }
  await db.prepare(`UPDATE providers SET business=?, upi_id=?, slot_minutes=?, travel_buffer_minutes=?, home_visit=?, hours_json=?,
      client_whatsapp=?, deposit_rule=? WHERE id=?`)
    .bind(business, upi, slot, buf, b.home_visit ? 1 : 0, JSON.stringify(hours), wa, rule, providerId).run();
  return json(publicProvider(await getProvider(db, providerId)));
}

export default [
  ['PUT', '/api/settings', putSettings, { auth: true }],
];
