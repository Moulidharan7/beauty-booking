// SQLite schema + migrations. ALL schema changes live here. Owner: lead.
// Workers: if you need a schema change, ask the lead; don't edit this file.
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH || 'data.db';
const db = new DatabaseSync(DB_PATH);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  business TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  upi_id TEXT NOT NULL DEFAULT '',
  deposit_percent INTEGER NOT NULL DEFAULT 20,   -- legacy; replaced by services.deposit (W2)
  slot_minutes INTEGER NOT NULL DEFAULT 30,
  travel_buffer_minutes INTEGER NOT NULL DEFAULT 30,
  home_visit INTEGER NOT NULL DEFAULT 1,
  hours_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL,
  duration_minutes INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id),
  service_name TEXT NOT NULL,
  price INTEGER NOT NULL,
  date TEXT NOT NULL,            -- YYYY-MM-DD (IST)
  start_min INTEGER NOT NULL,    -- minutes from midnight
  end_min INTEGER NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  deposit_amount INTEGER NOT NULL DEFAULT 0,
  deposit_paid INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | confirmed | completed | cancelled | no_show
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bookings_day ON bookings(provider_id, date);

CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  date TEXT NOT NULL,            -- YYYY-MM-DD (IST)
  start_min INTEGER NOT NULL,    -- 0 for whole day
  end_min INTEGER NOT NULL,      -- 1440 for whole day
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_blocks_day ON blocks(provider_id, date);
`);

// Additive migrations: safe on existing data.db files (only adds missing columns).
function addColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn('providers', 'client_whatsapp', "TEXT NOT NULL DEFAULT ''");              // number clients message (screenshots etc.)
addColumn('providers', 'deposit_rule', "TEXT NOT NULL DEFAULT 'new_and_noshow'");   // all | new_and_noshow | none
addColumn('services', 'deposit', 'INTEGER NOT NULL DEFAULT 0');                     // fixed ₹ deposit, 0 = none
addColumn('bookings', 'source', "TEXT NOT NULL DEFAULT 'link'");                    // link | owner
addColumn('bookings', 'client_token', "TEXT NOT NULL DEFAULT ''");                  // secret given only to the booker
addColumn('bookings', 'payment_claimed_at', 'TEXT');                                // client tapped "I've paid"
addColumn('bookings', 'payment_ref', "TEXT NOT NULL DEFAULT ''");                   // optional last 4 of UPI ref
addColumn('bookings', 'paid_in_full', 'INTEGER NOT NULL DEFAULT 0');
// Every booking needs a client token for its pay page (/p/:id?t=...). Older owner-added rows have ''.
db.exec("UPDATE bookings SET client_token = lower(hex(randomblob(16))) WHERE client_token = ''");
db.exec('CREATE INDEX IF NOT EXISTS idx_bookings_phone ON bookings(provider_id, customer_phone)');

module.exports = db;
