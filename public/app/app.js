// Owner app (PWA) at /app/. Plain JS, no framework, no build step.
// Uses h(), rupee(), prettyDate(), prettyTime(), waLink(), $() from /common.js.
// All user data is rendered via h()/textContent, never innerHTML.
'use strict';

const TZ = 'Asia/Kolkata';
const DAYS = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']];
const STATUS = { pending: 'Pending', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };
const RULES = [['new_and_noshow', 'New clients & past no-shows'], ['all', 'Everyone'], ['none', 'Nobody']];
const TABS = [['today', 'Today', '☀️'], ['calendar', 'Calendar', '📅'], ['clients', 'Clients', '👥'], ['more', 'More', '☰']];

const S = { me: null, tab: 'today', calFrom: null };
let deferredPrompt = null;
let renderSeq = 0;
let ui = null; // { scroll, title, sub } once logged in

// ---------- small helpers ----------
function todayIST() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
function addDays(d, n) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
const isOpen = (b) => b.status === 'pending' || b.status === 'confirmed';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const timeRange = (b) => `${prettyTime(b.start)} – ${prettyTime(b.end)}`;
const bookingLink = () => `${location.origin}/b/${S.me.slug}`;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function normPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}
function upiLink(amount, note) {
  return `upi://pay?pa=${encodeURIComponent(S.me.upi_id)}&pn=${encodeURIComponent(S.me.business)}&am=${amount}&cu=INR&tn=${encodeURIComponent(note)}`;
}
// Client pay page (https, so WhatsApp makes it tappable; upi:// links usually aren't). The upi:// link
// is only a fallback for a booking without a token, which shouldn't happen after the db.js backfill.
function payLink(b, amount, note) {
  return b.pay_token ? `${location.origin}/p/${b.id}?t=${b.pay_token}` : upiLink(amount, note);
}
function spinner() { return h('div', { class: 'spinner', 'aria-label': 'Loading' }); }
function field(label, input, hint) { return [h('label', {}, label), input, hint && h('div', { class: 'mute small', style: 'margin-top:4px' }, hint)]; }

let toastTimer;
// action = { label, run }: adds a button (e.g. Undo) and keeps the toast up longer.
function toast(msg, action) {
  const t = $('#toast');
  const hide = () => t.classList.remove('show', 'act');
  t.replaceChildren(msg);
  if (action) t.append(h('button', { class: 'toast-btn', onclick: () => { hide(); action.run(); } }, action.label));
  t.classList.toggle('act', !!action); t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(hide, action ? 6000 : 2600);
}

async function copyText(text, btn) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { prompt('Copy this', text); }
  if (btn) { const old = btn.textContent; btn.textContent = 'Copied ✓'; setTimeout(() => (btn.textContent = old), 1500); }
}

// API wrapper: like common.js api(), but tells "offline" apart, keeps the error body (409 clash),
// and sends you back to the welcome screen on 401.
async function req(method, url, body) {
  let r;
  try {
    r = await fetch(url, { method, credentials: 'same-origin', cache: 'no-store',
      headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch {
    const e = new Error('No internet. Check your connection and try again.'); e.offline = true; throw e;
  }
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const msg = (j && j.error) || (r.status === 404 ? "This isn't available yet. Please try again later." : 'Something went wrong. Please try again.');
    const e = new Error(msg); e.status = r.status; e.body = j || {};
    if (r.status === 401 && S.me) { S.me = null; clearLayers(); renderWelcome('login'); toast('Please log in again.'); }
    throw e;
  }
  return j || {};
}

// ---------- overlays (pages, sheets, dialogs) with Android back-button support ----------
const stack = [];
function pushLayer(el, onClose) {
  stack.push({ el, onClose });
  $('#layer').append(el);
  history.pushState({ layer: stack.length }, '');
}
function replaceLayer(el, onClose) { // swap the top layer without touching history (e.g. sheet -> page)
  const top = stack.pop();
  if (!top) return pushLayer(el, onClose);
  top.el.remove();
  stack.push({ el, onClose });
  $('#layer').append(el);
}
function closeLayer() { if (stack.length) history.back(); }
function clearLayers() { while (stack.length) stack.pop().el.remove(); }
window.addEventListener('popstate', () => {
  const top = stack.pop();
  if (!top) return;
  top.el.remove();
  if (top.onClose) top.onClose();
});

function sheet(...kids) {
  const box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, ...kids);
  return h('div', { class: 'shade', onclick: (e) => { if (e.target === e.currentTarget) closeLayer(); } }, box);
}

// Yes/no dialog. Resolves true/false. `no: null` shows only the yes button.
function ask({ title, text, yes = 'OK', no = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const el = sheet(
      h('h2', {}, title), text && h('p', {}, text),
      h('div', { class: 'acts' },
        no && h('button', { class: 'plain', onclick: () => closeLayer() }, no),
        h('button', { class: danger ? 'danger' : '', onclick: () => { result = true; closeLayer(); } }, yes)));
    pushLayer(el, () => resolve(result));
  });
}
const tellError = (e) => ask({ title: "Couldn't do that", text: e.message, no: null });

// Full-screen page with a back arrow.
function page(title, body, ...actions) {
  return h('div', { class: 'page' },
    h('div', { class: 'top' },
      h('button', { class: 'icon', 'aria-label': 'Back', onclick: () => closeLayer() }, '←'),
      h('div', { class: 't' }, h('h1', {}, title)), ...actions),
    h('div', { class: 'scroll' }, body));
}

// ---------- install (Android prompt / iOS steps) ----------
let promptWaiters = []; // resolvers waiting for beforeinstallprompt (see waitForPrompt)
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferredPrompt = e;
  promptWaiters.slice().forEach((done) => done(true));
  updateInstall();
  if (inst && inst.mode === 'manual') drawInstall(); // the one-tap button can come back
});
window.addEventListener('appinstalled', () => {
  deferredPrompt = null; updateInstall();
  if (inst) setInstall('done'); else toast('App installed');
});

function installCard() {
  if (isStandalone()) return null;
  if (deferredPrompt) {
    return h('div', { class: 'card' },
      h('h2', {}, 'Install the app'),
      h('p', { class: 'mute' }, 'Put it on your home screen. It opens full-screen, like any app.'),
      h('button', { class: 'wide', onclick: async () => {
        const p = deferredPrompt; deferredPrompt = null;
        p.prompt();
        try { await p.userChoice; } catch {}
        updateInstall();
      } }, '⬇ Install app'));
  }
  if (isIOS()) {
    return h('div', { class: 'card' },
      h('h2', {}, 'Install on iPhone'),
      h('ol', { class: 'steps' },
        h('li', {}, 'Open this page in Safari.'),
        h('li', {}, 'Tap the Share button (square with an arrow ↑).'),
        h('li', {}, 'Scroll down and tap “Add to Home Screen”.'),
        h('li', {}, 'Tap “Add”. The app icon appears on your home screen.')));
  }
  return h('div', { class: 'card' },
    h('h2', {}, 'Install the app'),
    h('p', { class: 'mute' }, 'In Chrome, open the menu (⋮) and tap “Install app” or “Add to Home screen”.'));
}
function updateInstall() {
  document.querySelectorAll('.install-slot').forEach((s) => s.replaceChildren(installCard() || ''));
}

