-- Glowbook schema for Cloudflare D1 (SQLite). Fresh start: no data was carried over from data.db.
-- Apply with: npx wrangler d1 migrations apply glowbook-demo --local   (or --remote)
-- New schema changes go in a new numbered file (0002_...sql); never edit an applied migration.
-- D1 always enforces foreign keys.

CREATE TABLE providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  business TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,                         -- pbkdf2$<iterations>$<saltHex>$<hashHex>
  slug TEXT NOT NULL UNIQUE,
  upi_id TEXT NOT NULL DEFAULT '',
  deposit_percent INTEGER NOT NULL DEFAULT 20,         -- legacy, unused (replaced by services.deposit)
  slot_minutes INTEGER NOT NULL DEFAULT 30,
  travel_buffer_minutes INTEGER NOT NULL DEFAULT 30,
  home_visit INTEGER NOT NULL DEFAULT 1,
  hours_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  client_whatsapp TEXT NOT NULL DEFAULT '',            -- number clients message (screenshots etc.)
  deposit_rule TEXT NOT NULL DEFAULT 'new_and_noshow'  -- all | new_and_noshow | none
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))   -- sessions expire after 30 days (lib/config.js SESSION_DAYS)
);

CREATE TABLE services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL,
  duration_minutes INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  deposit INTEGER NOT NULL DEFAULT 0                   -- fixed ₹ deposit, 0 = none
);

CREATE TABLE bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id),
  service_name TEXT NOT NULL,
  price INTEGER NOT NULL,
  date TEXT NOT NULL,                                  -- YYYY-MM-DD (IST)
  start_min INTEGER NOT NULL,                          -- minutes from midnight
  end_min INTEGER NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  deposit_amount INTEGER NOT NULL DEFAULT 0,
  deposit_paid INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',              -- pending | confirmed | completed | cancelled | no_show
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  source TEXT NOT NULL DEFAULT 'link',                 -- link | owner
  -- secret for the client's pay page /p/:id?t=<token>. The routes always set one; the default means a row
  -- inserted by hand (seed, SQL console) still gets its own random token instead of ''.
  client_token TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  payment_claimed_at TEXT,                             -- client tapped "I've paid"
  payment_ref TEXT NOT NULL DEFAULT '',                -- optional last 4 of UPI ref
  paid_in_full INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_bookings_day ON bookings(provider_id, date);
CREATE INDEX idx_bookings_phone ON bookings(provider_id, customer_phone);

CREATE TABLE blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  date TEXT NOT NULL,                                  -- YYYY-MM-DD (IST)
  start_min INTEGER NOT NULL,                          -- 0 for whole day
  end_min INTEGER NOT NULL,                            -- 1440 for whole day
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_blocks_day ON blocks(provider_id, date);

-- Per-IP rate limits (lib/rateLimit.js). window_start is a Unix time in ms; the daily cron deletes old rows.
CREATE TABLE rate_limits (
  key TEXT NOT NULL,                                   -- <bucket>:<ip>
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
);
