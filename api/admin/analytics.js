/* GET /api/admin/analytics — everything the dashboard's Analytics tab
   needs, in one request.
   GET /api/admin/analytics?action=live — cheap "active right now" count,
   polled every ~10s, kept as its own branch (merged in from what used
   to be api/admin/live.js, to stay under Vercel Hobby's serverless
   function cap) so polling doesn't re-run the heavier queries below.
   GET /api/admin/analytics?action=range&range=today|7d|30d|this_month|last_month|custom[&from=&to=]
   — date-scoped business metrics: revenue/orders/AOV, a rough
   conversion rate, new-vs-returning customers, best/worst sellers,
   order/payment status breakdowns. See "Advanced Analytics". */
const { sql, dbErrorMessage } = require('../_lib/db');
const { requireAuth } = require('../_lib/auth');
const { queue } = require('../_lib/stats');

async function liveCount(req, res) {
  const rows = await sql`SELECT count(*)::int AS active FROM active_sessions WHERE last_seen > now() - interval '1 hour'`;
  return res.status(200).json({ ok: true, active: rows[0].active });
}

/* Days, weeks and months are the shop's own (Cairo, with its summer time), not
   the server's UTC ones, which started "today" at 2 or 3 in the morning. */
const TZ = 'Africa/Cairo';
function cairoDate(d) { // 'YYYY-MM-DD' in Cairo
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function cairoMidnight(ymd) { // the instant that Cairo day starts
  const utc = Date.parse(ymd + 'T00:00:00Z');
  for (const h of [3, 2]) { const t = new Date(utc - h * 3600000); if (cairoDate(t) === ymd) return t; }
  return new Date(utc - 2 * 3600000);
}
function addDays(ymd, n) { return new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }

function resolveRange(query) {
  const now = new Date(), today = cairoDate(now), monthStart = today.slice(0, 8) + '01';
  const lastDays = (n) => cairoMidnight(addDays(today, 1 - n)); // whole days, today included

  switch (query.range) {
    case 'today': return { start: cairoMidnight(today), end: now, label: 'Today' };
    case '7d': return { start: lastDays(7), end: now, label: 'Last 7 days' };
    case 'this_month': return { start: cairoMidnight(monthStart), end: now, label: 'This month' };
    case 'last_month': return { start: cairoMidnight(addDays(monthStart, -1).slice(0, 8) + '01'), end: cairoMidnight(monthStart), label: 'Last month' };
    case 'custom': {
      const ok = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '') && !isNaN(Date.parse(d));
      if (!ok(query.from) || !ok(query.to)) return null;
      return { start: cairoMidnight(query.from), end: cairoMidnight(addDays(query.to, 1)), label: 'Custom range' }; // end is exclusive, so include the whole "to" day
    }
    default: return { start: lastDays(30), end: now, label: 'Last 30 days' };
  }
}

