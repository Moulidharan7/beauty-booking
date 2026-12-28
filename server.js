// App wiring only. Owner: lead. Feature logic lives in routes/ and lib/.
const express = require('express');
const path = require('path');

const app = express();
app.disable('x-powered-by');
// Behind the Cloudflare tunnel (demo) or Caddy (pilot), use the real client IP for rate limiting.
app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '50kb' }));
// The old owner dashboard was replaced by the installable owner app at /app/.
app.get('/dashboard.html', (req, res) => res.redirect(301, '/app/'));
app.use(express.static(path.join(__dirname, 'public')));

for (const name of ['auth', 'settings', 'services', 'bookings', 'blocks', 'clients', 'stats', 'public']) {
  app.use('/api', require(`./routes/${name}`));
}

// pretty URL: /b/<slug> -> client booking page
app.get('/b/:slug', (req, res) => res.sendFile(path.join(__dirname, 'public', 'book.html')));
// pretty URL: /p/<booking id>?t=<token> -> client pay page
app.get('/p/:id', (req, res) => res.sendFile(path.join(__dirname, 'public', 'pay.html')));

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Booking app running on http://localhost:${port}`));
}
module.exports = app;
