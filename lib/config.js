// Shared constants. Owner: lead.
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DEFAULT_HOURS = {
  mon: { open: '10:00', close: '19:00' }, tue: { open: '10:00', close: '19:00' },
  wed: { open: '10:00', close: '19:00' }, thu: { open: '10:00', close: '19:00' },
  fri: { open: '10:00', close: '19:00' }, sat: { open: '10:00', close: '19:00' },
  sun: null,
};
export const MAX_DAYS_AHEAD = 365;     // bridal bookings come months ahead
export const LEAD_MINUTES = 60;        // clients can't book slots starting within the next hour
export const HOLD_MINUTES = 60;        // unpaid-deposit link bookings release their slot after this long
export const PAST_OPEN_DAYS = 60;      // how far back "needs update" bookings are listed
export const DEPOSIT_RULES = ['all', 'new_and_noshow', 'none'];

export const SESSION_DAYS = 30;        // sessions older than this are rejected and deleted
// PBKDF2-SHA256 rounds for new password hashes. Cloudflare's free plan allows ~10 ms CPU per request and
// Workers refuse more than 100000 rounds. Measured under `wrangler dev` (see README "Passwords").
// Stored hashes carry their own count, so changing this only affects new/reset passwords.
export const PBKDF2_ITERATIONS = 100000;