// ---------- install screen: the first thing a logged-out visitor sees in a browser ----------
// Goal: "tap once -> app installed". Android/Chrome: the button opens Chrome's own install dialog.
// iPhone: there is no install API, so the button shows two illustrated steps (Share -> Add to Home Screen).
// Skipped when running installed, and for the rest of the tab session after "Continue in browser".
const SKIP_INSTALL = 'glowbook-browser';
let inst = null; // { box, mode } while the install screen is showing
const inAppBrowser = () => /FBAN|FBAV|Instagram|Line\/|; wv\)/i.test(navigator.userAgent);
function skipInstall(set) {
  try { if (set) sessionStorage.setItem(SKIP_INSTALL, '1'); return !!sessionStorage.getItem(SKIP_INSTALL); }
  catch { return !!set; }
}

// Static SVG icon (no user data). h() makes HTML elements, so SVG needs createElementNS.
function svgIcon(...paths) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
}
const shareIcon = () => svgIcon('M8 9H6v11h12V9h-2', 'M12 3v12', 'M8 7l4-4 4 4');
const addHomeIcon = () => svgIcon('M8 4h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z', 'M12 8v8', 'M8 12h8');

function renderInstall() {
  ui = null;
  const box = h('div', { class: 'inst-body' });
  inst = { box, mode: 'start' };
  $('#root').replaceChildren(h('div', { class: 'install' },
    h('div', { class: 'inst-hero' },
      h('img', { src: '/app/icons/icon-192.png', alt: '' }),
      h('div', {}, h('h1', {}, 'Glowbook'), h('p', {}, 'Bookings & UPI advances for beauticians'))),
    box,
    h('button', { class: 'linkish', onclick: () => { skipInstall(true); renderWelcome('login'); } }, 'Continue in browser instead')));
  drawInstall();
}
function setInstall(mode) { if (inst) { inst.mode = mode; drawInstall(); } }
function drawInstall() {
  const views = { start: instStart, waiting: instWaiting, manual: instManual, ios: instIOS, done: instDone };
  inst.box.replaceChildren(...[views[inst.mode]()].flat().filter(Boolean));
  const screen = inst.box.parentNode;
  if (screen) { screen.classList.toggle('steps-on', inst.mode === 'manual' || inst.mode === 'ios'); screen.scrollTop = 0; }
}

const installBtn = () => h('button', { class: 'inst-btn', onclick: installClick }, 'Install Glowbook');
function instStart() {
  return [installBtn(), h('p', { class: 'mute' }, `Takes a few seconds. No ${isIOS() ? 'App' : 'Play'} Store needed.`)];
}
function instWaiting() {
  return [spinner(), h('p', { class: 'mute' }, 'Getting ready…')];
}

async function installClick() {
  if (isIOS()) { setInstall('ios'); return; }
  if (deferredPrompt) { runPrompt(); return; }
  // Chrome fires beforeinstallprompt a moment after the page (and service worker) load. Wait briefly:
  // a prompt that arrives within ~2.5 s can still use this tap (Chrome allows ~5 s of user activation).
  setInstall('waiting');
  const got = await waitForPrompt(2500);
  if (!inst || inst.mode !== 'waiting') return;
  if (got) runPrompt(); else setInstall('manual');
}
function waitForPrompt(ms) {
  return new Promise((resolve) => {
    const done = (v) => { clearTimeout(t); promptWaiters = promptWaiters.filter((f) => f !== done); resolve(v); };
    const t = setTimeout(() => done(false), ms);
    promptWaiters.push(done);
  });
}
async function runPrompt() {
  const p = deferredPrompt; deferredPrompt = null;
  try { await p.prompt(); }
  catch { deferredPrompt = p; setInstall('start'); return; } // e.g. the tap's activation ran out: tap again
  let outcome;
  try { ({ outcome } = await p.userChoice); } catch {}
  if (!inst) return;
  // 'accepted': Chrome is installing. appinstalled usually follows; show the result now either way.
  setInstall(outcome === 'accepted' ? 'done' : 'start');
}

// One numbered step card: title, optional hint, and an illustration.
function instStep(n, title, hint, art) {
  return h('li', {}, h('div', { class: 'ist-head' }, h('span', { class: 'ist-n' }, String(n)), h('b', {}, title)),
    hint && h('div', { class: 'mute small ist-hint' }, hint), art);
}
const openInFirst = (browser) => inAppBrowser() && h('div', { class: 'card warn small' },
  `This link opened inside another app. First tap ⋮ or ⋯ and choose “Open in ${browser}”.`);

function instManual() {
  const chromeBar = h('div', { class: 'mock' }, h('div', { class: 'mock-bar' },
    h('span', { class: 'mock-url' }, '🔒 ' + location.host), h('span', { class: 'mock-hit' }, '⋮')));
  const chromeMenu = h('div', { class: 'mock' }, h('div', { class: 'mock-menu' },
    h('div', {}, 'New tab'), h('div', {}, 'Bookmarks'),
    h('div', { class: 'on' }, '⬇ Install app'), h('div', {}, 'Settings')));
  return [
    deferredPrompt && installBtn(),
    openInFirst('Chrome'),
    h('ol', { class: 'isteps' },
      instStep(1, 'Tap ⋮ at the top right of Chrome', null, chromeBar),
      instStep(2, 'Tap “Install app”', 'Or “Add to Home screen”, then “Install”.', chromeMenu)),
    h('p', { class: 'mute small' }, 'Already installed? Open Glowbook from your home screen.'),
  ];
}

function instIOS() {
  const safariBar = h('div', { class: 'mock' }, h('div', { class: 'mock-bar ios' },
    h('span', { class: 'mock-dim' }, '‹'), h('span', { class: 'mock-dim' }, '›'),
    h('span', { class: 'mock-hit blue' }, shareIcon()), h('span', { class: 'mock-dim' }, '▢'), h('span', { class: 'mock-dim' }, '⧉')));
  const shareSheet = h('div', { class: 'mock' }, h('div', { class: 'mock-menu ios' },
    h('div', {}, 'Copy'), h('div', {}, 'Add to Reading List'),
    h('div', { class: 'on' }, h('span', { class: 'grow' }, 'Add to Home Screen'), addHomeIcon())));
  return [
    openInFirst('Safari'),
    h('ol', { class: 'isteps' },
      instStep(1, h('span', {}, 'Tap the Share button ', h('span', { class: 'inline-ico' }, shareIcon())),
        'At the bottom of Safari. On newer iPhones tap ••• first.', safariBar),
      instStep(2, 'Tap “Add to Home Screen”, then “Add”', 'Scroll down the list if you don’t see it.', shareSheet)),
  ];
}

