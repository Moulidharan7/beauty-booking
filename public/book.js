// Script for /b/<slug> (book.html). Kept out of the HTML so the CSP can forbid inline scripts.
const slug = location.pathname.split('/')[2] || '';
const st = { biz: null, service: null, date: null, time: null };
const app = $('#app');
// Booking id + token survive a refresh (e.g. the browser reloads after coming back from the UPI app).
const KEY = 'bb_booking_' + slug;
const saved = {
  get() { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } },
  set(v) { try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch {} },
  clear() { try { sessionStorage.removeItem(KEY); } catch {} },
};

async function init() {
  try { st.biz = await api('GET', '/api/public/' + encodeURIComponent(slug)); }
  catch (e) {
    if (e.status === 404) app.replaceChildren(h('h1', {}, 'Page not found'), h('p', { class: 'mute' }, 'Please check the link you were given.'));
    else app.replaceChildren(h('h1', {}, 'Couldn’t load the page'), h('p', { class: 'mute' }, 'Please check your internet connection and try again.'), h('button', { onclick: () => location.reload() }, 'Try again'));
    return;
  }
  document.title = 'Book with ' + st.biz.business;
  st.date = st.biz.today;
  const b = saved.get();
  if (b && b.id && b.token) done(b); else draw();
}

// Deposit shown before booking, phrased by the owner's rule. null = don't mention a deposit.
function depositText(s) {
  const b = st.biz;
  if (!b.upi_id || !s.deposit || b.deposit_rule === 'none') return null;
  if (b.deposit_rule === 'all') return `${rupee(s.deposit)} deposit`;
  return `${rupee(s.deposit)} deposit for new clients`;
}
const mins = (m) => m < 60 ? `${m} min` : (m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);

