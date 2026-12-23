/* Visitor statistics are written in batches. Neon bills for every minute the
   database is awake and it stays awake 5 minutes after each query, so one insert
   per page view kept it running all day. Now a write opens a 90-second window in
   which views are saved at once; after that, views wait in memory and go in
   together half an hour later. Orders and customer details never pass through here. */
const OPEN_MS = 90 * 1000;
const GAP_MS = 30 * 60 * 1000;
const MAX = 1000;

function createQueue(write) {
  let items = [], opened = 0, running = null;

  function flush() {
    if (running) return running.then(flush);
    if (!items.length) return Promise.resolve();
    const batch = items;
    items = [];
    running = Promise.resolve().then(() => write(batch))
      .catch((e) => { console.error('statistics batch:', e.message); items = batch.concat(items).slice(-MAX); })
      .finally(() => { running = null; });
    return running;
  }

  function push(item) {
    items.push(item);
    const age = Date.now() - opened;
    if (age < OPEN_MS) return flush();
    if (age < GAP_MS && items.length < MAX) return Promise.resolve();
    opened = Date.now();
    return flush();
  }

  // the server is being shut down: save what is still waiting
  if (process.env.VERCEL) process.once('SIGTERM', () => { flush().finally(() => process.exit(0)); });
  return { push, flush, size: () => items.length };
}

module.exports = { createQueue };
