// /api/health – public, no secrets: is the database configured and reachable, is ADMIN_TOKEN set.
// Lets us check the setup without the admin token.
const { enabled, q } = require('../lib/db');

module.exports = async function handler(req, res) {
  const out = { db: 'none', admin_token: (process.env.ADMIN_TOKEN || '').length >= 12, ai: !!process.env.OPENAI_API_KEY };
  if (enabled()) {
    try {
      const r = await q("select count(*)::int n, max(at) last from dv_events");
      out.db = 'ok'; out.events = r.rows[0].n; out.last_event = r.rows[0].last;
    } catch (e) { out.db = 'error'; }
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(out));
};