function instDone() {
  return [h('div', { class: 'inst-done', 'aria-hidden': 'true' }, '✓'),
    h('h2', {}, 'Installed ✓'),
    h('p', {}, 'Open Glowbook from your home screen.'),
    h('p', { class: 'mute small' }, 'The icon can take a few seconds to appear.')];
}

// ---------- welcome: log in / create account ----------
function renderWelcome(mode) {
  ui = null; inst = null;
  const formBox = h('div');
  const seg = h('div', { class: 'seg' });
  const show = (m) => {
    seg.replaceChildren(
      h('button', { type: 'button', class: m === 'login' ? 'on' : '', onclick: () => show('login') }, 'Log in'),
      h('button', { type: 'button', class: m === 'signup' ? 'on' : '', onclick: () => show('signup') }, 'Create account'));
    formBox.replaceChildren(m === 'login' ? loginForm() : signupForm());
  };
  $('#root').replaceChildren(h('div', { class: 'welcome' },
    h('div', { class: 'hero' },
      h('img', { src: '/app/icons/icon-192.png', alt: '' }),
      h('h1', {}, 'Glowbook'),
      h('p', { class: 'mute' }, 'Bookings, deposits and clients, all in one place.')),
    h('div', { class: 'install-slot' }),
    seg, formBox));
  updateInstall();
  show(mode || 'login');
}

function authForm(fields, submitLabel, url, toBody) {
  const err = h('div', { class: 'err' });
  const btn = h('button', { type: 'submit', class: 'wide' }, submitLabel);
  const form = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    btn.disabled = true;
    try { await req('POST', url, toBody()); await boot(); }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  } }, ...fields, err, btn);
  return form;
}
function loginForm() {
  const phone = h('input', { type: 'tel', inputmode: 'numeric', autocomplete: 'tel', required: true, placeholder: '98765 43210' });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  return authForm([...field('Mobile number', phone), ...field('Password', pw)], 'Log in', '/api/login',
    () => ({ phone: normPhone(phone.value), password: pw.value }));
}
function signupForm() {
  const name = h('input', { autocomplete: 'name', required: true, placeholder: 'e.g. Lakshmi' });
  const biz = h('input', { autocomplete: 'organization', required: true, placeholder: 'e.g. Bridal Glow' });
  const phone = h('input', { type: 'tel', inputmode: 'numeric', autocomplete: 'tel', required: true, placeholder: '98765 43210' });
  const pw = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
  const upi = h('input', { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'name@okhdfcbank' });
  return authForm([
    ...field('Your name', name), ...field('Business name', biz), ...field('Mobile number', phone),
    ...field('Password', pw, 'At least 8 characters.'),
    ...field('UPI ID (optional)', upi, 'Clients pay deposits straight to this UPI ID. You can add it later.'),
  ], 'Create account', '/api/signup',
  () => ({ name: name.value.trim(), business: biz.value.trim(), phone: normPhone(phone.value), password: pw.value, upi_id: upi.value.trim() }));
}

// ---------- logged-in shell ----------
function renderShell() {
  const title = h('h1', {}, S.me.business);
  const sub = h('div', { class: 'sub' });
  const scroll = h('main', { class: 'scroll' });
  const tabs = h('nav', { class: 'tabs' });
  ui = { title, sub, scroll, tabs };
  $('#root').replaceChildren(h('div', { class: 'app' },
    h('header', { class: 'top' },
      h('div', { class: 't' }, title, sub),
      h('button', { class: 'icon', 'aria-label': 'Refresh', onclick: () => renderTab(true) }, '↻')),
    scroll,
    h('button', { class: 'fab', 'aria-label': 'Add booking or block time', onclick: openPlusSheet }, '＋'),
    tabs));
  renderTab();
}

function drawTabs() {
  ui.tabs.replaceChildren(...TABS.map(([k, label, icon]) => h('button', {
    class: k === S.tab ? 'on' : '', 'aria-current': k === S.tab ? 'page' : false,
    onclick: () => { if (S.tab === k) { ui.scroll.scrollTop = 0; } S.tab = k; renderTab(); },
  }, h('span', { class: 'i', 'aria-hidden': 'true' }, icon), label)));
}

// keep=true: refresh in place, keeping the scroll position.
async function renderTab(keep) {
  if (!ui) return;
  drawTabs();
  const seq = ++renderSeq;
  const sc = ui.scroll, y = keep ? sc.scrollTop : 0;
  if (!keep) { sc.replaceChildren(spinner()); sc.scrollTop = 0; }
  ui.sub.textContent = { today: prettyDate(todayIST()), calendar: 'Calendar', clients: 'Clients', more: 'Settings' }[S.tab];
  let node;
  try { node = await ({ today: viewToday, calendar: viewCalendar, clients: viewClients, more: viewMore })[S.tab](); }
  catch (e) {
    if (e.status === 401) return;
    node = e.offline ? offlineBox() : h('div', { class: 'card' }, h('p', { class: 'err' }, e.message),
      h('button', { class: 'ghost wide', onclick: () => renderTab() }, 'Try again'));
  }
  if (seq !== renderSeq || !ui) return; // a newer render started meanwhile
  sc.replaceChildren(node);
  if (keep) sc.scrollTop = y;
}
const refresh = () => renderTab(true);

function offlineBox() {
  return h('div', { class: 'empty' },
    h('div', { style: 'font-size:44px', 'aria-hidden': 'true' }, '📶'),
    h('h2', {}, 'No internet'),
    h('p', {}, "Your bookings will load when you're back online."),
    h('button', { onclick: () => renderTab() }, 'Try again'));
}

// ---------- booking card + actions ----------
// PATCH a booking. On a 409 clash, offers "Save anyway". After a change, the toast offers Undo, which
// PATCHes back the previous status / deposit_paid / paid_in_full (itself without another Undo).
async function patchBooking(b, body, btn, { undo = true } = {}) {
  if (btn) btn.disabled = true;
  const send = (extra) => req('PATCH', '/api/bookings/' + b.id, { ...body, ...extra });
  const prev = { status: b.status, deposit_paid: b.deposit_paid, paid_in_full: b.paid_in_full };
  const saved = () => {
    if (undo) toast('Saved ✓', { label: 'Undo', run: () => patchBooking({ ...b, ...body }, prev, null, { undo: false }) });
    else toast('Undone ✓');
    refresh();
  };
  try { await send(); if (btn) btn.disabled = false; saved(); return; }
  catch (e) {
    if (btn) btn.disabled = false;
    if (e.status === 401) return;
    if (e.status !== 409) { tellError(e); return; }
    const ok = await ask({ title: 'Time clash', text: e.message + '. Save anyway?', yes: 'Save anyway', no: 'Go back' });
    if (!ok) return;
    try { await send({ force: true }); saved(); } catch (e2) { if (e2.status !== 401) tellError(e2); }
  }
}

