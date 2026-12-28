// Shared constants. Owner: lead.
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DEFAULT_HOURS = {
  mon: { open: '10:00', close: '19:00' }, tue: { open: '10:00', close: '19:00' },
  wed: { open: '10:00', close: '19:00' }, thu: { open: '10:00', close: '19:00' },
  fri: { open: '10:00', close: '19:00' }, sat: { open: '10:00', close: '19:00' },
  sun: null,
};
const MAX_DAYS_AHEAD = 365;     // bridal bookings come months ahead
const LEAD_MINUTES = 60;        // clients can't book slots starting within the next hour
const HOLD_MINUTES = 60;        // unpaid-deposit link bookings release their slot after this long
const PAST_OPEN_DAYS = 60;      // how far back "needs update" bookings are listed
const DEPOSIT_RULES = ['all', 'new_and_noshow', 'none'];

module.exports = { DAYS, DEFAULT_HOURS, MAX_DAYS_AHEAD, LEAD_MINUTES, HOLD_MINUTES, PAST_OPEN_DAYS, DEPOSIT_RULES };
