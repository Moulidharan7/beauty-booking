// Cloudflare Worker entry: API routes, pretty page URLs, security headers, daily cleanup. Owner: lead.
// Only `export default` here: workerd treats every named export of the main module as an entrypoint.
// Static files in public/ are served by Workers Static Assets (see wrangler.jsonc); only the paths in
// assets.run_worker_first (and anything no asset matches) reach this code.
import { compile, match, error, readJson, withSecurityHeaders } from './http.js';
import { cleanup } from './cleanup.js';
import { parseCookies, sessionProvider } from '../lib/auth.js';
import { allowRequest } from '../lib/rateLimit.js';
import auth from '../routes/auth.js';
import settings from '../routes/settings.js';
import services from '../routes/services.js';
import bookings from '../routes/bookings.js';
import blocks from '../routes/blocks.js';
import clients from '../routes/clients.js';
import stats from '../routes/stats.js';
import publicRoutes from '../routes/public.js';

const ROUTES = compile([...auth, ...settings, ...services, ...bookings, ...blocks, ...clients, ...stats, ...publicRoutes]);

// Serve a file from public/ under another URL. Assets use html_handling "auto-trailing-slash", so the
// extensionless path is the one that answers 200 (/book.html itself redirects to /book).
const asset = (env, req, path) => env.ASSETS.fetch(new Request(new URL(path, req.url), { headers: req.headers }));

async function api(req, env, url) {
  const m = match(ROUTES, req.method, url.pathname);
  if (!m) return error(404, 'Not found.');
  const { route, params } = m;
  const db = env.DB;
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  if (route.opts.limit) {
    const [bucket, max, windowMs] = route.opts.limit;
    if (!(await allowRequest(db, bucket, ip, max, windowMs))) return error(429, 'Too many requests, try again shortly.');
  }
  let providerId = null;
  if (route.opts.auth) {
    providerId = await sessionProvider(db, parseCookies(req.headers.get('cookie')).sid);
    if (!providerId) return error(401, 'Please log in.');
  }
  const { body, response } = await readJson(req);
  if (response) return response;
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return route.handler({
    req, env, db, url, params, body, providerId, ip,
    query: url.searchParams,
    demo: env.DEMO === '1',
    secure: !local, // Secure cookies everywhere except plain-http localhost (wrangler dev, tests)
  });
}

async function route(req, env) {
  const url = new URL(req.url);
  const path = url.pathname;
  if (path.startsWith('/api/')) {
    try { return await api(req, env, url); } catch (e) {
      console.error(e);
      return error(500, 'Something went wrong.');
    }
  }
  // The old owner dashboard was replaced by the installable owner app at /app/.
  if (path === '/dashboard.html') return Response.redirect(new URL('/app/', url), 301);
  if (req.method === 'GET' || req.method === 'HEAD') {
    // pretty URL: /b/<slug> -> client booking page; /p/<booking id>?t=<token> -> client pay page
    if (/^\/b\/[^/]+\/?$/.test(path)) return asset(env, req, '/book');
    if (/^\/p\/[^/]+\/?$/.test(path)) return asset(env, req, '/pay');
  }
  return env.ASSETS.fetch(req);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    return withSecurityHeaders(await route(req, env), url.pathname);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(cleanup(env));
  },
};
