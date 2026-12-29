// A small Cloudflare D1-compatible adapter over node:sqlite, for tests. Owner: lead.
// Every call is async and yields to the event loop first (like a real round trip to D1), so concurrent
// requests interleave between statements, exactly where real races happen. Each single statement, and
// each batch(), runs synchronously, matching D1's guarantee that they're atomic.
import { DatabaseSync } from 'node:sqlite';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const WRITE = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i;

// D1 accepts null, numbers, strings, booleans (stored as 1/0) and ArrayBuffers; it throws on undefined.
function toSqlite(v) {
  if (v === null || typeof v === 'number' || typeof v === 'string' || typeof v === 'bigint') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return new Uint8Array(v.buffer ?? v);
  throw new TypeError(`D1_TYPE_ERROR: Type '${v === undefined ? 'undefined' : typeof v}' not supported for value '${v}'`);
}

class Statement {
  constructor(db, sql, params = []) { this.db = db; this.sqlite = db.sqlite; this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.db, this.sql, params.map(toSqlite)); }

  // The round trip: yield to the event loop, and wait while a test holds statements like this one.
  async ready() {
    await tick();
    const pause = this.db.pauses.find((p) => p.re.test(this.sql));
    if (pause) { this.db.pauses.splice(this.db.pauses.indexOf(pause), 1); pause.arrived(); await pause.released; }
  }

  // Runs now (synchronously) and returns a D1Result: { success, results, meta: { changes, last_row_id } }
  execSync() {
    const stmt = this.sqlite.prepare(this.sql);
    if (stmt.columns().length) { // SELECT, or a write with RETURNING
      const results = stmt.all(...this.params).map((r) => ({ ...r }));
      const write = WRITE.test(this.sql);
      const last = write ? Number(this.sqlite.prepare('SELECT last_insert_rowid() AS id').get().id) : 0;
      return { success: true, results, meta: { changes: write ? results.length : 0, last_row_id: last, duration: 0 } };
    }
    const info = stmt.run(...this.params);
    return { success: true, results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid), duration: 0 } };
  }

  async first(column) {
    await this.ready();
    const row = this.execSync().results[0] ?? null;
    return column === undefined ? row : row ? row[column] : null;
  }
  async all() { await this.ready(); return this.execSync(); }
  async run() { await this.ready(); return this.execSync(); }
  async raw() { await this.ready(); return this.execSync().results.map((r) => Object.values(r)); }
}

// Returns { d1, sqlite }: `d1` is what the worker gets as env.DB; `sqlite` is the raw DatabaseSync, which
// tests use for direct synchronous setup and checks (db.prepare(...).get/run/all).
export function createD1(path = ':memory:') {
  const sqlite = new DatabaseSync(path);
  sqlite.exec('PRAGMA foreign_keys = ON');
  const state = { sqlite, pauses: [] };
  const d1 = {
    prepare: (sql) => new Statement(state, sql),
    // Test hook (not part of D1): the next single statement whose SQL matches `re` waits until release().
    // `arrived` resolves once it is waiting. Lets a test force the worst interleaving of two requests.
    pauseNext(re) {
      const p = { re };
      p.arrivedPromise = new Promise((r) => { p.arrived = r; });
      p.released = new Promise((r) => { p.release = r; });
      state.pauses.push(p);
      return { arrived: p.arrivedPromise, release: () => p.release() };
    },
    // All-or-nothing, like D1: one transaction, rolled back if any statement throws.
    async batch(statements) {
      await tick();
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((s) => s.execSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
    async exec(sql) {
      await tick();
      sqlite.exec(sql);
      return { count: sql.split(';').filter((s) => s.trim()).length, duration: 0 };
    },
  };
  return { d1, sqlite };
}
