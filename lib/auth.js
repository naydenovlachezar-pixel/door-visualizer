// Admin pages (/admin, /outreach) send X-Admin-Token; it must equal ADMIN_TOKEN (Vercel env of this project).
const crypto = require('crypto');
module.exports = function isAdmin(req) {
  const want = process.env.ADMIN_TOKEN || '';
  const got = String(req.headers['x-admin-token'] || '');
  if (want.length < 12 || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
};