function remindMsg(b) {
  return `Hi ${b.customer_name}, a reminder of your ${b.service_name} appointment on ${prettyDate(b.date)} at ${prettyTime(b.start)}. Please reply here if you need to reschedule. – ${S.me.business}`;
}
function confirmMsg(b) {
  let m = `Hi ${b.customer_name}, your ${b.service_name} is booked for ${prettyDate(b.date)} at ${prettyTime(b.start)}.`;
  if (b.address) m += ` Address: ${b.address}.`;
  if (b.deposit_amount > 0 && !b.deposit_paid && S.me.upi_id) {
    m += ` Please pay the ${rupee(b.deposit_amount)} deposit to confirm: ${payLink(b, b.deposit_amount, `Booking #${b.id}`)} (or UPI ID: ${S.me.upi_id}, note "Booking #${b.id}").`;
  }
  return m + ` See you then! – ${S.me.business}`;
}
function balanceMsg(b) {
  return `Hi ${b.customer_name}, the balance for your ${b.service_name} on ${prettyDate(b.date)} is ${rupee(b.balance)}. ` +
    `Pay by UPI: ${payLink(b, b.balance, `Booking #${b.id} balance`)} (or UPI ID: ${S.me.upi_id}). Thank you! – ${S.me.business}`;
}
// Before the appointment day: ask for the whole balance up front (same /p/ pay page).
function advanceMsg(b) {
  return `Hi ${b.customer_name}, to confirm your ${b.service_name} on ${prettyDate(b.date)} you can pay ${rupee(b.balance)} in advance here: ` +
    `${payLink(b, b.balance, `Booking #${b.id}`)} (UPI ID: ${S.me.upi_id}). Thank you! – ${S.me.business}`;
}
function rebookMsg(name) {
  return `Hi ${name}, it's been a while! Would you like to book your next appointment? ${bookingLink()} – ${S.me.business}`;
}

function waBtn(label, phone, text, cls = 'ghost') {
  return h('a', { class: 'btn ' + cls, href: waLink(phone, text), target: '_blank', rel: 'noopener' }, label);
}

// One line that always says where the money stands. Amounts are the server's (b.balance), never recomputed.
function payStatus(b) {
  if (b.paid_in_full) return h('div', { class: 'line ok' }, h('b', {}, `✓ Paid in full ${rupee(b.price)}`));
  if (b.deposit_amount > 0 && b.deposit_paid) return h('div', { class: 'line' }, h('b', {}, `Deposit ${rupee(b.deposit_amount)} received – balance ${rupee(b.balance)}`));
  return h('div', { class: 'line' }, h('b', {}, 'Not paid yet'), b.deposit_amount > 0 ? ` · ${rupee(b.deposit_amount)} deposit asked` : null);
}

function bookingCard(b, opts = {}) {
  const open = isOpen(b);
  const claimed = b.payment_claimed && !b.deposit_paid && open;
  const depositDue = b.deposit_amount > 0 && !b.deposit_paid && open;
  const collectable = b.balance > 0 && !b.paid_in_full && (open || b.status === 'completed');
  const dayCome = b.date <= todayIST(); // done / no-show only on or after the appointment day
  // Before the day the owner can take the money in advance. Not while a deposit is still outstanding: the
  // pay page would ask for the deposit, and a pending booking whose deposit isn't marked loses its hold
  // even if paid_in_full is set. "Mark deposit received" comes first there.
  const advance = open && !dayCome && collectable && !depositDue;
  const act = (label, body, cls = '', confirmText, yes = label) => h('button', { class: cls, onclick: async (e) => {
    const btn = e.currentTarget;
    if (confirmText && !(await ask({ title: confirmText, yes, no: 'Go back', danger: cls === 'plain' }))) return;
    patchBooking(b, body, btn);
  } }, label);

  const tags = [];
  if (claimed) tags.push(h('div', { class: 'tag ok' }, `Client says paid ${rupee(b.deposit_amount)}` + (b.payment_ref ? ` · ref …${b.payment_ref}` : '')));
  if (b.hold_expired) tags.push(h('div', { class: 'tag bad' }, 'Hold expired · slot released'));
  if (b.needs_update) tags.push(h('div', { class: 'tag' }, 'Needs update: was it done?'));
  tags.push(payStatus(b));

  // The client says she sent the deposit but it isn't marked yet: a balance link now would ask for the
  // full price on top of it. Point the owner at checking the deposit first.
  const checkDeposit = () => h('button', { class: 'ghost', onclick: () => ask({
    title: `Check the ${rupee(b.deposit_amount)} deposit first`,
    text: `${b.customer_name} says the ${rupee(b.deposit_amount)} deposit is paid. Check your UPI app, then tap 'Mark deposit received' — the balance will then be ${rupee(b.price - b.deposit_amount)}.`,
    no: null }) }, `Check the ${rupee(b.deposit_amount)} deposit first`);
  const balanceBtn = () => {
    if (b.payment_claimed && !b.deposit_paid) return checkDeposit();
    if (!dayCome && !advance) return null;
    const label = dayCome ? '💬 Send balance link' : '💬 Request advance payment';
    return S.me.upi_id
      ? waBtn(label, b.customer_phone, dayCome ? balanceMsg(b) : advanceMsg(b))
      : h('button', { class: 'ghost', onclick: () => ask({ title: 'Add your UPI ID', text: 'Add your UPI ID in More → Business settings to send payment links.', no: null }) }, label);
  };

  const primary = [
    depositDue && act('Mark deposit received', { deposit_paid: true }, claimed ? 'okb' : ''),
    open && b.status === 'pending' && !(b.deposit_amount > 0) && act('Confirm', { status: 'confirmed' }),
    // On/after the day "Done & paid" records the payment, so "Record payment" is only shown before it.
    advance && act('Record payment', { paid_in_full: true }, 'ghost',
      `Record ${rupee(b.balance)} received for ${b.service_name}?`, 'Yes, received'),
    open && dayCome && act('Done & paid', { status: 'completed', paid_in_full: true }, 'ghost',
      `Mark ${b.service_name} as done and ${rupee(b.balance)} received?`, 'Yes, done & paid'),
    b.status === 'completed' && collectable && act('Mark paid in full', { paid_in_full: true }),
    !open && act('Reopen', { status: 'confirmed' }, 'ghost'),
  ];
  const contact = [
    h('a', { class: 'btn ghost', href: 'tel:' + b.customer_phone }, '📞 Call'),
    open && waBtn('💬 Remind', b.customer_phone, remindMsg(b)),
    open && b.source === 'owner' && waBtn('💬 Send confirmation', b.customer_phone, confirmMsg(b)),
    collectable && balanceBtn(),
  ];
  const secondary = open ? [
    dayCome && act('Completed', { status: 'completed' }, 'plain'),
    dayCome && act('No-show', { status: 'no_show' }, 'plain', `Mark ${b.customer_name} as a no-show?`, 'Yes, no-show'),
    act('Cancel', { status: 'cancelled' }, 'plain', `Cancel ${b.customer_name}'s ${b.service_name}? The time becomes free again.`, 'Cancel booking'),
  ].filter(Boolean) : [];

  const actions = h('div', { class: opts.compact ? 'hidden' : '' },
    h('div', { class: 'acts' }, ...primary.filter(Boolean), ...contact.filter(Boolean)),
    secondary.length ? h('div', { class: 'acts' + (secondary.length === 3 ? ' three' : '') }, ...secondary) : null);

  const cls = 'card' + (claimed ? ' pin' : b.needs_update ? ' warn' : '') + (open || b.status === 'completed' ? '' : ' dim');
  return h('div', { class: cls },
    h('div', { class: 'between' },
      h('b', { class: 'grow' }, (opts.showDate ? prettyDate(b.date) + ' · ' : '') + timeRange(b)),
      h('span', { class: 'pill ' + b.status }, STATUS[b.status] || b.status)),
    h('div', { class: 'line' }, `${b.service_name} · ${rupee(b.price)}`),
    h('div', { class: 'line' }, h('b', {}, b.customer_name), ' · ', h('a', { href: 'tel:' + b.customer_phone }, b.customer_phone)),
    b.address && h('div', { class: 'line mute' }, '📍 ' + b.address),
    b.notes && h('div', { class: 'line mute' }, '📝 ' + b.notes),
    ...tags.filter(Boolean),
    opts.compact && h('button', { class: 'plain wide', onclick: (e) => { actions.classList.toggle('hidden'); e.currentTarget.textContent = actions.classList.contains('hidden') ? 'Actions ▾' : 'Hide ▴'; } }, 'Actions ▾'),
    actions);
}

