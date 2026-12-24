/* POST /api/track — public, no auth (called by every visitor's browser
   via analytics.js). Events are written to Postgres in batches
   (_lib/track-queue.js) so visitors don't keep the database awake; the
   dashboard saves whatever is still waiting before it reads. */
const { sql } = require('./_lib/db');
const { describeVisitor } = require('./_lib/visitor');
const { runRemindersIfDue } = require('./_lib/abandoned');
const { queue } = require('./_lib/stats');

const VALID_TYPES = ['pageview', 'product_view', 'category_view', 'add_to_cart', 'heartbeat'];
const clip = (s, n) => (s == null ? null : String(s).replace(/\u0000/g, '').slice(0, n));

/* While the database is awake anyway: tidy old rows, send any abandoned-cart reminder that is due. */
async function housekeeping(baseUrl) {
  try {
    if (Math.random() < 0.05) await sql`DELETE FROM active_sessions WHERE last_seen < now() - interval '1 day'`;
    await runRemindersIfDue(baseUrl);
  } catch (e) { console.error('[track] housekeeping failed:', e); }
}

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
  const baseUrl = process.env.SITE_URL ? process.env.SITE_URL.replace(/[/]+$/, '') : `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;

  let saved;
  try { saved = await queue.push({
    at: new Date().toISOString(), type, sid: clip(sessionId, 100), path: clip(path, 300),
    product_id: clip(productId, 100), product_name: clip(productName, 200),
    category: clip(category, 100), category_name: clip(categoryName, 100),
    device: visitor.deviceType, browser: visitor.browser, country: visitor.country, city: visitor.city
  }); } catch (e) { console.error('[track] not saved:', e); saved = 'failed'; }
  res.setHeader('X-Stats', saved); // waiting = in the cache, saved = in the database
  if (saved === 'saved' && type === 'pageview') await housekeeping(baseUrl);

  return res.status(200).json({ ok: true });
};
