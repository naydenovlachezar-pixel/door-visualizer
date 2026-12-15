// /api/render – the AI finishing pass: the door is already placed exactly (compose.js in the browser);
// the image model only blends it into the room (light, shadows, the depth of the opening, the photo's grain).
// The browser pastes the door's own pixels back afterwards, so the model cannot change the product.
//
// Env (this project only, nothing is shared with TileTry):
//   OPENAI_API_KEY      required – a key of its own, with its own spending limit in the OpenAI dashboard
//   OPENAI_IMAGE_MODEL  default gpt-image-2.5-sunburst
//   ACCESS_CODE         required – the demo is private; the code is given to the store
//   DAILY_LIMIT         default 150 – renders per instance per day (a safety net, the real cap is the OpenAI limit)
const fs = require('fs');
const { log } = require('../lib/db');
const COST = +process.env.COST_PER_RENDER_USD || 0.04; // what one AI pass costs us, for /admin
const path = require('path');

const MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-sunburst';
const DAILY = +process.env.DAILY_LIMIT || 150;
const PER_IP_HOUR = 20;
const MAX_BYTES = 12 * 1024 * 1024;

const PROMPT = [
  'The first image is a photo of a room. An interior door (with its frame) has been placed into the doorway.',
  'Make that door look as if it was photographed in this room with the same camera:',
  'match the light and colour of the room, add natural soft shadows where the frame meets the wall and the floor,',
  'keep the depth of the doorway, and match the photo grain and sharpness.',
  'Do NOT change the door itself: keep its exact design, panels, grooves, glass, handle, hinges, colour and proportions,',
  'as shown in the second image (the product photo).',
  'Do not change anything else in the room. Do not add objects or people. Keep the framing of the photo.'
].join(' ');

let day = '', used = 0;
const hits = new Map(); // ip → [timestamps]

function limited(ip) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; used = 0; hits.clear(); }
  if (used >= DAILY) return 'day';
  const now = Date.now();
  const h = (hits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (h.length >= PER_IP_HOUR) return 'ip';
  h.push(now); hits.set(ip, h); used++;
  return null;
}

function dataUrl(s, types) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(s || '');
  if (!m || !types.includes(m[1])) return null;
  const buf = Buffer.from(m[2], 'base64');
  return buf.length && buf.length <= MAX_BYTES ? { type: m[1], buf } : null;
}

// The door's own photo for the model, cut out by the store's CDN (doors.json from scripts/import_floordecor.py).
let INV = null;
async function doorImage(id) {
  if (!INV) INV = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'doors.json'), 'utf8'));
  const vid = +String(id).replace(/^fd-/, '');
  for (const m of INV.models) {
    const v = m.v.find((x) => x.id === vid);
    if (!v) continue;
    const c = v.crop;
    const url = `${INV.shop}/cdn/shop/files/${encodeURIComponent(v.img)}?crop=region&crop_left=${c[0]}&crop_top=${c[1]}&crop_width=${c[2]}&crop_height=${c[3] - 3}&width=600`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('door photo ' + r.status);
    return { buf: Buffer.from(await r.arrayBuffer()), name: 'door.jpg' };
  }
  return null;
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > MAX_BYTES * 2) throw new Error('too_big'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

module.exports = async function handler(req, res) {
  const send = (code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
  if (req.method !== 'POST') return send(405, { error: 'method' });
  const key = process.env.OPENAI_API_KEY, code = process.env.ACCESS_CODE;
  if (!key || !code) return send(503, { error: 'not_configured' });
  let body;
  try { body = await readJson(req); } catch { return send(400, { error: 'bad_request' }); }
  if (body.code !== code) return send(401, { error: 'code' });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const lim = limited(ip);
  if (lim) return send(429, { error: lim === 'day' ? 'daily_limit' : 'too_many' });

  const photo = dataUrl(body.image, ['image/jpeg', 'image/png', 'image/webp']);
  const mask = body.mask ? dataUrl(body.mask, ['image/png']) : null;
  let door = null;
  try { door = await doorImage(String(body.door || '')); } catch (e) { console.error('door', e.message); }
  if (!photo || !door || (body.mask && !mask)) { used--; return send(400, { error: 'bad_request' }); }

  const fd = new FormData();
  fd.append('model', MODEL);
  fd.append('prompt', PROMPT);
  fd.append('n', '1');
  fd.append('quality', 'medium');
  fd.append('output_format', 'jpeg');
  fd.append('size', 'auto');
  fd.append('image[]', new Blob([photo.buf], { type: photo.type }), 'room.' + photo.type.split('/')[1]);
  fd.append('image[]', new Blob([door.buf], { type: 'image/jpeg' }), door.name);
  if (mask) fd.append('mask', new Blob([mask.buf], { type: 'image/png' }), 'mask.png');

  const t0 = Date.now();
  let r, j;
  try {
    r = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd });
    j = await r.json();
  } catch (e) {
    used--;
    await log({ ref: body.ref, visitor: body.visitor, door: body.door, room: body.room, kind: 'ai_err', meta: { error: 'fetch' } });
    return send(502, { error: 'upstream' });
  }
  const ev = { ref: body.ref, visitor: body.visitor, door: body.door, room: body.room, ms: Date.now() - t0 };
  if (!r.ok || !j.data || !j.data[0] || !j.data[0].b64_json) {
    used--;
    await log({ ...ev, kind: 'ai_err', meta: { status: r.status, error: j && j.error && String(j.error.message || '').slice(0, 200) } });
    console.error('openai', r.status, j && j.error && j.error.message);
    return send(502, { error: 'upstream' });
  }
  console.log('render ok', { ms: Date.now() - t0, usage: j.usage || null });
  await log({ ...ev, kind: 'ai_ok', cost_usd: COST, meta: j.usage ? { usage: j.usage } : null });
  return send(200, { image: 'data:image/jpeg;base64,' + j.data[0].b64_json });
};

module.exports.PROMPT = PROMPT;
