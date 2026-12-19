// /api/admin?fn=… – data for /admin and /outreach. Needs X-Admin-Token = ADMIN_TOKEN.
//  GET  fn=stats              – today / month / budget / per door / per day
//  GET  fn=events&limit=100   – the latest events
//  GET  fn=refs               – invite links with how far each store got
//  POST fn=ref_add {name,email,note} → {ref}
//  POST fn=ref_del {ref}
//  GET  fn=store_links         – each store's dashboard link (/store?s=…&k=…)
const isAdmin = require('../lib/auth');
const { enabled, q, clean } = require('../lib/db');
const { STORES, storeKey } = require('../lib/stores');

const BUDGET = +process.env.MONTHLY_BUDGET_USD || 20;
const send = (res, code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); };

async function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function slug(name) {
  const map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sht', ъ: 'a', ь: 'y', ю: 'yu', я: 'ya' };
  return String(name).toLowerCase().split('').map((c) => (map[c] != null ? map[c] : c)).join('').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'shop';
}

module.exports = async function handler(req, res) {
  if (!isAdmin(req)) return send(res, 401, { error: 'token' });
  const fn = String((req.query && req.query.fn) || new URL(req.url, 'http://x').searchParams.get('fn') || '');
  if (fn === 'store_links') {
    const host = 'https://' + (req.headers['x-forwarded-host'] || req.headers.host || 'doors.tiletry.com');
    return send(res, 200, { stores: Object.entries(STORES).map(([id, s]) => ({ id, name: s.name, site: s.site, link: `${host}/store?s=${id}&k=${storeKey(id)}` })) });
  }
  if (!enabled()) return send(res, 503, { error: 'no_db' });
  try {
    if (fn === 'stats') {
      const periods = await q(`
        select
          count(*) filter (where kind='ai_ok' and at >= date_trunc('day', now())) ai_today,
          count(*) filter (where kind='ai_ok' and at >= date_trunc('month', now())) ai_month,
          count(*) filter (where kind='ai_err' and at >= date_trunc('month', now())) err_month,
          coalesce(sum(cost_usd) filter (where at >= date_trunc('day', now())),0) cost_today,
          coalesce(sum(cost_usd) filter (where at >= date_trunc('month', now())),0) cost_month,
          count(distinct visitor) filter (where kind='open' and at >= date_trunc('day', now())) visitors_today,
          count(distinct visitor) filter (where kind='open' and at >= date_trunc('month', now())) visitors_month,
          count(*) filter (where kind='view' and at >= date_trunc('month', now())) views_month,
          count(*) filter (where kind='shop' and at >= date_trunc('month', now())) shop_month,
          count(*) filter (where kind='view' and at >= date_trunc('day', now())) views_today,
          count(*) filter (where kind='shop' and at >= date_trunc('day', now())) shop_today,
          count(*) filter (where kind='widget' and at >= date_trunc('day', now())) widget_today,
          count(*) filter (where kind='button' and at >= date_trunc('day', now())) button_today,
          count(*) filter (where kind='widget' and at >= date_trunc('month', now())) widget_month,
          count(*) filter (where kind='button' and at >= date_trunc('month', now())) button_month,
          count(*) filter (where kind='finish' and at >= date_trunc('month', now())) finish_month,
          count(*) filter (where kind='model' and at >= date_trunc('month', now())) model_month,
          avg(ms) filter (where kind='ai_ok' and at >= now() - interval '7 days') ai_ms
        from dv_events`);
      // per door and kind; /admin turns door ids (fd-<variant> or a product handle) into model and colour names
      const doors = await q(`select door, kind, count(*)::int n from dv_events
        where at >= date_trunc('month', now()) and door is not null and kind in ('open','model','finish','view','shop','download','widget','button','ai_ok')
        group by door, kind`);
      const sizes = await q(`select (meta->>'cm')::int cm, count(*)::int n from dv_events
        where kind='size' and at >= date_trunc('month', now()) and meta ? 'cm' group by 1 order by 1`);
      const days = await q(`select to_char(date_trunc('day', at),'YYYY-MM-DD') d, count(distinct visitor) filter (where kind='open') visitors,
        count(*) filter (where kind='view') views, count(*) filter (where kind='ai_ok') ai, coalesce(sum(cost_usd),0) cost,
        count(*) filter (where kind='widget') widget, count(*) filter (where kind='button') button, count(*) filter (where kind='shop') shop
        from dv_events where at >= now() - interval '30 days' group by 1 order by 1 desc`);
      return send(res, 200, { budget_usd: BUDGET, ...periods.rows[0], doors: doors.rows, sizes: sizes.rows, days: days.rows });
    }
    if (fn === 'events') {
      const limit = Math.min(500, Math.max(1, +(new URL(req.url, 'http://x').searchParams.get('limit')) || 100));
      const r = await q('select id, at, ref, visitor, kind, door, room, ms, cost_usd, meta from dv_events order by at desc limit $1', [limit]);
      return send(res, 200, { events: r.rows });
    }
    if (fn === 'refs') {
      const r = await q(`select r.ref, r.name, r.email, r.note, r.created_at,
          count(distinct e.visitor) filter (where e.kind='open') visitors,
          count(*) filter (where e.kind in ('photo','sample')) photos,
          count(*) filter (where e.kind='photo') own_photos,
          count(*) filter (where e.kind='view') views,
          count(*) filter (where e.kind='ai_ok') ai,
          count(*) filter (where e.kind='download') downloads,
          count(*) filter (where e.kind='shop') shop,
          count(*) filter (where e.kind='button') button,
          count(*) filter (where e.kind='finish') finish,
          max(e.at) last_at
        from dv_refs r left join dv_events e on e.ref = r.ref
        group by r.ref order by coalesce(max(e.at), r.created_at) desc`);
      return send(res, 200, { refs: r.rows });
    }
    if (fn === 'ref_add' && req.method === 'POST') {
      const b = await body(req);
      const name = String(b.name || '').trim().slice(0, 80);
      if (!name) return send(res, 400, { error: 'name' });
      let ref = slug(b.ref || name), n = 1;
      while ((await q('select 1 from dv_refs where ref=$1', [ref])).rowCount) ref = `${slug(b.ref || name)}-${++n}`;
      await q('insert into dv_refs (ref, name, email, note) values ($1,$2,$3,$4)', [ref, name, b.email ? String(b.email).trim().slice(0, 120) : null, b.note ? String(b.note).slice(0, 500) : null]);
      return send(res, 200, { ref });
    }
    if (fn === 'ref_del' && req.method === 'POST') {
      const b = await body(req);
      await q('delete from dv_refs where ref=$1', [String(b.ref || '')]);
      return send(res, 200, { ok: true });
    }
    return send(res, 400, { error: 'fn' });
  } catch (e) {
    console.error('admin', fn, e.message);
    return send(res, 500, { error: 'server' });
  }
};