function draw() {
  const b = st.biz;
  app.replaceChildren(h('h1', {}, b.business),
    h('p', { class: 'mute' }, b.home_visit ? 'Home visits & bridal' : 'Beauty & bridal', ' · Book in under a minute.'),
    h('h2', {}, '1. Choose a service'),
    ...b.services.map((s) => {
      const dep = depositText(s);
      return h('div', { class: 'svc' + (st.service?.id === s.id ? ' on' : ''), role: 'button', tabindex: '0', onclick: () => pick(s), onkeydown: (e) => { if (e.key === 'Enter') pick(s); } },
        h('div', {}, h('b', {}, s.name), h('div', { class: 'mute' }, mins(s.duration_minutes)), dep ? h('div', { class: 'dep' }, dep) : null),
        h('b', {}, rupee(s.price)));
    }),
    h('div', { id: 'when' }));
  if (st.service) loadSlots();
}
function pick(s) { st.service = s; st.time = null; draw(); $('#when')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

async function loadSlots() {
  const when = $('#when');
  if (!when) return;
  when.replaceChildren(h('h2', {}, '2. Pick a date and time'),
    h('input', { type: 'date', min: st.biz.today, max: st.biz.max_date, value: st.date, onchange: (e) => { st.date = e.target.value || st.biz.today; st.time = null; loadSlots(); } }),
    h('div', { id: 'slots', style: 'margin-top:12px' }, h('p', { class: 'mute' }, 'Checking availability…')));
  let slots = [];
  try { slots = (await api('GET', `/api/public/${encodeURIComponent(slug)}/slots?service=${st.service.id}&date=${st.date}`)).slots; }
  catch (e) { $('#slots').replaceChildren(h('p', { class: 'err' }, 'Couldn’t check availability. Please try again.')); return; }
  $('#slots').replaceChildren(slots.length
    ? h('div', { class: 'slots' }, ...slots.map((t) => h('button', { class: st.time === t ? 'on' : '', onclick: () => { st.time = t; loadSlots(); } }, prettyTime(t))))
    : h('p', { class: 'mute' }, 'No slots free on this day. Please try another date.'));
  if (st.time) showForm();
}

function showForm() {
  const b = st.biz, s = st.service, dep = depositText(s);
  const name = h('input', { autocomplete: 'name' }), phone = h('input', { inputmode: 'numeric', autocomplete: 'tel', placeholder: '10-digit mobile number' });
  const addr = h('textarea', { rows: 2, placeholder: 'House no., building, area' }), notes = h('input', { placeholder: 'Anything we should know? (optional)' });
  const err = h('div', { class: 'err' });
  // With 'new_and_noshow' we can't know before booking whether this client pays, so the button stays neutral.
  const btn = h('button', { class: 'wide' }, b.deposit_rule === 'all' && dep ? `Book & pay ${rupee(s.deposit)} deposit` : 'Book appointment');
  btn.onclick = async () => {
    err.textContent = ''; btn.disabled = true;
    try {
      const r = await api('POST', `/api/public/${encodeURIComponent(slug)}/book`, { service_id: s.id, date: st.date, time: st.time, name: name.value, phone: phone.value, address: addr.value, notes: notes.value });
      const booking = {
        id: r.id, token: r.token, deposit_amount: r.deposit_amount || 0, upi_id: r.upi_id || b.upi_id, upi_link: r.upi_link,
        hold_minutes: r.hold_minutes, client_whatsapp: r.client_whatsapp ?? b.client_whatsapp,
        service: s.name, date: st.date, time: st.time, name: name.value.trim(), claimed: false,
      };
      saved.set(booking);
      done(booking);
      window.scrollTo(0, 0);
    } catch (e) {
      err.textContent = e.status ? e.message : 'Couldn’t reach the booking server. Please check your internet and try again.';
      btn.disabled = false;
      if (e.status === 409) loadSlots();
    }
  };
  $('#slots').append(h('h2', {}, '3. Your details'), h('label', {}, 'Name'), name, h('label', {}, 'Mobile number'), phone,
    ...(b.home_visit ? [h('label', {}, 'Address for the home visit'), addr] : []), h('label', {}, 'Notes'), notes,
    h('p', { class: 'mute' }, `${s.name} · ${prettyDate(st.date)} at ${prettyTime(st.time)} · ${rupee(s.price)}` + (dep ? ` · ${dep} holds your slot` : '')), err, btn);
}

// Confirmation page. `bk` is what we keep in sessionStorage (see showForm).
function done(bk) {
  const b = st.biz;
  const when = `${prettyDate(bk.date)} · ${prettyTime(bk.time)}`;
  const kids = [h('h1', {}, bk.deposit_amount ? 'You’re almost booked ✓' : 'Booking request sent ✓'),
    h('div', { class: 'card' }, h('b', {}, bk.service), h('div', {}, when), h('div', { class: 'mute' }, 'Booking #' + bk.id))];

  if (bk.deposit_amount) {
    const note = 'Booking #' + bk.id;
    const pay = h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, `Pay ${rupee(bk.deposit_amount)} to confirm`));
    if (!bk.claimed && bk.hold_minutes) pay.append(h('p', { class: 'mute' }, `Your slot is held for ${bk.hold_minutes} minutes.`));
    const copyMsg = h('span', { class: 'ok', 'aria-live': 'polite' });
    pay.append(
      h('a', { class: 'btn wide', href: bk.upi_link || upiLink(bk.upi_id, b.business, bk.deposit_amount, note) }, 'Pay with UPI app'),
      h('div', { class: 'upi' }, h('span', {}, 'UPI ID: ', h('b', {}, bk.upi_id)),
        h('button', { class: 'ghost sm', onclick: async () => { copyMsg.textContent = (await copyText(bk.upi_id)) ? 'Copied' : 'Copy failed – please type it'; } }, 'Copy UPI ID'), copyMsg),
      h('p', { class: 'mute' }, `Note: "${note}"`));
    kids.push(pay, paidCard(bk));
  } else {
    kids.push(h('div', { class: 'card' }, h('p', { style: 'margin:0' }, `${b.business} will confirm your booking shortly.`)));
  }
  kids.push(h('p', {}, h('button', { class: 'ghost sm', onclick: () => { saved.clear(); st.service = null; st.time = null; draw(); window.scrollTo(0, 0); } }, 'Book another appointment')));
  app.replaceChildren(...kids);
}

// "I've paid" (+ optional 4-digit ref), then the WhatsApp screenshot link.
function paidCard(bk) {
  const card = h('div', { class: 'card' });
  const wa = () => {
    if (!bk.client_whatsapp) return null;
    const msg = `Hi, I've paid ${rupee(bk.deposit_amount)} for Booking #${bk.id} (${bk.service}, ${prettyDate(bk.date)} ${prettyTime(bk.time)}). – ${bk.name}`;
    return h('a', { class: 'btn wa wide', href: waLink(bk.client_whatsapp, msg), target: '_blank', rel: 'noopener' }, 'Send payment screenshot on WhatsApp');
  };
  if (bk.claimed) {
    card.append(h('p', { class: 'ok', style: 'margin-top:0' }, h('b', {}, 'Thanks! '), `${st.biz.business} will confirm your booking once the payment is checked.`), wa());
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
      await api('POST', `/api/public/bookings/${encodeURIComponent(bk.id)}/paid`, { token: bk.token, ...(r ? { ref: r } : {}) });
      bk.claimed = true; saved.set(bk); done(bk);
    } catch (e) {
      btn.disabled = false;
      err.replaceChildren('Sorry, we couldn’t record that just now. Please try again in a moment' + (bk.client_whatsapp ? ', or send your payment screenshot on WhatsApp.' : '.'));
      if (bk.client_whatsapp && !card.querySelector('.wa')) card.append(wa());
    }
  };
  card.append(h('h2', { style: 'margin-top:0' }, 'Paid already?'),
    h('label', {}, 'Last 4 digits of the UPI reference'), ref, err, btn);
  return card;
}
init();
