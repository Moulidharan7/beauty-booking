// Owner settings. Owner: W2 (payments).
const express = require('express');
const db = require('../db');
const { DAYS } = require('../lib/config');
const { hm } = require('../lib/time');
const { clean, isUpi } = require('../lib/validate');
const { auth } = require('../lib/auth');
const { getProvider, publicProvider } = require('../lib/providers');

const r = express.Router();

// TODO(W2): drop deposit_percent; add client_whatsapp + deposit_rule (see docs/API.md).
r.put('/settings', auth, (req, res) => {
  const b = req.body;
  const business = clean(b.business, 60), upi = clean(b.upi_id, 60);
  const dep = Number(b.deposit_percent), slot = Number(b.slot_minutes), buf = Number(b.travel_buffer_minutes);
  if (!business) return res.status(400).json({ error: 'Business name is required.' });
  if (upi && !isUpi(upi)) return res.status(400).json({ error: 'UPI ID looks invalid.' });
  if (!Number.isInteger(dep) || dep < 0 || dep > 100) return res.status(400).json({ error: 'Deposit must be 0–100%.' });
  if (dep > 0 && !upi) return res.status(400).json({ error: 'Add your UPI ID to collect deposits, or set deposit to 0%.' });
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
  db.prepare(`UPDATE providers SET business=?, upi_id=?, deposit_percent=?, slot_minutes=?, travel_buffer_minutes=?, home_visit=?, hours_json=? WHERE id=?`)
    .run(business, upi, dep, slot, buf, b.home_visit ? 1 : 0, JSON.stringify(hours), req.providerId);
  res.json(publicProvider(getProvider(req.providerId)));
});

module.exports = r;
