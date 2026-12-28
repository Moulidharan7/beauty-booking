// Turns a bookings row into the API shape the owner app uses (see docs/API.md "Booking object"). Owner: W1.
const { HOLD_MINUTES } = require('./config');
const { fmt, nowIST } = require('./time');

function holdExpired(r) {
  if (r.status !== 'pending' || !(r.deposit_amount > 0) || r.deposit_paid || r.payment_claimed_at) return false;
  // created_at is SQLite UTC 'YYYY-MM-DD HH:MM:SS'
  return Date.now() - Date.parse(r.created_at.replace(' ', 'T') + 'Z') > HOLD_MINUTES * 60000;
}

function bookingView(r, today = nowIST().date) {
  return {
    id: r.id, service_id: r.service_id, service_name: r.service_name, price: r.price,
    date: r.date, start: fmt(r.start_min), end: fmt(r.end_min), start_min: r.start_min, end_min: r.end_min,
    customer_name: r.customer_name, customer_phone: r.customer_phone, address: r.address, notes: r.notes,
    status: r.status, source: r.source,
    deposit_amount: r.deposit_amount, deposit_paid: !!r.deposit_paid,
    payment_claimed: !!r.payment_claimed_at, payment_claimed_at: r.payment_claimed_at, payment_ref: r.payment_ref,
    paid_in_full: !!r.paid_in_full,
    balance: r.paid_in_full ? 0 : r.price - (r.deposit_paid ? r.deposit_amount : 0),
    hold_expired: holdExpired(r),
    needs_update: r.date < today && (r.status === 'pending' || r.status === 'confirmed'),
    created_at: r.created_at,
    pay_token: r.client_token, // owner-only: builds the client's pay link /p/:id?t=<token>
  };
}

module.exports = { bookingView, holdExpired };
