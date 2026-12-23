/* Public reads are kept on Vercel's CDN for hours under one tag, so visitors
   don't wake the Neon database. Any dashboard save, and every order, clears
   that tag, so the site shows the change on the next page load.
   If the purge service isn't available, the old short lifetime is used instead,
   so an edit can never be stuck behind a long cache. */
const TAG = 'store';
const LONG = 6 * 3600;

const canPurge = () => {
  try { return !!globalThis[Symbol.for('@vercel/request-context')].get().purge; } catch (e) { return false; }
};

/* fallback: seconds to cache when purging isn't available (0 = don't cache)
   browser:  seconds the browser may reuse its own copy
   until:    timestamp (ms) at which this data changes by itself, e.g. a sale ending */
function cdnCache(res, { ttl = LONG, fallback = 60, browser = 0, until = null } = {}) {
  let t = canPurge() ? ttl : fallback;
  if (until) t = Math.min(t, Math.max(30, Math.ceil((until - Date.now()) / 1000)));
  res.setHeader('Cache-Control', t ? `public, max-age=${browser}, must-revalidate` : 'no-store');
  if (!t) return;
  res.setHeader('Vercel-CDN-Cache-Control', `max-age=${t}, stale-while-revalidate=86400`);
  res.setHeader('Vercel-Cache-Tag', TAG);
  res.setHeader('X-Store-Cache', `${t}s`);
}

async function purgeStore() {
  if (!canPurge()) return;
  try {
    const { dangerouslyDeleteByTag } = require('@vercel/functions');
    await Promise.race([dangerouslyDeleteByTag(TAG), new Promise((r) => setTimeout(r, 4000))]);
  } catch (e) { console.error('store cache purge:', e.message); }
}

/* Wraps an API handler: a successful write clears the CDN copy before the answer is sent. */
function purgeOnWrite(handler, applies = () => true) {
  return async (req, res) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS' || !applies(req)) return handler(req, res);
    const send = res.json.bind(res);
    let sent = null;
    res.json = (data) => {
      if (res.statusCode >= 400) return send(data);
      sent = purgeStore().then(() => send(data));
      return res;
    };
    await handler(req, res);
    if (sent) await sent;
  };
}

module.exports = { cdnCache, purgeStore, purgeOnWrite, canPurge };
