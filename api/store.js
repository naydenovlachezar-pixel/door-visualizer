// /api/store?s=<store>&k=<key>&period=today|7d|30d|month – the store's own dashboard (/store). Only that store's events
// (ref = the store id, sent by the widget on their site). Days are by Bulgarian time. No visitor ids, no AI, no costs.
const { checkKey, STORES } = require('../lib/stores');
const { enabled, q } = require('../lib/db');

const send = (res, code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex'); res.end(JSON.stringify(obj)); };
const TZ = 'Europe/Sofia';
// where each period starts, as a timestamptz; $2 is the time zone
const FROM = {
  today: `date_trunc('day', now() at time zone $2) at time zone $2`,
  '7d': `(date_trunc('day', now() at time zone $2) - interval '6 days') at time zone $2`,
  '30d': `(date_trunc('day', now() at time zone $2) - interval '29 days') at time zone $2`,
  month: `date_trunc('month', now() at time zone $2) at time zone $2`
};

module.exports = async function handler(req, res) {
  const sp = new URL(req.url, 'http://x').searchParams;
  const id = String(sp.get('s') || '').toLowerCase();
  if (!checkKey(id, sp.get('k'))) return send(res, 401, { error: 'key' });
  if (!enabled()) return send(res, 503, { error: 'no_db' });
  const period = FROM[sp.get('period')] ? sp.get('period') : 'month';
  const from = FROM[period];
  try {
    const tot = await q(`select
        count(distinct visitor) filter (where kind='open') visitors,
        count(*) filter (where kind='widget') widget,
        count(*) filter (where kind='button') button,
        count(*) filter (where kind in ('photo','sample')) photos,
        count(*) filter (where kind='photo') own_photos,
        count(*) filter (where kind='view') views,
        count(*) filter (where kind='finish') finish,
        count(*) filter (where kind='download') downloads,
        count(*) filter (where kind='shop') shop
      from dv_events where ref = $1 and at >= ${from}`, [id, TZ]);
    const doors = await q(`select door, kind, count(*)::int n from dv_events
      where ref = $1 and at >= ${from} and door is not null and kind in ('widget','button','model','finish','view','download','shop')
      group by door, kind`, [id, TZ]);
    const sizes = await q(`select (meta->>'cm')::int cm, count(*)::int n from dv_events
      where ref = $1 and at >= ${from} and kind='size' and meta ? 'cm' group by 1 order by 1`, [id, TZ]);
    // the chart: always the last 30 days, one bar per day (days with nothing are filled in by the page)
    const days = await q(`select to_char(date_trunc('day', at at time zone $2), 'YYYY-MM-DD') d,
        count(distinct visitor) filter (where kind='open')::int visitors, count(*) filter (where kind='view')::int views,
        count(*) filter (where kind='button')::int button, count(*) filter (where kind='shop')::int shop
      from dv_events where ref = $1 and at >= ${FROM['30d']} group by 1 order by 1`, [id, TZ]);
    const today = await q(`select to_char(now() at time zone $1, 'YYYY-MM-DD') d`, [TZ]);
    const t = tot.rows[0];
    for (const k of Object.keys(t)) t[k] = +t[k] || 0;
    return send(res, 200, { store: id, name: STORES[id].name, site: STORES[id].site, period, today: today.rows[0].d,
      totals: t, doors: doors.rows, sizes: sizes.rows, days: days.rows });
  } catch (e) {
    console.error('store', id, e.message);
    return send(res, 500, { error: 'server' });
  }
};
