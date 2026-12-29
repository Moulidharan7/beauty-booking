// Provider (owner) helpers + default services. Owner: W2 (payments).

// [name, price ₹, duration min, deposit ₹]. Deposits are per service (services.deposit).
export const DEFAULT_SERVICES = [
  ['Eyebrow threading', 50, 15, 0],
  ['Waxing (full arms)', 300, 30, 0],
  ['Facial', 800, 60, 0],
  ['Party makeup', 3000, 90, 1000],
  ['Bridal makeup', 15000, 480, 5000],
];

export const getProvider = (db, id) => db.prepare('SELECT * FROM providers WHERE id = ?').bind(id).first();
export const getProviderBySlug = (db, slug) => db.prepare('SELECT * FROM providers WHERE slug = ?').bind(String(slug)).first();

// Shape returned by GET /api/me and PUT /api/settings (see docs/API.md).
export const publicProvider = (p) => ({
  name: p.name, business: p.business, slug: p.slug, upi_id: p.upi_id,
  slot_minutes: p.slot_minutes, travel_buffer_minutes: p.travel_buffer_minutes, home_visit: !!p.home_visit,
  hours: JSON.parse(p.hours_json), phone: p.phone,
  client_whatsapp: p.client_whatsapp, deposit_rule: p.deposit_rule,
});

const slugBase = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'salon';

// First free slug: base, base-2, base-3, ... (one query instead of one per candidate).
// The base only has [a-z0-9-], so it needs no LIKE escaping.
export async function slugify(db, s) {
  const base = slugBase(s);
  const { results } = await db.prepare('SELECT slug FROM providers WHERE slug = ? OR slug LIKE ?').bind(base, `${base}-%`).all();
  const taken = new Set(results.map((r) => r.slug));
  let slug = base, i = 1;
  while (taken.has(slug)) slug = `${base}-${++i}`;
  return slug;
}
