/* Shared DB client for every /api/*.js function.
   Uses the pooled connection (POSTGRES_URL / DATABASE_URL, both point at
   the same "-pooler" endpoint) — this is normal request traffic, not a
   schema migration, so pooled is correct here (see db/migrate.js for why
   migrations use the unpooled string instead). */
const { neon } = require('@neondatabase/serverless');

const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!connectionString) {
  // Fails loudly at call time (not at import time) so a single missing env
  // var doesn't take down every function's cold start — see callers.
  console.error('DATABASE_URL / POSTGRES_URL is not set.');
}

const sql = connectionString ? neon(connectionString) : null;

/* Turns a database failure into a message the shop owner can act on,
   instead of a generic "Something went wrong.". Only failures of the
   database itself (quota, unreachable, wrong password) are named — any
   other error returns `fallback`, so no query text or data ever leaks. */
function dbErrorMessage(e, fallback) {
  const msg = String((e && (e.message || e)) || '').toLowerCase();
  if (/quota|compute time|data transfer|exceeded|limit has been reached|project.*suspended|endpoint is disabled/.test(msg)) {
    return 'Database limit reached: the Neon database has used up its plan allowance (usually free-plan compute hours for this month). Open console.neon.tech → the project → Billing/Usage to upgrade or wait for the monthly reset. The site cannot read or save orders until then.';
  }
  if (/password authentication failed|role .* does not exist|database .* does not exist|invalid connection string|no such host|enotfound/.test(msg)) {
    return 'Database connection is misconfigured: check DATABASE_URL / POSTGRES_URL in Vercel → Settings → Environment Variables (it may have been reset or rotated in Neon).';
  }
  if (/fetch failed|econnrefused|econnreset|etimedout|timeout|network|503|502|couldn\'t connect|could not connect/.test(msg)) {
    return 'The database is not responding right now (Neon may be down or waking up). Press Refresh in a minute; if it keeps failing check status.neon.tech.';
  }
  return fallback;
}

module.exports = { sql, dbErrorMessage };
