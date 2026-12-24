/* Visitor statistics: the one queue shared by /api/track (which fills it) and the
   dashboard's Analytics (which empties it before reading, so its figures are current). */
const { sql } = require('./db');
const { createQueue } = require('./track-queue');

/* One batch = one short stretch of database time, however many visitors are in it.
   A batch can be sent twice, so rows that are already there are skipped. */
async function saveBatch(rows) {
  const events = rows.filter(r => r.type !== 'heartbeat'); // an old cached analytics.js still sends them
  const last = new Map();
  for (const r of rows) { const o = last.get(r.sid); if (!o || o.at <= r.at) last.set(r.sid, r); } // the newest view of each visitor
  await sql`
    INSERT INTO active_sessions (session_id, last_seen, path, device_type, country)
    SELECT sid, at, path, device, country
    FROM jsonb_to_recordset(${JSON.stringify([...last.values()])}::jsonb) AS t(sid text, at timestamptz, path text, device text, country text)
    ON CONFLICT (session_id) DO UPDATE SET last_seen = EXCLUDED.last_seen,
      path = EXCLUDED.path, device_type = EXCLUDED.device_type, country = EXCLUDED.country
    WHERE active_sessions.last_seen < EXCLUDED.last_seen`;
  // two servers can save at the same moment: the lock makes the second wait, then see the first one's rows
  if (events.length) await sql.transaction([sql`SELECT pg_advisory_xact_lock(724001)`, sql`
    INSERT INTO analytics_events (created_at, session_id, type, path, product_id, product_name, category, category_name, device_type, browser, country, city)
    SELECT DISTINCT at, sid, type, path, product_id, product_name, category, category_name, device, browser, country, city
    FROM jsonb_to_recordset(${JSON.stringify(events)}::jsonb) AS t(at timestamptz, sid text, type text, path text, product_id text,
      product_name text, category text, category_name text, device text, browser text, country text, city text)
    WHERE NOT EXISTS (SELECT 1 FROM analytics_events e WHERE e.session_id = t.sid AND e.created_at = t.at AND e.type = t.type
      AND e.path IS NOT DISTINCT FROM t.path AND e.product_id IS NOT DISTINCT FROM t.product_id)`]);
}

module.exports = { queue: createQueue(saveBatch), saveBatch };
