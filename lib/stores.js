// The stores that have the door visualizer on their site. The id is the store's ref: data-store="<id>" on the widget
// line, so every event from their site carries it. A store's dashboard is /store?s=<id>&k=<key>, the key below.
const crypto = require('crypto');

const STORES = {
  floordecor: { name: 'Floor Decor', site: 'https://floor-decor.bg' }
};

// The key in a store's dashboard link: derived from STORE_LINK_SECRET (or, without it, ADMIN_TOKEN), so no table is
// needed. To take every link back, set a new STORE_LINK_SECRET in Vercel and send the stores their new links.
function secret() { return process.env.STORE_LINK_SECRET || process.env.ADMIN_TOKEN || ''; }
function storeKey(id) {
  const s = secret();
  if (s.length < 12) return '';
  return crypto.createHmac('sha256', s).update('dv-store:' + id).digest('base64url').slice(0, 24);
}
function checkKey(id, key) {
  if (!STORES[id]) return false;
  const want = storeKey(id), got = String(key || '');
  if (!want || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

module.exports = { STORES, storeKey, checkKey };
