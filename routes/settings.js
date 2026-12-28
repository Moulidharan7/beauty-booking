// Owner settings. Owner: W2 (payments).
const express = require('express');
const db = require('../db');
const { DAYS, DEPOSIT_RULES } = require('../lib/config');
const { hm } = require('../lib/time');
const { clean, isUpi, normPhone } = require('../lib/validate');
const { auth } = require('../lib/auth');
const { getProvider, publicProvider } = require('../lib/providers');

const r = express.Router();

// Unknown fields (e.g. the old deposit_percent) are ignored. client_whatsapp / deposit_rule keep their
// current value when left out, so older clients that don't send them don't wipe them.
r.put('/settings', auth, (req, res) => {
  const b = req.body;
  const cur = getProvider(req.providerId);
  const business = clean(b.business, 60), upi = clean(b.upi_id, 60);
  const slot = Number(b.slot_minutes), buf = Number(b.travel_buffer_minutes);
  const rule = b.deposit_rule === undefined ? cur.deposit_rule : b.deposit_rule;
  let wa = cur.client_whatsapp;
  if (b.client_whatsapp !== undefined) {
    const raw = clean(b.client_whatsapp, 20);
    wa = raw === '' ? '' : normPhone(raw);
    if (wa === null) return res.status(400).json({ error: 'WhatsApp number must be a valid 10-digit mobile number, or left empty.' });
  }
  if (!business) return res.status(400).json({ error: 'Business name is required.' });
  if (upi && !isUpi(upi)) return res.status(400).json({ error: 'UPI ID looks invalid.' });
  if (!DEPOSIT_RULES.includes(rule)) return res.status(400).json({ error: 'Deposit rule must be all, new_and_noshow or none.' });
  if (![15, 30, 60].includes(slot)) return res.status(400).json({ error: 'Slot size must be 15, 30 or 60 minutes.' });
  if (!Number.isInteger(buf) || buf < 0 || buf > 180) return res.status(400).json({ error: 'Travel buffer must be 0–180 minutes.' });
  const hours = {};
  for (const d of DAYS) {
    const h = b.hours?.[d];
    if (!h) { hours[d] = null; continue; }
    if (!/^\d{2}:\d{2}$/.test(h.open) || !/^\d{2}:\d{2}$/.test(h.close) || hm(h.open) >= hm(h.close) || hm(h.close) > 24 * 60)
      return res.status(400).json({ error: `Invalid hours for ${d}.` });
    hours[d] = { open: h.open, close: h.close };
  }
  db.prepare(`UPDATE providers SET business=?, upi_id=?, slot_minutes=?, travel_buffer_minutes=?, home_visit=?, hours_json=?,
      client_whatsapp=?, deposit_rule=? WHERE id=?`)
    .run(business, upi, slot, buf, b.home_visit ? 1 : 0, JSON.stringify(hours), wa, rule, req.providerId);
  res.json(publicProvider(getProvider(req.providerId)));
});

module.exports = r;