// ---------- Today ----------
async function viewToday() {
  const today = todayIST(), tomorrow = addDays(today, 1);
  const [stats, list] = await Promise.all([req('GET', '/api/stats').catch((e) => e), req('GET', '/api/bookings')]);
  const wrap = h('div');

  if (stats instanceof Error) {
    if (stats.status === 401) throw stats;
    wrap.append(h('div', { class: 'card mute' }, "Couldn't load this month's summary."));
  } else {
    wrap.append(h('div', { class: 'card' },
      h('div', { class: 'big' }, rupee(stats.month_earned || 0)),
      h('div', { class: 'mute' }, 'earned this month'),
      h('div', { class: 'line' }, `${plural(stats.month_no_shows || 0, 'no-show')} · ${rupee(stats.deposits_kept || 0)} deposits kept`),
      stats.awaiting_confirmation > 0 && h('div', { class: 'tag ok' }, `${stats.awaiting_confirmation} awaiting confirmation`)));
  }

  const pinned = list.filter((b) => b.payment_claimed && !b.deposit_paid && isOpen(b));
  const pinnedIds = new Set(pinned.map((b) => b.id));
  const rest = list.filter((b) => !pinnedIds.has(b.id));
  const needs = rest.filter((b) => b.needs_update);
  const onDay = (d) => rest.filter((b) => b.date === d && !b.needs_update && b.status !== 'cancelled');
  const later = rest.filter((b) => b.date > tomorrow && isOpen(b)).length;

  const section = (title, items, emptyText) => {
    wrap.append(h('h3', {}, `${title}${items.length ? ` (${items.length})` : ''}`));
    if (items.length) wrap.append(...items.map((b) => bookingCard(b, { showDate: b.date !== today && b.date !== tomorrow })));
    else if (emptyText) wrap.append(h('div', { class: 'card mute' }, emptyText));
  };
  if (pinned.length) section('💰 Client says paid', pinned);
  if (needs.length) section('⚠ Needs update', needs);
  section(`Today · ${prettyDate(today)}`, onDay(today), 'Nothing booked today.');
  section(`Tomorrow · ${prettyDate(tomorrow)}`, onDay(tomorrow), 'Nothing booked tomorrow.');
  if (later) {
    wrap.append(h('button', { class: 'ghost wide', onclick: () => { S.tab = 'calendar'; S.calFrom = today; renderTab(); } },
      `${plural(later, 'more booking')} in the next 2 weeks →`));
  }
  if (!list.length) {
    wrap.append(h('div', { class: 'empty' }, h('p', {}, 'Share your booking link on Instagram and WhatsApp. New bookings show up here.'),
      h('button', { class: 'ghost', onclick: () => copyText(bookingLink()) }, 'Copy my booking link')));
  }
  return wrap;
}

// ---------- Calendar ----------
async function viewCalendar() {
  const today = todayIST();
  const from = S.calFrom || today, to = addDays(from, 13);
  const [list, blocks] = await Promise.all([
    req('GET', `/api/bookings?from=${from}&to=${to}`),
    req('GET', `/api/blocks?from=${from}&to=${to}`).catch((e) => e),
  ]);
  const jump = h('input', { type: 'date', value: from, 'aria-label': 'Jump to date',
    onchange: (e) => { if (e.target.value) { S.calFrom = e.target.value; renderTab(); } } });
  const go = (d) => { S.calFrom = d; renderTab(); };
  const wrap = h('div', {},
    h('div', { class: 'card' },
      ...field('Jump to a date', jump),
      h('div', { class: 'acts three' },
        h('button', { class: 'plain', onclick: () => go(addDays(from, -14)) }, '‹ Earlier'),
        h('button', { class: 'plain', onclick: () => go(today) }, 'Today'),
        h('button', { class: 'plain', onclick: () => go(addDays(from, 14)) }, 'Later ›'))),
  );

  const blockErr = blocks instanceof Error;
  if (blockErr && blocks.status === 401) throw blocks;
  if (blockErr) wrap.append(h('div', { class: 'card mute small' }, "Blocked time couldn't load: " + blocks.message));

  for (let i = 0; i < 14; i++) {
    const d = addDays(from, i);
    const dayBlocks = blockErr ? [] : blocks.filter((x) => x.date === d).sort((a, b) => a.start_min - b.start_min);
    const dayBookings = list.filter((b) => b.date === d);
    wrap.append(h('h3', {}, prettyDate(d) + (d === today ? ' · Today' : '')));
    if (!dayBlocks.length && !dayBookings.length) { wrap.append(h('div', { class: 'mute', style: 'padding:0 4px' }, 'Free')); continue; }
    wrap.append(...dayBlocks.map(blockCard), ...dayBookings.map((b) => bookingCard(b, { compact: true })));
  }
  return wrap;
}

