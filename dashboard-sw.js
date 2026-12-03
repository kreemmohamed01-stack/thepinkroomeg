/* ============================================================
   THE PINK ROOM — dashboard service worker (new-order alerts)
   Registered only by dashboard pages, scope /dashboard. Receives the
   push sent by api/_lib/push.js when an order is placed:
     - shows a system notification (lock screen / desktop corner) that
       stays until tapped, even with the dashboard closed;
     - tells every open dashboard tab to ring the loud alarm.
   No fetch handler: it never touches page loading or caching.
   ============================================================ */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data && event.data.text() }; }
  const title = data.title || '🛍️ طلب جديد! New order';
  const options = {
    body: data.body || 'A new order just came in.',
    icon: '/favicon-192.png',
    badge: '/favicon-192.png',
    tag: 'order-' + (data.orderId || Date.now()),
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: [500, 200, 500, 200, 500, 200, 800],
    data: { url: data.url || '/dashboard-orders' }
  };
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    tabs.forEach((c) => c.postMessage({ type: 'new-order', payload: data }));
    await self.registration.showNotification(title, options);
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/dashboard-orders';
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of tabs) {
      if (new URL(c.url).pathname.startsWith('/dashboard')) {
        c.postMessage({ type: 'stop-alarm' });
        try { await c.navigate(url); } catch (e) { /* uncontrolled tab: just focus */ }
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
