// Script for /p/<id>?t=<token> (pay.html). Kept out of the HTML so the CSP can forbid inline scripts.
const id = location.pathname.split('/')[2] || '';
const token = new URLSearchParams(location.search).get('t') || '';
const app = $('#app');

async function init() {
  let b;
  try { b = await api('GET', `/api/public/bookings/${encodeURIComponent(id)}?t=${encodeURIComponent(token)}`); }
  catch (e) {
    if (e.status === 404) app.replaceChildren(h('h1', {}, 'Link not valid'), h('p', { class: 'mute' }, 'Please check the link you were sent, or ask for a new one.'));
    else if (e.status === 429) app.replaceChildren(h('h1', {}, 'Please wait a moment'), h('p', { class: 'mute' }, e.message), h('button', { onclick: init }, 'Try again'));
    else app.replaceChildren(h('h1', {}, 'Couldn’t load the page'), h('p', { class: 'mute' }, 'Please check your internet connection and try again.'), h('button', { onclick: init }, 'Try again'));
    return;
  }
  document.title = `Booking #${b.id} · ${b.business}`;
  draw(b);
}

function draw(b) {
  const when = `${prettyDate(b.date)} · ${prettyTime(b.start)}`;
  const kids = [h('h1', {}, b.business),
    h('div', { class: 'card' }, h('b', {}, b.service_name), h('div', {}, when), h('div', { class: 'mute' }, `Booking #${b.id} · ${rupee(b.price)}`))];

  if (b.status === 'cancelled') {
    kids.push(h('div', { class: 'card' }, h('p', { style: 'margin:0' }, h('b', {}, 'This booking was cancelled.'))),
      waBtn(b, 'Message on WhatsApp', `Hi, about Booking #${b.id} (${b.service_name}, ${when}).`));
  } else if (b.due === 'none') {
    kids.push(h('div', { class: 'card' }, h('p', { class: 'ok', style: 'margin:0' }, h('b', {}, 'Nothing to pay. See you soon!'))),
      waBtn(b, 'Send payment screenshot on WhatsApp', `Hi, about Booking #${b.id} (${b.service_name}, ${when}).`));
  } else {
    kids.push(payCard(b));
    if (b.due === 'deposit') kids.push(paidCard(b));
    kids.push(waBtn(b, 'Send payment screenshot on WhatsApp', `Hi, I've paid ${rupee(b.amount_due)} for Booking #${b.id} (${b.service_name}, ${when}).`));
  }
  app.replaceChildren(...kids.filter(Boolean));
}

function waBtn(b, label, msg) {
  if (!b.client_whatsapp) return null;
  return h('a', { class: 'btn wa wide', href: waLink(b.client_whatsapp, msg), target: '_blank', rel: 'noopener noreferrer' }, label);
}

function payCard(b) {
  const note = `Booking #${b.id}`;
  const what = b.due === 'deposit' ? 'Deposit to confirm your booking' : 'Balance due';
  const card = h('div', { class: 'card' }, h('div', { class: 'mute' }, what), h('div', { class: 'amount' }, rupee(b.amount_due)));
  if (b.due === 'balance' && b.deposit_paid && b.deposit_amount > 0) card.append(h('p', { class: 'mute', style: 'margin:4px 0 0' }, `${rupee(b.deposit_amount)} deposit received ✓`));
  if (!b.upi_id) {
    card.append(h('p', {}, `Please pay ${b.business} as agreed (cash or UPI).`));
    return card;
  }
  const copyMsg = h('span', { class: 'ok', 'aria-live': 'polite' });
  card.append(
    h('a', { class: 'btn wide', href: upiLink(b.upi_id, b.business, b.amount_due, note) }, `Pay ${rupee(b.amount_due)} with UPI app`),
    h('div', { class: 'upi' }, h('span', {}, 'UPI ID: ', h('b', {}, b.upi_id)),
      h('button', { class: 'ghost sm', onclick: async () => { copyMsg.textContent = (await copyText(b.upi_id)) ? 'Copied' : 'Copy failed – please type it'; } }, 'Copy UPI ID'), copyMsg),
    h('p', { class: 'mute', style: 'margin-bottom:0' }, `Note: "${note}"`));
  return card;
}

// Deposit only: "I've paid" (+ optional 4-digit ref) -> POST /api/public/bookings/:id/paid with the token.
function paidCard(b) {
  const card = h('div', { class: 'card' });
  if (b.payment_claimed) {
    card.append(h('p', { class: 'ok', style: 'margin:0' }, h('b', {}, 'Thanks! '), `${b.business} will confirm once the payment is checked.`));
    return card;
  }
  const ref = h('input', { inputmode: 'numeric', maxlength: '4', placeholder: 'e.g. 4821 (optional)', autocomplete: 'off' });
  const err = h('div', { class: 'err' });
  const btn = h('button', { class: 'wide' }, 'I’ve paid');
  btn.onclick = async () => {
    const r = ref.value.trim();
    err.textContent = '';
    if (r && !/^\d{4}$/.test(r)) { err.textContent = 'The reference should be exactly 4 digits, or leave it empty.'; return; }
    btn.disabled = true;
    try {
      await api('POST', `/api/public/bookings/${encodeURIComponent(b.id)}/paid`, { token, ...(r ? { ref: r } : {}) });
      draw({ ...b, payment_claimed: true });
    } catch (e) {
      btn.disabled = false;
      // 409 (cancelled / hold expired and slot taken) and 400 carry a message meant for the client: show it as-is.
      err.textContent = e.status === 409 || e.status === 400 ? e.message
        : 'Sorry, we couldn’t record that just now. Please try again in a moment' + (b.client_whatsapp ? ', or send your payment screenshot on WhatsApp.' : '.');
    }
  };
  card.append(h('h2', { style: 'margin-top:0' }, 'Paid already?'),
    h('label', {}, 'Last 4 digits of the UPI reference'), ref, err, btn);
  return card;
}
init();