function blockCard(x) {
  return h('div', { class: 'card grey' },
    h('div', { class: 'between' },
      h('div', { class: 'grow' },
        h('b', {}, '⛔ Blocked · ' + (x.all_day ? 'Whole day' : `${prettyTime(x.start)} – ${prettyTime(x.end)}`)),
        x.reason && h('div', { class: 'line' }, x.reason)),
      h('button', { class: 'danger', onclick: async (e) => {
        const btn = e.currentTarget;
        if (!(await ask({ title: 'Delete this block?', text: 'Clients will be able to book this time again.', yes: 'Delete', danger: true }))) return;
        btn.disabled = true;
        try { await req('DELETE', '/api/blocks/' + x.id); toast('Block deleted'); refresh(); }
        catch (err) { btn.disabled = false; if (err.status !== 401) tellError(err); }
      } }, 'Delete')));
}

// ---------- Clients ----------
async function viewClients() {
  const list = await req('GET', '/api/clients');
  if (!list.length) return h('div', { class: 'empty' }, 'Your clients will appear here after their first booking.');
  const results = h('div');
  const search = h('input', { type: 'search', placeholder: 'Search name or phone', 'aria-label': 'Search clients',
    autocomplete: 'off', oninput: () => draw() });
  const draw = () => {
    const q = search.value.trim().toLowerCase(), digits = q.replace(/\D/g, '');
    const hits = list.filter((c) => !q || (c.name || '').toLowerCase().includes(q) || (digits && c.phone.includes(digits)));
    results.replaceChildren(...(hits.length ? hits.map(clientRow) : [h('div', { class: 'empty' }, 'No client matches.')]));
  };
  draw();
  return h('div', {}, h('div', { style: 'margin-top:8px' }, search), h('div', { class: 'mute small', style: 'margin:8px 4px 0' }, plural(list.length, 'client')), results);
}

function clientRow(c) {
  return h('button', { class: 'list-btn', onclick: () => openClient(c) },
    h('div', { class: 'between' }, h('b', { class: 'grow' }, c.name), h('span', { class: 'mute small' }, plural(c.visits, 'visit'))),
    h('div', { class: 'mute small' }, `${c.phone} · last ${c.last_visit ? prettyDate(c.last_visit) : '–'} · ${rupee(c.spent || 0)} spent`),
    c.no_shows > 0 && h('div', { class: 'small bad' }, `⚠ ${plural(c.no_shows, 'no-show')}`));
}

function openClient(c) {
  const body = h('div', {}, spinner());
  pushLayer(page(c.name, body,
    h('a', { class: 'btn icon', href: 'tel:' + c.phone, 'aria-label': 'Call' }, '📞'),
    h('a', { class: 'btn icon', href: waLink(c.phone, `Hi ${c.name}, `), target: '_blank', rel: 'noopener', 'aria-label': 'WhatsApp' }, '💬')));
  const summary = (x) => h('div', { class: 'card' },
    h('div', {}, `${plural(x.visits, 'visit')} · ${rupee(x.spent || 0)} spent`),
    h('div', { class: 'mute' }, x.phone),
    x.no_shows > 0 && h('div', { class: 'bad' }, `⚠ ${plural(x.no_shows, 'no-show')}`),
    waBtn('💬 Send rebooking message', x.phone, rebookMsg(x.name), 'wide'));
  req('GET', '/api/clients/' + encodeURIComponent(c.phone)).then((x) => {
    body.replaceChildren(summary(x), h('h3', {}, 'History'),
      ...(x.bookings && x.bookings.length ? x.bookings.map(historyRow) : [h('div', { class: 'card mute' }, 'No bookings yet.')]));
  }, (e) => {
    if (e.status === 401) return;
    body.replaceChildren(summary(c), h('div', { class: 'card mute' },
      e.offline ? "No internet. History will load when you're back online." : "Full history isn't available yet."));
  });
}

function historyRow(b) {
  return h('div', { class: 'card' },
    h('div', { class: 'between' }, h('b', { class: 'grow' }, `${prettyDate(b.date)} · ${prettyTime(b.start)}`),
      h('span', { class: 'pill ' + b.status }, STATUS[b.status] || b.status)),
    h('div', { class: 'line' }, `${b.service_name} · ${rupee(b.price)}`),
    b.deposit_amount > 0 && h('div', { class: 'mute small' }, `Deposit ${rupee(b.deposit_amount)} ${b.deposit_paid ? 'received' : 'not received'}`));
}

// ---------- More (settings) ----------
async function viewMore() {
  const [me, services] = await Promise.all([req('GET', '/api/me'), req('GET', '/api/services')]);
  S.me = me;
  ui.title.textContent = me.business;
  const url = bookingLink();

  const linkCard = h('div', { class: 'card' },
    h('h2', {}, 'My booking link'),
    h('div', { class: 'mute small' }, 'Put it in your Instagram bio and WhatsApp profile.'),
    h('div', { class: 'link' }, url),
    h('div', { class: 'acts' },
      h('button', { onclick: (e) => copyText(url, e.currentTarget) }, 'Copy link'),
      h('a', { class: 'btn ghost', href: 'https://wa.me/?text=' + encodeURIComponent(`Book your appointment with ${me.business} here: ${url}`), target: '_blank', rel: 'noopener' }, 'Share on WhatsApp'),
      navigator.share && h('button', { class: 'ghost', onclick: () => navigator.share({ title: me.business, url }).catch(() => {}) }, 'Share…'),
      h('a', { class: 'btn ghost', href: url, target: '_blank', rel: 'noopener' }, 'Preview')));

  const svcCard = h('div', { class: 'card' },
    h('h2', {}, 'Services'),
    h('div', { class: 'mute small' }, 'Tap a service to change its price, time or deposit.'),
    ...services.map((s) => h('button', { class: 'list-btn', onclick: () => openService(s) },
      h('div', { class: 'between' }, h('b', { class: 'grow' }, s.name), h('span', {}, rupee(s.price))),
      h('div', { class: 'mute small' }, `${s.duration_minutes} min · ` + (s.deposit > 0 ? `${rupee(s.deposit)} deposit` : 'no deposit')))),
    h('button', { class: 'ghost wide', onclick: () => openService(null) }, '＋ Add service'));

  return h('div', {}, linkCard, svcCard, settingsCard(me),
    h('div', { class: 'install-slot' }, installCard()),
    h('button', { class: 'danger wide', style: 'margin-top:16px', onclick: logout }, 'Log out'));
}

