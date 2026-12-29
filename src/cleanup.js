// Daily cleanup for the cron trigger in wrangler.jsonc. Owner: lead.
import { RATE_LIMIT_KEEP_MS } from '../lib/rateLimit.js';
import { SESSION_DAYS } from '../lib/config.js';

// Drops expired sessions and rate-limit rows nobody can hit any more.
export async function cleanup(env, now = Date.now()) {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM sessions WHERE created_at <= datetime('now', '-${SESSION_DAYS} days')`),
    env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - RATE_LIMIT_KEEP_MS),
  ]);
}
