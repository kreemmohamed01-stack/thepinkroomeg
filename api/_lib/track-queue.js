/* Visitor statistics are written in batches: Neon bills for every minute the
   database is awake and it stays awake 5 minutes after each query, so one insert
   per page view would keep it running all day.

   Views waiting for the next batch are kept in Vercel's Runtime Cache, NOT only in
   this server's memory: Vercel freezes and discards servers without warning, and
   views that lived in memory were lost with them (the visitor count got stuck).
   Each server writes only its own list, so two servers never overwrite each other.
   A batch is saved every 30 minutes of traffic, and always when the dashboard opens
   (drain). If the cache is missing or fails, views go straight to the database:
   costlier, never lost. `write` must ignore rows it has already saved. */
const crypto = require('crypto');

const GAP_MS = 30 * 60 * 1000;
const MAX = 400;
const KEEP_S = 3 * 86400;
const SAFE_MS = 60 * 1000;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function runtimeCache() {
  try {
    const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
    const shared = ctx?.cache || (process.env.RUNTIME_CACHE_ENDPOINT && process.env.RUNTIME_CACHE_HEADERS);
    return shared ? require('@vercel/functions').getCache({ namespace: 'stats' }) : null; // its in-memory stand-in would lose views
  } catch (e) { return null; }
}

function createQueue(write, { getCache = runtimeCache, now = Date.now } = {}) {
  const id = crypto.randomUUID();
  let mine = [], proven = false, draining = null, chain = Promise.resolve();
  const opts = { ttl: KEEP_S };

  // one unreadable row must not hold back the rest
  async function save(rows) {
    if (!rows.length) return;
    try { await write(rows); } catch (e) {
      if (!/^2[23]/.test(String(e && e.code))) throw e; // the database itself failed: keep everything
      if (rows.length === 1) { console.error('statistics: row skipped:', e.message); return; }
      const half = rows.length >> 1;
      await save(rows.slice(0, half));
      await save(rows.slice(half));
    }
  }

  async function register(cache) {
    for (let i = 0; i < 4; i++) {
      const ids = (await cache.get('ids')) || {};
      if (ids[id] && now() - ids[id] < 3600 * 1000) return true;
      const live = Object.fromEntries(Object.entries(ids).filter(([, t]) => now() - t < KEEP_S * 1000));
      await cache.set('ids', { ...live, [id]: now() }, opts);
      await pause(40 + Math.random() * 80); // another new server may have written at the same moment
    }
    return !!((await cache.get('ids')) || {})[id];
  }

  async function drainNow(cache) {
    const started = now();
    const prev = (await cache.get('drained')) || 0;
    // a server signs in again every hour, so one silent since before the last save has nothing new
    const ids = Object.entries((await cache.get('ids')) || {}).filter(([, t]) => t > prev - 3600 * 1000 - 2 * SAFE_MS).map(([k]) => k);
    const lists = await Promise.all(ids.map((k) => cache.get('q:' + k)));
    const rows = lists.flatMap((l) => (Array.isArray(l) ? l : [])).filter((r) => Date.parse(r.at) > prev - 2 * SAFE_MS);
    await save(rows);
    await cache.set('drained', started, opts);
  }
  function drain() {
    const cache = getCache();
    if (!cache) return Promise.resolve();
    return draining ||= drainNow(cache).finally(() => { draining = null; });
  }

  async function pushOne(item) {
    const cache = getCache();
    if (!cache) { await save([item]); return 'saved'; }
    try {
      const drained = (await cache.get('drained')) || 0;
      mine = mine.filter((r) => Date.parse(r.at) > drained - SAFE_MS); // already in the database
      mine.push(item);
      await cache.set('q:' + id, mine, opts);
      if (!(await register(cache))) throw new Error('not registered');
      if (!proven) { // trust the cache only after reading the view back
        const back = await cache.get('q:' + id);
        if (!Array.isArray(back) || !back.some((r) => r.at === item.at)) throw new Error('read-back failed');
        proven = true;
      }
      if (now() - drained > GAP_MS || mine.length >= MAX) {
        const lock = (await cache.get('lock')) || 0;
        if (now() - lock > 20000) { await cache.set('lock', now(), opts); await drain(); return 'saved'; }
      }
      return 'waiting';
    } catch (e) {
      proven = false;
      console.error('statistics cache:', e.message);
      await save([item]);
      return 'saved';
    }
  }
  // one at a time per server, so its list is never written out of order
  function push(item) {
    const run = chain.then(() => pushOne(item));
    chain = run.catch(() => {});
    return run;
  }

  return { push, drain };
}

module.exports = { createQueue };