async function rangeAnalytics(req, res) {
  const range = resolveRange(req.query);
  if (!range) return res.status(400).json({ ok: false, error: 'Invalid date range.' });
  const { start, end } = range;

  const [
    orderStats, visitorCount, customerSplit, bestSellers, worstSellers, orderStatusRows, paymentStatusRows,
    deviceRows, countryRows, recentVisitorRows
  ] = await Promise.all([
    sql`
      SELECT count(*)::int AS orders, count(*) FILTER (WHERE payment_status = 'paid')::int AS paid_orders, COALESCE(sum((pricing->>'total')::numeric) FILTER (WHERE payment_status = 'paid'), 0)::float AS revenue
      FROM orders WHERE created_at >= ${start} AND created_at < ${end}
    `,
    sql`
      SELECT count(DISTINCT session_id)::int AS n FROM analytics_events
      WHERE type = 'pageview' AND created_at >= ${start} AND created_at < ${end}
    `,
    sql`
      WITH period_customers AS (
        SELECT customer_email FROM orders
        WHERE created_at >= ${start} AND created_at < ${end} AND customer_email IS NOT NULL AND customer_email != ''
        GROUP BY customer_email
      ),
      first_ever AS (
        SELECT customer_email, min(created_at) AS first_order_at FROM orders
        WHERE customer_email IS NOT NULL AND customer_email != ''
        GROUP BY customer_email
      )
      SELECT
        count(*) FILTER (WHERE fe.first_order_at >= ${start})::int AS new_customers,
        count(*) FILTER (WHERE fe.first_order_at < ${start})::int AS returning_customers
      FROM period_customers pc JOIN first_ever fe ON fe.customer_email = pc.customer_email
    `,
    sql`
      SELECT item->>'id' AS product_id, item->>'name' AS name,
             sum((item->>'qty')::numeric)::int AS qty,
             COALESCE(sum((item->>'qty')::numeric * (item->>'price')::numeric) FILTER (WHERE payment_status = 'paid'), 0)::float AS revenue
      FROM orders, jsonb_array_elements(items) AS item
      WHERE created_at >= ${start} AND created_at < ${end}
      GROUP BY item->>'id', item->>'name'
      ORDER BY qty DESC LIMIT 8
    `,
    sql`
      SELECT item->>'id' AS product_id, item->>'name' AS name,
             sum((item->>'qty')::numeric)::int AS qty
      FROM orders, jsonb_array_elements(items) AS item
      WHERE created_at >= ${start} AND created_at < ${end}
      GROUP BY item->>'id', item->>'name'
      ORDER BY qty ASC LIMIT 8
    `,
    sql`
      SELECT order_status, count(*)::int AS n FROM orders
      WHERE created_at >= ${start} AND created_at < ${end}
      GROUP BY order_status
    `,
    sql`
      SELECT payment_status, count(*)::int AS n FROM orders
      WHERE created_at >= ${start} AND created_at < ${end}
      GROUP BY payment_status
    `,
    sql`
      SELECT COALESCE(device_type, 'unknown') AS device_type, count(DISTINCT session_id)::int AS n
      FROM analytics_events
      WHERE type = 'pageview' AND created_at >= ${start} AND created_at < ${end}
      GROUP BY device_type ORDER BY n DESC
    `,
    sql`
      SELECT COALESCE(country, 'Unknown') AS country, count(DISTINCT session_id)::int AS n
      FROM analytics_events
      WHERE type = 'pageview' AND created_at >= ${start} AND created_at < ${end}
      GROUP BY country ORDER BY n DESC LIMIT 12
    `,
    sql`
      SELECT latest.session_id, latest.device_type, latest.browser, latest.country, latest.city, latest.path, latest.created_at,
             -- heuristic, not a certainty: one single homepage hit from a
             -- desktop outside Egypt looks like an automated scan. A phone, or
             -- anyone in Egypt, who opens the homepage and leaves is a normal
             -- visitor (most people coming from an ad do exactly that)
             (hits.n = 1 AND (latest.path = '/' OR latest.path IS NULL)
              AND COALESCE(latest.device_type, 'desktop') = 'desktop' AND COALESCE(latest.country, '') <> 'EG') AS likely_bot
      FROM (
        SELECT DISTINCT ON (session_id) session_id, device_type, browser, country, city, path, created_at
        FROM analytics_events
        WHERE type = 'pageview' AND created_at >= ${start} AND created_at < ${end}
        ORDER BY session_id, created_at DESC
      ) latest
      JOIN (
        SELECT session_id, count(*)::int AS n
        FROM analytics_events
        WHERE created_at >= ${start} AND created_at < ${end}
        GROUP BY session_id
      ) hits USING (session_id)
      ORDER BY latest.created_at DESC
      LIMIT 25
    `
  ]);

  const orders = orderStats[0].orders;
  const revenue = orderStats[0].revenue;
  const visitors = visitorCount[0].n;

  return res.status(200).json({
    ok: true,
    range: { label: range.label, start: start.getTime(), end: end.getTime() },
    revenue, orders,
    aov: orderStats[0].paid_orders ? revenue / orderStats[0].paid_orders : 0,
    visitors,
    // "conversion" here is a simple orders/visitors ratio, not a true
    // funnel — there's no per-session purchase attribution, just
    // aggregate pageview sessions vs. orders in the same window. Useful
    // as a trend indicator, not a precise rate.
    conversionRate: visitors ? (orders / visitors) * 100 : 0,
    newCustomers: customerSplit[0] ? customerSplit[0].new_customers : 0,
    returningCustomers: customerSplit[0] ? customerSplit[0].returning_customers : 0,
    bestSellers: bestSellers.map(r => ({ productId: r.product_id, name: r.name, qty: r.qty, revenue: r.revenue })),
    worstSellers: worstSellers.map(r => ({ productId: r.product_id, name: r.name, qty: r.qty })),
    orderStatusBreakdown: orderStatusRows.map(r => ({ status: r.order_status, count: r.n })),
    paymentStatusBreakdown: paymentStatusRows.map(r => ({ status: r.payment_status, count: r.n })),
    deviceBreakdown: deviceRows.map(r => ({ device: r.device_type, count: r.n })),
    countryBreakdown: countryRows.map(r => ({ country: r.country, count: r.n })),
    // real, individual visits (not aggregated) — device/browser/country
    // come from the request itself, not anything the visitor claimed,
    // so this is the honest way to sanity-check the traffic is real
    recentVisitors: recentVisitorRows.map(r => ({
      sessionId: r.session_id, device: r.device_type || 'unknown', browser: r.browser || 'Unknown',
      country: r.country || 'Unknown', city: r.city || null, path: r.path, at: new Date(r.created_at).getTime(),
      likelyBot: !!r.likely_bot
    }))
  });
}

