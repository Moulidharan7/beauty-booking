// Tiny HTTP helpers for the worker: JSON responses and a method + path router. No framework.

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

export const error = (status, message) => json({ error: message }, status);

// Route table entry: [method, '/api/bookings/:id', handler, { auth?: true, limit?: [bucket, max, windowMs] }]
// Like Express's default (non-strict) routing, a trailing slash is allowed and params are URL-decoded.
export function compile(routes) {
  return routes.map(([method, path, handler, opts = {}]) => {
    const names = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '/?$');
    return { method, re, names, handler, opts };
  });
}

// { route, params } for a request, or null. A malformed %-escape in a param counts as no match.
export function match(table, method, pathname) {
  for (const r of table) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (!m) continue;
    try {
      const params = Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
      return { route: r, params };
    } catch { return null; }
  }
  return null;
}

const MAX_BODY = 50 * 1024; // same limit as the old express.json({ limit: '50kb' })

// JSON body like express.json(): non-JSON content types give {}, an empty body gives {}, and only objects
// or arrays are accepted. Returns { body } or { response } for a 400/413.
export async function readJson(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return { body: {} };
  if (!(req.headers.get('content-type') || '').toLowerCase().includes('json')) return { body: {} };
  if (Number(req.headers.get('content-length')) > MAX_BODY) return { response: error(413, 'Request too large.') };
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY) return { response: error(413, 'Request too large.') };
  if (!text.trim()) return { body: {} };
  try {
    const body = JSON.parse(text);
    if (body === null || typeof body !== 'object') throw new Error('not an object');
    return { body };
  } catch {
    return { response: error(400, 'Invalid JSON.') };
  }
}

// Same policy for every page. No inline scripts anywhere (book/pay page scripts live in book.js / pay.js).
// style-src needs 'unsafe-inline' because the pages' h() helper sets style="" attributes.
// Keep in sync with public/_headers, which covers the files served without the worker.
export const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
  + "connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; "
  + "form-action 'self'; frame-ancestors 'none'";

export function withSecurityHeaders(res, pathname) {
  const r = new Response(res.body, res); // asset responses have immutable headers
  r.headers.set('X-Content-Type-Options', 'nosniff');
  r.headers.set('X-Frame-Options', 'DENY');
  // The pay page URL carries the client's token: never send it anywhere as a Referer.
  r.headers.set('Referrer-Policy', pathname.startsWith('/p/') ? 'no-referrer' : 'strict-origin-when-cross-origin');
  r.headers.set('Content-Security-Policy', CSP);
  return r;
}
