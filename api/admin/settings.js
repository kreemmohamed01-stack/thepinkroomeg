/* ============================================================
   THE PINK ROOM — admin settings API (auth required)
   Generic key/value store: GET lists everything (or one ?key=),
   PUT/POST upserts one { key, value }. One file for every settings-like
   feature (shipping now; general/SEO/social/notification templates in
   later phases) instead of a new table + file per feature.
   ============================================================ */
const { sql, dbErrorMessage } = require('../_lib/db');
const { requireAuth } = require('../_lib/auth');
const { purgeOnWrite } = require('../_lib/cdn');
const push = require('../_lib/push');
const { sendTestEmail, getEmailLog } = require('../_lib/notify');

/* Dashboard new-order alerts (see api/_lib/push.js):
   GET  ?action=push-key          — VAPID public key + how many devices are on
   POST ?action=push-subscribe    — { subscription, label } save this device
   POST ?action=push-unsubscribe  — { endpoint } remove this device
   POST ?action=push-test         — send a test alert to every device */
async function handlePush(req, res, action) {
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  if (action === 'push-key' && req.method === 'GET') {
    return res.status(200).json({ ok: true, publicKey: await push.getPublicKey(), devices: await push.countSubscriptions() });
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  if (action === 'push-subscribe') {
    try {
      const devices = await push.addSubscription(body.subscription, body.label);
      return res.status(200).json({ ok: true, devices });
    } catch (e) {
      if (/Invalid push subscription/.test(e.message)) return res.status(400).json({ ok: false, error: e.message });
      throw e;
    }
  }
  if (action === 'push-unsubscribe') {
    return res.status(200).json({ ok: true, devices: await push.removeSubscription(String(body.endpoint || '')) });
  }
  if (action === 'push-test') {
    const r = await push.sendToAll({
      type: 'new-order', test: true, orderId: 'TEST',
      title: '🛍️ طلب جديد! (Test alert)',
      body: 'This is how a new order will look and sound.',
      url: '/dashboard-orders'
    });
    return res.status(200).json({ ok: true, ...r });
  }
  return res.status(400).json({ ok: false, error: 'Unknown action.' });
}

async function listSettings(req, res) {
  if (req.query.key) {
    if (String(req.query.key).startsWith('push_')) return res.status(404).json({ ok: false, error: 'Setting not found.' });
    const rows = await sql`SELECT key, value, updated_at FROM settings WHERE key = ${req.query.key}`;
    if (!rows.length) return res.status(404).json({ ok: false, error: 'Setting not found.' });
    return res.status(200).json({ ok: true, key: rows[0].key, value: rows[0].value, updatedAt: new Date(rows[0].updated_at).getTime() });
  }
  const rows = await sql`SELECT key, value, updated_at FROM settings ORDER BY key ASC`;
  const settings = {};
  // push keys/devices are internal (the VAPID private key never leaves the server)
  rows.forEach(r => { if (!r.key.startsWith('push_')) settings[r.key] = r.value; });
  return res.status(200).json({ ok: true, settings });
}

async function saveSetting(req, res) {
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { return res.status(400).json({ ok: false, error: 'Invalid JSON body.' }); } }
  const { key, value } = body || {};
  if (!key || !String(key).trim()) return res.status(400).json({ ok: false, error: 'Missing setting key.' });
  if (String(key).startsWith('push_')) return res.status(400).json({ ok: false, error: 'Reserved setting key.' });
  if (value === undefined) return res.status(400).json({ ok: false, error: 'Missing setting value.' });

  await sql`
    INSERT INTO settings (key, value, updated_at) VALUES (${key}, ${JSON.stringify(value)}::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(value)}::jsonb, updated_at = now()
  `;
  return res.status(200).json({ ok: true });
}

module.exports = purgeOnWrite(async (req, res) => {
  const session = requireAuth(req, res);
  if (!session) return;
  if (!sql) return res.status(500).json({ ok: false, error: 'Database is not configured.' });

  try {
    const action = String(req.query.action || '');
    if (action.startsWith('push-')) return await handlePush(req, res, action);
    if (action === 'email-log' && req.method === 'GET') return res.status(200).json({ ok: true, log: await getEmailLog(30) });
    if (action === 'email-test' && req.method === 'POST') return res.status(200).json({ ok: true, result: await sendTestEmail(), log: await getEmailLog(30) });
    if (req.method === 'GET') return await listSettings(req, res);
    if (req.method === 'POST' || req.method === 'PUT') return await saveSetting(req, res);
    res.setHeader('Allow', 'GET, POST, PUT');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  } catch (e) {
    console.error('[admin/settings] error:', e);
    return res.status(500).json({ ok: false, error: dbErrorMessage(e, 'Something went wrong.') });
  }
});