function settingsCard(me) {
  const f = {
    business: h('input', { value: me.business, required: true }),
    upi: h('input', { value: me.upi_id || '', placeholder: 'name@okhdfcbank', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
    wa: h('input', { type: 'tel', inputmode: 'numeric', value: me.client_whatsapp || '', placeholder: me.phone }),
    rule: h('select', {}, RULES.map(([v, l]) => h('option', { value: v, selected: v === (me.deposit_rule || 'new_and_noshow') }, l))),
    home: h('input', { type: 'checkbox', checked: !!me.home_visit }),
    buf: h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 180, step: 5, value: me.travel_buffer_minutes ?? 30 }),
    slot: h('select', {}, [15, 30, 60].map((v) => h('option', { value: v, selected: v === me.slot_minutes }, v + ' min'))),
  };
  const hrs = DAYS.map(([k, label]) => {
    const v = me.hours && me.hours[k];
    const on = h('input', { type: 'checkbox', checked: !!v });
    const o = h('input', { type: 'time', value: v ? v.open : '10:00', 'aria-label': label + ' opens' });
    const c = h('input', { type: 'time', value: v ? v.close : '19:00', 'aria-label': label + ' closes' });
    const sync = () => { o.disabled = c.disabled = !on.checked; };
    on.addEventListener('change', sync); sync();
    return { k, on, o, c, el: [h('label', { class: 'check' }, on, label), o, c] };
  });
  const bufWrap = h('div', {}, ...field('Travel time kept free before and after each home visit (minutes)', f.buf));
  const syncHome = () => bufWrap.classList.toggle('hidden', !f.home.checked);
  f.home.addEventListener('change', syncHome); syncHome();
  const msg = h('div', { class: 'err' });
  const btn = h('button', { type: 'submit', class: 'wide' }, 'Save settings');

  return h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    msg.className = 'err'; msg.textContent = '';
    const wa = f.wa.value.trim() ? normPhone(f.wa.value) : '';
    if (wa && wa.length !== 10) { msg.textContent = 'WhatsApp number must be a 10-digit mobile number.'; return; }
    const hours = {};
    for (const d of hrs) {
      if (d.on.checked && !(d.o.value < d.c.value)) { msg.textContent = `Check ${d.k.toUpperCase()}: closing time must be after opening time.`; return; }
      hours[d.k] = d.on.checked ? { open: d.o.value, close: d.c.value } : null;
    }
    btn.disabled = true;
    try {
      const res = await req('PUT', '/api/settings', {
        business: f.business.value.trim(), upi_id: f.upi.value.trim(), slot_minutes: Number(f.slot.value),
        travel_buffer_minutes: Number(f.buf.value) || 0, home_visit: f.home.checked, hours,
        client_whatsapp: wa, deposit_rule: f.rule.value,
      });
      if (res && res.slug) S.me = res;
      ui.title.textContent = S.me.business = f.business.value.trim();
      msg.className = 'ok'; msg.textContent = 'Saved ✓';
      toast('Settings saved');
    } catch (x) { if (x.status !== 401) msg.textContent = x.message; }
    btn.disabled = false;
  } },
  h('h2', {}, 'Business settings'),
  ...field('Business name', f.business),
  ...field('UPI ID (deposits go straight to you)', f.upi, 'Leave empty to not ask clients for deposits.'),
  ...field('WhatsApp number for clients', f.wa, 'Clients will see this number. They send payment screenshots here.'),
  ...field('Who pays a deposit?', f.rule, 'Only for services with a deposit, and only when your UPI ID is set.'),
  h('label', { class: 'check' }, f.home, 'I travel to clients (home visits)'),
  bufWrap,
  ...field('Time between bookable slots', f.slot),
  h('h3', {}, 'Working hours'),
  h('div', { class: 'hours' }, ...hrs.flatMap((d) => d.el)),
  msg, btn);
}

function openService(s) {
  const name = h('input', { value: s ? s.name : '', required: true, placeholder: 'e.g. Hair spa' });
  const price = h('input', { type: 'number', inputmode: 'numeric', min: 0, required: true, value: s ? s.price : '', placeholder: '₹' });
  const dur = h('input', { type: 'number', inputmode: 'numeric', min: 5, step: 5, required: true, value: s ? s.duration_minutes : '', placeholder: 'Minutes' });
  const dep = h('input', { type: 'number', inputmode: 'numeric', min: 0, value: s ? s.deposit || 0 : 0 });
  const err = h('div', { class: 'err' });
  const save = h('button', { type: 'submit', class: 'wide' }, s ? 'Save service' : 'Add service');
  const form = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    const body = { name: name.value.trim(), price: Number(price.value), duration_minutes: Number(dur.value), deposit: Number(dep.value) || 0 };
    if (body.deposit > body.price) { err.textContent = 'The deposit cannot be more than the price.'; return; }
    save.disabled = true;
    try {
      await req(s ? 'PUT' : 'POST', '/api/services' + (s ? '/' + s.id : ''), body);
      toast(s ? 'Service saved' : 'Service added'); closeLayer(); refresh();
    } catch (x) { save.disabled = false; if (x.status !== 401) err.textContent = x.message; }
  } },
  ...field('Service name', name), ...field('Price (₹)', price), ...field('Duration (minutes)', dur),
  ...field('Deposit (₹)', dep, '0 = no deposit. Clients pay this by UPI to hold the slot.'),
  err, save,
  s && h('button', { type: 'button', class: 'danger wide', onclick: async () => {
    if (!(await ask({ title: `Remove "${s.name}"?`, text: 'Past bookings are kept.', yes: 'Remove', danger: true }))) return;
    try { await req('DELETE', '/api/services/' + s.id); toast('Service removed'); closeLayer(); refresh(); }
    catch (x) { if (x.status !== 401) err.textContent = x.message; }
  } }, 'Remove service'));
  pushLayer(page(s ? 'Edit service' : 'Add service', form));
}

async function logout() {
  if (!(await ask({ title: 'Log out?', yes: 'Log out' }))) return;
  try { await req('POST', '/api/logout'); } catch {}
  S.me = null; clearLayers(); renderWelcome('login');
}

// ---------- ＋ sheet, Add booking, Block time ----------
function openPlusSheet() {
  pushLayer(sheet(
    h('h2', {}, 'Add'),
    h('button', { class: 'list-btn', onclick: () => replaceLayer(addBookingPage(), refresh) }, '📅 Add booking'),
    h('button', { class: 'list-btn', onclick: () => replaceLayer(blockPage(), refresh) }, '⛔ Block time'),
    h('button', { class: 'plain wide', onclick: () => closeLayer() }, 'Cancel')));
}

function addBookingPage() {
  const body = h('div', {}, spinner());
  Promise.all([req('GET', '/api/services'), req('GET', '/api/clients').catch(() => [])])
    .then(([services, clients]) => body.replaceChildren(addBookingForm(services, clients, body)),
      (e) => { if (e.status !== 401) body.replaceChildren(e.offline ? offlineBox() : h('p', { class: 'err' }, e.message)); });
  return page('Add booking', body);
}

