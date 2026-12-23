/* POST /api/track — public, no auth (called by every visitor's browser
   via analytics.js). Events are written to Postgres in batches
   (_lib/track-queue.js) so visitors don't keep the database awake;
   recent figures can therefore reach the dashboard up to 30 min late. */
const { sql } = require('./_lib/db');
const { describeVisitor } = require('./_lib/visitor');
const { runRemindersIfDue } = require('./_lib/abandoned');
const { createQueue } = require('./_lib/track-queue');

const VALID_TYPES = ['pageview', 'product_view', 'category_view', 'add_to_cart', 'heartbeat'];
const clip = (s, n) => (s == null ? null : String(s).slice(0, n));

let baseUrl = null;

/* One batch = one short stretch of database time, however many visitors are in it. */
async function saveBatch(rows) {
  const events = rows.filter(r => r.type !== 'heartbeat'); // an old cached analytics.js still sends them
  const last = new Map(rows.map(r => [r.sid, r])); // the newest view of each visitor
  await sql`
    INSERT INTO active_sessions (session_id, last_seen, path, device_type, country)
    SELECT sid, at, path, device, country
    FROM jsonb_to_recordset(${JSON.stringify([...last.values()])}::jsonb) AS t(sid text, at timestamptz, path text, device text, country text)
    ON CONFLICT (session_id) DO UPDATE SET last_seen = GREATEST(active_sessions.last_seen, EXCLUDED.last_seen),
      path = EXCLUDED.path, device_type = EXCLUDED.device_type, country = EXCLUDED.country`;
  if (events.length) await sql`
    INSERT INTO analytics_events (created_at, session_id, type, path, product_id, product_name, category, category_name, device_type, browser, country, city)
    SELECT at, sid, type, path, product_id, product_name, category, category_name, device, browser, country, city
    FROM jsonb_to_recordset(${JSON.stringify(events)}::jsonb) AS t(at timestamptz, sid text, type text, path text, product_id text,
      product_name text, category text, category_name text, device text, browser text, country text, city text)`;

  // while the database is awake anyway: tidy old rows, send any abandoned-cart reminder that is due
  try {
    if (Math.random() < 0.05) await sql`DELETE FROM active_sessions WHERE last_seen < now() - interval '1 day'`;
    if (baseUrl && events.some(r => r.type === 'pageview')) await runRemindersIfDue(baseUrl);
  } catch (e) { console.error('[track] housekeeping failed:', e); }
}
const queue = createQueue(saveBatch);

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }
  if (!sql) return res.status(200).json({ ok: true }); // fail silently — never break the site over analytics

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { return res.status(200).json({ ok: true }); } }
  const { type, sessionId, path, productId, productName, category, categoryName } = body || {};

  if (!sessionId || !VALID_TYPES.includes(type)) return res.status(200).json({ ok: true }); // malformed beacon — ignore, don't error the page

  // server-decided, not client-reported — a scraper can lie about
  // sessionId/type but not about the request it's actually making
  const visitor = describeVisitor(req);
  if (visitor.bot) return res.status(200).json({ ok: true }); // known crawler/script — don't count it at all

  const proto = req.headers['x-forwarded-proto'] || 'https';
  baseUrl = process.env.SITE_URL ? process.env.SITE_URL.replace(/[/]+$/, '') : `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;

  await queue.push({
    at: new Date().toISOString(), type, sid: clip(sessionId, 100), path: clip(path, 300),
    product_id: clip(productId, 100), product_name: clip(productName, 200),
    category: clip(category, 100), category_name: clip(categoryName, 100),
    device: visitor.deviceType, browser: visitor.browser, country: visitor.country, city: visitor.city
  });

  return res.status(200).json({ ok: true });
};
