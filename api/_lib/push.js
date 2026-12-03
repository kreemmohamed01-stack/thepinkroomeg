/* ============================================================
   THE PINK ROOM — dashboard push alerts for new orders
   Web Push (the same thing apps use for phone/desktop notifications):
   every device that pressed "Enable order alerts" in the dashboard is
   stored here, and each new order sends a notification to all of them —
   it shows on the phone's lock screen / the computer's corner even when
   the dashboard is closed. If a dashboard tab IS open, the service
   worker (dashboard-sw.js) also tells it to ring the loud alarm.

   No setup needed: the VAPID key pair (identifies this site to the push
   services) is generated once and kept in the settings table. To pin
   your own keys instead, set VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY in
   Vercel. Optional VAPID_SUBJECT (mailto: or https: contact URL).

   Costs nothing at rest: no polling — the database is only touched when
   an order is placed or a device subscribes.
   ============================================================ */
const webpush = require('web-push');
const { getSetting, setSetting } = require('./settings');

const KEYS_SETTING = 'push_vapid_keys';
const SUBS_SETTING = 'push_subscriptions';
const MAX_SUBS = 30;

let cachedKeys = null;
async function getKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }
  if (cachedKeys) return cachedKeys;
  let keys = await getSetting(KEYS_SETTING, null);
  if (!keys || !keys.publicKey || !keys.privateKey) {
    keys = webpush.generateVAPIDKeys();
    await setSetting(KEYS_SETTING, keys);
  }
  cachedKeys = keys;
  return keys;
}

function subject() {
  const s = process.env.VAPID_SUBJECT;
  if (s && /^(mailto:|https:)/.test(s)) return s;
  if (process.env.GMAIL_USER) return 'mailto:' + process.env.GMAIL_USER;
  return 'https://thepinkroomeg.com';
}

async function getPublicKey() {
  return (await getKeys()).publicKey;
}

function validSub(sub) {
  return sub && typeof sub.endpoint === 'string' && /^https:\/\//.test(sub.endpoint)
    && sub.keys && typeof sub.keys.p256dh === 'string' && typeof sub.keys.auth === 'string';
}

async function addSubscription(sub, label) {
  if (!validSub(sub)) throw new Error('Invalid push subscription.');
  const subs = (await getSetting(SUBS_SETTING, [])).filter(s => s.endpoint !== sub.endpoint);
  subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, label: String(label || '').slice(0, 80), addedAt: Date.now() });
  // newest kept if someone re-enables on many browsers over time
  await setSetting(SUBS_SETTING, subs.slice(-MAX_SUBS));
  return subs.length;
}

async function removeSubscription(endpoint) {
  const subs = await getSetting(SUBS_SETTING, []);
  const next = subs.filter(s => s.endpoint !== endpoint);
  if (next.length !== subs.length) await setSetting(SUBS_SETTING, next);
  return next.length;
}

async function countSubscriptions() {
  return (await getSetting(SUBS_SETTING, [])).length;
}

/* Sends `payload` to every saved device. Devices the push service says are
   gone (404/410 — uninstalled browser, revoked permission) are dropped. */
async function sendToAll(payload) {
  const subs = await getSetting(SUBS_SETTING, []);
  if (!subs.length) return { ok: true, skipped: true, sent: 0 };
  const keys = await getKeys();
  const options = {
    vapidDetails: { subject: subject(), publicKey: keys.publicKey, privateKey: keys.privateKey },
    TTL: 24 * 60 * 60,
    urgency: 'high'
  };
  const body = JSON.stringify(payload);
  const results = await Promise.allSettled(subs.map(s => webpush.sendNotification(s, body, options)));
  const dead = [];
  let sent = 0;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') sent++;
    else if (r.reason && (r.reason.statusCode === 404 || r.reason.statusCode === 410)) dead.push(subs[i].endpoint);
    else console.error('[push] send failed:', r.reason && (r.reason.statusCode || r.reason.message));
  });
  if (dead.length) {
    try { await setSetting(SUBS_SETTING, subs.filter(s => !dead.includes(s.endpoint))); } catch (e) { /* retried next order */ }
  }
  return { ok: sent > 0, sent, total: subs.length, removed: dead.length };
}

const money = (n) => 'EGP ' + Math.round(Number(n) || 0).toLocaleString('en-US');

/* Never throws — a push failure must never affect the order. */
async function pushNewOrder(order) {
  try {
    const name = (order.customer && order.customer.name) || 'Customer';
    const count = (order.items || []).reduce((n, it) => n + (Number(it.qty) || 1), 0);
    return await sendToAll({
      type: 'new-order',
      orderId: order.id,
      title: '🛍️ طلب جديد! New order #' + order.id,
      body: `${name} — ${money(order.pricing && order.pricing.total)} · ${count} item${count === 1 ? '' : 's'}`,
      url: '/dashboard-orders?id=' + encodeURIComponent(order.id)
    });
  } catch (e) {
    console.error('[push] new-order push failed:', e);
    return { ok: false, error: e.message };
  }
}

module.exports = { getPublicKey, addSubscription, removeSubscription, countSubscriptions, sendToAll, pushNewOrder };