function addBookingForm(services, clients, body) {
  if (!services.length) return h('div', { class: 'card' }, 'Add a service first (More → Services).');
  const svc = h('select', { required: true }, services.map((s) => h('option', { value: s.id },
    `${s.name} · ${rupee(s.price)} · ${s.duration_minutes} min`)));
  const date = h('input', { type: 'date', required: true, value: todayIST() });
  const time = h('input', { type: 'time', required: true, step: 300 });
  const name = h('input', { required: true, autocomplete: 'off', placeholder: 'Type a name or phone to search' });
  const phone = h('input', { type: 'tel', inputmode: 'numeric', required: true, placeholder: '98765 43210' });
  const addr = h('input', { placeholder: 'For home visits' });
  const notes = h('textarea', { placeholder: 'Anything to remember' });
  const depChk = h('input', { type: 'checkbox' });
  const depText = h('span');
  const depRow = h('label', { class: 'check' }, depChk, depText);
  const sugg = h('div', { class: 'sugg hidden' });
  const clash = h('div', { class: 'clash hidden' });
  const err = h('div', { class: 'err' });
  const save = h('button', { type: 'submit', class: 'wide' }, 'Save booking');

  const syncDep = () => {
    const s = services.find((x) => String(x.id) === svc.value);
    depRow.classList.toggle('hidden', !(s && s.deposit > 0));
    if (s) depText.textContent = `Deposit ${rupee(s.deposit)} already received`;
  };
  svc.addEventListener('change', syncDep); syncDep();

  const showSugg = (q) => {
    q = q.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    const hits = q.length < 2 ? [] : clients.filter((c) => (c.name || '').toLowerCase().includes(q) || (digits.length >= 3 && c.phone.includes(digits))).slice(0, 5);
    sugg.replaceChildren(...hits.map((c) => h('button', { type: 'button', onclick: () => {
      name.value = c.name; phone.value = c.phone; sugg.classList.add('hidden');
    } }, h('b', {}, c.name), ' · ', c.phone, c.no_shows > 0 ? h('span', { class: 'bad' }, ` · ⚠ ${plural(c.no_shows, 'no-show')}`) : '')));
    sugg.classList.toggle('hidden', !hits.length);
  };
  name.addEventListener('input', () => showSugg(name.value));

  const submit = async (force) => {
    err.textContent = ''; clash.classList.add('hidden');
    const p = normPhone(phone.value);
    if (p.length !== 10) { err.textContent = 'Enter a 10-digit mobile number.'; return; }
    save.disabled = true;
    try {
      const b = await req('POST', '/api/bookings', {
        service_id: Number(svc.value), date: date.value, time: time.value, name: name.value.trim(), phone: p,
        address: addr.value.trim(), notes: notes.value.trim(),
        deposit_paid: !depRow.classList.contains('hidden') && depChk.checked, force: !!force,
      });
      body.replaceChildren(savedBox(b));
    } catch (x) {
      save.disabled = false;
      if (x.status === 401) return;
      if (x.status === 409) {
        clash.replaceChildren(h('b', {}, '⚠ ' + x.message),
          h('div', { class: 'acts' },
            h('button', { type: 'button', class: 'plain', onclick: () => clash.classList.add('hidden') }, 'Change time'),
            h('button', { type: 'button', class: 'danger', onclick: () => submit(true) }, 'Save anyway')));
        clash.classList.remove('hidden');
        clash.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else err.textContent = x.message;
    }
  };

  return h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); submit(false); } },
    ...field('Service', svc), ...field('Date', date), ...field('Time', time, 'Outside working hours is fine, e.g. a 5 AM bridal start.'),
    ...field('Client', name), sugg, ...field('Phone', phone), ...field('Address', addr), ...field('Notes', notes),
    depRow, clash, err, save);
}

function savedBox(b) {
  return h('div', { class: 'card' },
    h('h2', { class: 'ok' }, 'Booking saved ✓'),
    h('p', {}, `${b.service_name} · ${prettyDate(b.date)} · ${prettyTime(b.start)}`),
    h('p', {}, h('b', {}, b.customer_name), ' · ', b.customer_phone),
    waBtn('💬 Send confirmation on WhatsApp', b.customer_phone, confirmMsg(b), 'okb wide'),
    h('button', { class: 'plain wide', onclick: () => closeLayer() }, 'Done'));
}

function blockPage() {
  const date = h('input', { type: 'date', required: true, value: todayIST() });
  const end = h('input', { type: 'date' });
  const whole = h('input', { type: 'checkbox', checked: true });
  const start = h('input', { type: 'time', value: '10:00' });
  const stop = h('input', { type: 'time', value: '13:00' });
  const reason = h('input', { placeholder: 'e.g. Wedding in Mysore, leave, festival' });
  const times = h('div', { class: 'hidden' }, ...field('From', start), ...field('To', stop));
  whole.addEventListener('change', () => times.classList.toggle('hidden', whole.checked));
  date.addEventListener('change', () => { end.min = date.value; });
  end.min = date.value;
  const err = h('div', { class: 'err' });
  const save = h('button', { type: 'submit', class: 'wide' }, 'Block time');
  const body = h('div');
  const form = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    const payload = { date: date.value, reason: reason.value.trim() };
    if (end.value && end.value !== date.value) {
      if (end.value < date.value) { err.textContent = 'End date must be after the start date.'; return; }
      payload.end_date = end.value;
    }
    if (!whole.checked) {
      if (!(start.value < stop.value)) { err.textContent = '“To” must be after “From”.'; return; }
      payload.start = start.value; payload.end = stop.value;
    }
    save.disabled = true;
    try {
      const res = await req('POST', '/api/blocks', payload);
      const clashes = (res && res.clashes) || [];
      if (!clashes.length) { toast('Time blocked'); closeLayer(); return; }
      body.replaceChildren(h('div', { class: 'card warn' },
        h('h2', {}, 'Time blocked ✓'),
        h('p', {}, `${plural(clashes.length, 'booking')} fall inside this time. They were not cancelled. Contact the client or cancel them.`)),
      ...clashes.map((b) => bookingCard(b, { showDate: true, compact: true })),
      h('button', { class: 'plain wide', onclick: () => closeLayer() }, 'Done'));
    } catch (x) { save.disabled = false; if (x.status !== 401) err.textContent = x.message; }
  } },
  ...field('Date', date), ...field('End date (optional)', end, 'For several days in a row, up to 31 days.'),
  h('label', { class: 'check' }, whole, 'Whole day'), times,
  ...field('Reason (optional)', reason), err, save);
  body.append(form);
  return page('Block time', body);
}

// ---------- start ----------
let offlineAtBoot = false;
async function boot() {
  offlineAtBoot = false;
  try {
    S.me = await req('GET', '/api/me');
  } catch (e) {
    S.me = null;
    if (e.offline) {
      offlineAtBoot = true;
      $('#root').replaceChildren(h('div', { class: 'welcome' }, offlineBox()));
      $('#root').querySelector('button').onclick = boot;
      return;
    }
    if (isStandalone() || skipInstall()) renderWelcome('login'); else renderInstall();
    return;
  }
  inst = null;
  clearLayers();
  S.tab = 'today'; S.calFrom = null;
  renderShell();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ui && !stack.length) refresh();
});
window.addEventListener('online', () => { if (ui && !stack.length) refresh(); else if (offlineAtBoot) boot(); });

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => {}));
}
boot();
