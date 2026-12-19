// Postgres for the door visualizer's own stats (Neon from Vercel → Storage, or any Postgres URL).
// Nothing here touches TileTry's database. Tables are created on first use.
const { Pool } = require('pg');

// DATABASE_URL, or the same with the prefix the Vercel integration may add (e.g. STORAGE_DATABASE_URL)
const URL = process.env.DATABASE_URL || process.env.POSTGRES_URL ||
  (Object.entries(process.env).find(([k, v]) => /_(DATABASE_URL|POSTGRES_URL)$/.test(k) && /^postgres/.test(v || '')) || [])[1] || '';
let pool = null, ready = null;

const SCHEMA = `
create table if not exists dv_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  ref text,
  visitor text,
  kind text not null,
  door text,
  room text,
  ms integer,
  cost_usd numeric(10,5),
  meta jsonb
);
create index if not exists dv_events_at on dv_events (at desc);
create index if not exists dv_events_ref on dv_events (ref, at desc);
create table if not exists dv_refs (
  ref text primary key,
  name text not null,
  email text,
  note text,
  created_at timestamptz not null default now()
);`;

function enabled() { return !!URL; }

async function db() {
  if (!URL) throw new Error('no_db');
  if (!pool) pool = new Pool({ connectionString: URL, max: 3, ssl: /localhost|127\.0\.0\.1/.test(URL) ? false : { rejectUnauthorized: false } });
  if (!ready) ready = pool.query(SCHEMA).catch((e) => { ready = null; throw e; });
  await ready;
  return pool;
}

async function q(text, params) { return (await db()).query(text, params); }

const KINDS = new Set(['open', 'photo', 'sample', 'compose', 'view', 'ai_ok', 'ai_err', 'download', 'shop', 'flip', 'model', 'finish', 'size', 'widget', 'button', 'landing']);
const clean = (s, n = 64) => (s == null ? null : String(s).replace(/[^\p{L}\p{N}._ -]/gu, '').slice(0, n) || null);

// Never throws: stats must not break the visualizer.
async function log(ev) {
  if (!URL || !KINDS.has(ev.kind)) return;
  try {
    await q('insert into dv_events (ref, visitor, kind, door, room, ms, cost_usd, meta) values ($1,$2,$3,$4,$5,$6,$7,$8)', [
      clean(ev.ref, 40), clean(ev.visitor, 40), ev.kind, clean(ev.door), clean(ev.room), ev.ms != null ? Math.round(ev.ms) : null,
      ev.cost_usd != null ? ev.cost_usd : null, ev.meta ? JSON.stringify(ev.meta).slice(0, 2000) : null
    ]);
  } catch (e) { console.error('log', e.message); }
}

module.exports = { enabled, q, log, clean, KINDS };
