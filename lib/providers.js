// Provider (owner) helpers + default services. Owner: W2 (payments).
const db = require('../db');

// [name, price ₹, duration min, deposit ₹]. W2 switches deposits to this per-service value.
const DEFAULT_SERVICES = [
  ['Eyebrow threading', 50, 15, 0],
  ['Waxing (full arms)', 300, 30, 0],
  ['Facial', 800, 60, 0],
  ['Party makeup', 3000, 90, 1000],
  ['Bridal makeup', 15000, 480, 5000],
];

const getProvider = (id) => db.prepare('SELECT * FROM providers WHERE id = ?').get(id);
const getProviderBySlug = (slug) => db.prepare('SELECT * FROM providers WHERE slug = ?').get(slug);

// Shape returned by GET /api/me and PUT /api/settings (see docs/API.md).
const publicProvider = (p) => ({
  name: p.name, business: p.business, slug: p.slug, upi_id: p.upi_id,
  deposit_percent: p.deposit_percent, // TODO(W2): remove once deposits are per-service
  slot_minutes: p.slot_minutes, travel_buffer_minutes: p.travel_buffer_minutes, home_visit: !!p.home_visit,
  hours: JSON.parse(p.hours_json), phone: p.phone,
  client_whatsapp: p.client_whatsapp, deposit_rule: p.deposit_rule,
});

function slugify(s) {
  const base = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'salon';
  let slug = base, i = 1;
  while (db.prepare('SELECT 1 FROM providers WHERE slug = ?').get(slug)) slug = `${base}-${++i}`;
  return slug;
}

module.exports = { DEFAULT_SERVICES, getProvider, getProviderBySlug, publicProvider, slugify };
