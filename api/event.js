// /api/event – what a visitor did on the page (no photos, no personal data): for /admin and /outreach.
// POST {kind, ref, visitor, door, room, cm}. The widget on the store's site sends it as text/plain (no CORS preflight). Always answers 204, so it can never break the page.
const { log, KINDS } = require('../lib/db');

const seen = new Map(); // ip → [timestamps], a light guard against floods
function flood(ip) {
  const now = Date.now();
  const h = (seen.get(ip) || []).filter((t) => now - t < 60e3);
  h.push(now); seen.set(ip, h);
  if (seen.size > 5000) seen.clear();
  return h.length > 60;
}

module.exports = async function handler(req, res) {
  res.statusCode = 204;
  if (req.method !== 'POST') return res.end();
  try {
    let body = req.body;
    if (typeof body === 'string') body = JSON.parse(body || '{}');
    if (!body || typeof body !== 'object') {
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 4096) return res.end(); chunks.push(c); }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    }
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (!KINDS.has(body.kind) || body.kind.startsWith('ai_') || flood(ip)) return res.end();
    const cm = Number(body.cm);
    await log({ kind: body.kind, ref: body.ref, visitor: body.visitor, door: body.door, room: body.room,
      meta: body.kind === 'size' && [60, 70, 80, 90].includes(cm) ? { cm } : null });
  } catch { /* ignore */ }
  res.end();
};