module.exports = async (req, res) => {
  const session = requireAuth(req, res);
  if (!session) return;
  if (!sql) return res.status(500).json({ ok: false, error: 'Database is not configured.' });

  // save the visits still waiting first, so every figure below is up to the minute
  try { await queue.drain(); } catch (e) { console.error('[admin/analytics] waiting visits not saved:', e); }

  if (req.query.action === 'live') {
    try { return await liveCount(req, res); }
    catch (e) { console.error('[admin/analytics] live error:', e); return res.status(500).json({ ok: false, error: dbErrorMessage(e, 'Could not load live visitor count.') }); }
  }
  if (req.query.action === 'range') {
    try { return await rangeAnalytics(req, res); }
    catch (e) { console.error('[admin/analytics] range error:', e); return res.status(500).json({ ok: false, error: dbErrorMessage(e, 'Could not load analytics for that range.') }); }
  }

  try {
    const [
      visitorsToday, visitorsWeek, visitorsMonth, pageViews30d,
      monthlySales, visitorTrend, topProducts, topCategories, topAddToCart
    ] = await Promise.all([
      sql`SELECT count(DISTINCT session_id)::int AS n FROM analytics_events WHERE type = 'pageview' AND created_at >= date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo'`,
      sql`SELECT count(DISTINCT session_id)::int AS n FROM analytics_events WHERE type = 'pageview' AND created_at >= date_trunc('week', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo'`,
      sql`SELECT count(DISTINCT session_id)::int AS n FROM analytics_events WHERE type = 'pageview' AND created_at >= date_trunc('month', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo'`,
      sql`SELECT count(*)::int AS n FROM analytics_events WHERE type = 'pageview' AND created_at >= now() - interval '30 days'`,

      sql`
        SELECT to_char(date_trunc('month', gs), 'YYYY-MM') AS month,
               COALESCE(o.revenue, 0)::float AS revenue,
               COALESCE(o.orders, 0)::int AS orders
        FROM generate_series(date_trunc('month', now() AT TIME ZONE 'Africa/Cairo') - interval '11 months', date_trunc('month', now() AT TIME ZONE 'Africa/Cairo'), interval '1 month') AS gs
        LEFT JOIN (
          SELECT date_trunc('month', created_at AT TIME ZONE 'Africa/Cairo') AS month,
                 sum((pricing->>'total')::numeric) FILTER (WHERE payment_status = 'paid') AS revenue,
                 count(*) AS orders
          FROM orders
          WHERE created_at >= (date_trunc('month', now() AT TIME ZONE 'Africa/Cairo') - interval '11 months') AT TIME ZONE 'Africa/Cairo'
          GROUP BY 1
        ) o ON o.month = gs
        ORDER BY 1
      `,

      sql`
        SELECT to_char(date_trunc('day', gs), 'YYYY-MM-DD') AS day, COALESCE(v.visitors, 0)::int AS visitors
        FROM generate_series(date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') - interval '13 days', date_trunc('day', now() AT TIME ZONE 'Africa/Cairo'), interval '1 day') AS gs
        LEFT JOIN (
          SELECT date_trunc('day', created_at AT TIME ZONE 'Africa/Cairo') AS day, count(DISTINCT session_id) AS visitors
          FROM analytics_events
          WHERE type = 'pageview' AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') - interval '13 days') AT TIME ZONE 'Africa/Cairo'
          GROUP BY 1
        ) v ON v.day = gs
        ORDER BY 1
      `,

      sql`
        SELECT product_id, product_name, count(*)::int AS views
        FROM analytics_events
        WHERE type = 'product_view' AND product_id IS NOT NULL AND created_at >= now() - interval '90 days'
        GROUP BY product_id, product_name
        ORDER BY views DESC LIMIT 6
      `,

      sql`
        SELECT category, category_name, count(*)::int AS views
        FROM analytics_events
        WHERE type = 'category_view' AND category IS NOT NULL AND created_at >= now() - interval '90 days'
        GROUP BY category, category_name
        ORDER BY views DESC LIMIT 6
      `,

      sql`
        SELECT product_id, product_name, count(*)::int AS adds
        FROM analytics_events
        WHERE type = 'add_to_cart' AND product_id IS NOT NULL AND created_at >= now() - interval '90 days'
        GROUP BY product_id, product_name
        ORDER BY adds DESC LIMIT 6
      `
    ]);

    return res.status(200).json({
      ok: true,
      visitorsToday: visitorsToday[0].n,
      visitorsWeek: visitorsWeek[0].n,
      visitorsMonth: visitorsMonth[0].n,
      pageViews30d: pageViews30d[0].n,
      monthlySales,
      visitorTrend,
      topProducts,
      topCategories,
      topAddToCart
    });
  } catch (e) {
    console.error('[admin/analytics] error:', e);
    return res.status(500).json({ ok: false, error: dbErrorMessage(e, 'Could not load analytics.') });
  }
};
