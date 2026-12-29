// Per-IP rate limits stored in D1 (Workers share no memory between requests or isolates). Owner: lead.
// Sliding-window estimate: this window's count + the previous window's count, weighted by how much of the
// previous window still falls inside the last `windowMs`. At most two rows per key; the daily cron deletes old ones.
// Returns true if the request may go ahead.
export async function allowRequest(db, bucket, ip, max, windowMs, now = Date.now()) {
  const key = `${bucket}:${ip}`;
  const win = Math.floor(now / windowMs) * windowMs;
  const [cur, prev] = await db.batch([
    db.prepare(`INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
      ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1 RETURNING count`).bind(key, win),
    db.prepare('SELECT count FROM rate_limits WHERE key = ? AND window_start = ?').bind(key, win - windowMs),
  ]);
  const count = cur.results[0].count, before = prev.results[0]?.count || 0;
  return count + before * (1 - (now - win) / windowMs) <= max;
}

// Rows older than this can't affect any limit (every window is at most a minute).
export const RATE_LIMIT_KEEP_MS = 86400000;
