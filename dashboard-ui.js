/* ============================================================
   THE PINK ROOM — shared admin dashboard shell
   Injects the sidebar (grouped nav, highlights the current page) and
   mobile topbar into every dashboard-*.html page, the same injection
   pattern shared-ui.js already uses for the storefront. Also centralizes
   auth-checking and the small utilities every module needs, so adding a
   new dashboard page never means re-copying this boilerplate.

   Expected page structure (see any dashboard-*.html for reference):
     <div class="db-shell">
       <div data-dash-sidebar></div>
       <main class="db-main">
         <div data-dash-mobile-topbar></div>
         <div class="db-wrap"> ...page content... </div>
       </main>
     </div>
     <div class="db-toast-wrap" id="dbToastWrap"></div>
   ============================================================ */
(function(){

  const NAV = [
    { group: 'DASHBOARD', items: [
      { href: 'dashboard.html', label: 'Overview', icon: 'home' },
      { href: 'dashboard-analytics.html', label: 'Analytics', icon: 'chart' }
    ]},
    { group: 'STORE', items: [
      { href: 'dashboard-orders.html', label: 'Orders', icon: 'bag' },
      { href: 'dashboard-abandoned-carts.html', label: 'Abandoned Carts', icon: 'cartx' },
      { href: 'dashboard-customers.html', label: 'Customers', icon: 'users' },
      { href: 'dashboard-products.html', label: 'Products', icon: 'box' },
      { href: 'dashboard-catalog.html', label: 'Catalog Structure', icon: 'grid' },
      { href: 'dashboard-inventory.html', label: 'Inventory', icon: 'inventory' },
      { href: 'dashboard-coupons.html', label: 'Coupons', icon: 'tag' },
      { href: 'dashboard-payments.html', label: 'Payments', icon: 'card' },
      { href: 'dashboard-reviews.html', label: 'Reviews', icon: 'star' }
    ]},
    { group: 'SETTINGS', items: [
      { href: 'dashboard-shipping.html', label: 'Shipping', icon: 'truck' },
      { href: 'dashboard-notifications.html', label: 'Notifications', icon: 'bell' },
      { href: 'dashboard-content.html', label: 'Content', icon: 'edit' },
      { href: 'dashboard-store-settings.html', label: 'Store Settings', icon: 'settings' }
    ]}
  ];

  const ICONS = {
    home:  '<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></svg>',
    bag:   '<svg viewBox="0 0 24 24"><path d="M6.5 8h11l.9 12.1a2 2 0 0 1-2 2.15H7.6a2 2 0 0 1-2-2.15L6.5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
    users: '<svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    box:   '<svg viewBox="0 0 24 24"><path d="M21 8 12 3 3 8l9 5 9-5Z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>',
    inventory: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>',
    cartx: '<svg viewBox="0 0 24 24"><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.6 12.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L21 8H6.2"/><path d="M11 9.5l4 4M15 9.5l-4 4"/></svg>',
    tag: '<svg viewBox="0 0 24 24"><path d="M20.59 13.41 13.42 20.6a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>',
    truck: '<svg viewBox="0 0 24 24"><rect x="1" y="7" width="13" height="10" rx="1"/><path d="M14 10h4l3 3v4h-7z"/><circle cx="6" cy="19" r="1.6"/><circle cx="17" cy="19" r="1.6"/></svg>',
    card: '<svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>',
    bell: '<svg viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    star: '<svg viewBox="0 0 24 24"><path d="M12 2.5l3 6.5 7 1-5 5 1.2 7-6.2-3.5-6.2 3.5 1.2-7-5-5 7-1z"/></svg>',
    settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'
  };

  function sidebarHtml(){
    const current = location.pathname.split('/').pop() || 'dashboard.html';
    return `
    <div class="db-sidebar-overlay" id="dbSidebarOverlay"></div>
    <aside class="db-sidebar" id="dbSidebar">
      <a class="db-sidebar-brand" href="dashboard.html">
        <img src="logo-beige.png" alt="The Pink Room">
        <span>Dashboard</span>
      </a>
      <nav class="db-sidebar-nav">
        ${NAV.map(g => `
          <div class="db-sidebar-group">
            <p class="db-sidebar-group-label">${g.group}</p>
            ${g.items.map(it => `<a class="db-sidebar-link ${it.href === current ? 'active' : ''}" href="${it.href}">${ICONS[it.icon] || ''}<span>${it.label}</span></a>`).join('')}
          </div>`).join('')}
      </nav>
      <div class="db-sidebar-foot">
        <button class="db-alerts-btn" id="dbAlertsBtn" type="button" hidden></button>
        <p class="db-sidebar-user" id="dbUsername"></p>
        <button class="db-logout" id="btnLogout">
          <svg viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
          SIGN OUT
        </button>
      </div>
    </aside>`;
  }

  function mobileTopbarHtml(){
    return `
    <header class="db-mobile-topbar">
      <button class="db-mobile-menu-btn" id="dbMobileMenuBtn" aria-label="Menu">
        <svg viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
      </button>
      <img src="logo-beige.png" alt="The Pink Room" style="height:22px">
      <span style="width:34px"></span>
    </header>`;
  }

  const sidebarHost = document.querySelector('[data-dash-sidebar]');
  if (sidebarHost) sidebarHost.outerHTML = sidebarHtml();
  const topbarHost = document.querySelector('[data-dash-mobile-topbar]');
  if (topbarHost) topbarHost.outerHTML = mobileTopbarHtml();

  const $ = id => document.getElementById(id);
  const sidebar = $('dbSidebar');
  const sidebarOverlay = $('dbSidebarOverlay');

  function openSidebar(){ sidebar.classList.add('open'); sidebarOverlay.classList.add('open'); }
  function closeSidebar(){ sidebar.classList.remove('open'); sidebarOverlay.classList.remove('open'); }
  const menuBtn = $('dbMobileMenuBtn');
  if (menuBtn) menuBtn.addEventListener('click', openSidebar);
  if (sidebarOverlay) sidebarOverlay.addEventListener('click', closeSidebar);

  const logoutBtn = $('btnLogout');
  if (logoutBtn) logoutBtn.addEventListener('click', async ()=>{
    try { await fetch('/api/admin/auth?action=logout', { method: 'POST' }); } catch(e){}
    location.href = 'dashboard-login.html';
  });

  /* ---------- shared utils ---------- */
  const money = n => 'EGP ' + Math.round(Number(n) || 0).toLocaleString('en-US');
  const fmtDate = ts => new Date(ts).toLocaleDateString('en-US', { day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
  const fmtDateShort = ts => new Date(ts).toLocaleDateString('en-US', { day:'numeric', month:'short', year:'numeric' });
  function escHtml(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  const escAttr = escHtml;

  /* ---------- toasts (success/error feedback, used across every module) ---------- */
  function toast(message, type){
    let wrap = $('dbToastWrap');
    if (!wrap){
      wrap = document.createElement('div');
      wrap.className = 'db-toast-wrap';
      wrap.id = 'dbToastWrap';
      document.body.appendChild(wrap);
    }
    const el = document.createElement('div');
    el.className = 'db-toast' + (type ? ' ' + type : '');
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(()=>{ el.style.opacity = '0'; el.style.transition = 'opacity .3s ease'; setTimeout(()=> el.remove(), 300); }, 3200);
  }

  /* ---------- auth guard ----------
     Every dashboard page calls DashUI.requireAuth(username => { ...init the page... }).
     Redirects to login if not signed in; never resolves in that case. */
  async function requireAuth(onReady){
    let d;
    try {
      const r = await fetch('/api/admin/auth?action=session', { cache: 'no-store', credentials: 'same-origin' });
      d = await r.json();
    } catch(e){
      // Network/server hiccup: do NOT bounce to login (that looks like "pages won't load").
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(28,26,23,.92);color:#fff;font-family:Poppins,sans-serif;text-align:center;padding:24px';
      box.innerHTML = '<div><p style="font-size:16px;margin:0 0 6px">Could not reach the server.</p><p style="font-size:13px;opacity:.7;margin:0 0 16px">Check your connection, then try again.</p><button id="dbRetry" style="padding:10px 22px;border:0;border-radius:6px;background:#fff;color:#1c1a17;font-weight:600;cursor:pointer">RETRY</button></div>';
      document.body.appendChild(box);
      $('dbRetry').addEventListener('click', () => location.reload());
      return;
    }
    try {
      if (!d.signedIn){ location.href = 'dashboard-login.html'; return; }
      try { localStorage.setItem('tpr_owner', '1'); } catch(e){} // the shop's own browsing stays out of the visitor figures (analytics.js)
      const el = $('dbUsername');
      if (el) el.textContent = d.username || '';
      ALERTS.init();
      if (typeof onReady === 'function') onReady(d.username);
    } catch(e){
      console.error('Dashboard init failed:', e);
      toast('Page failed to start: ' + (e && e.message || e), 'bad');
    }
  }

  /* ============================================================
     NEW-ORDER ALERTS — loud alarm + system notification
     Push (api/_lib/push.js → dashboard-sw.js) does the work: the phone /
     computer shows a notification even with the dashboard closed, and any
     open dashboard tab rings a loud alarm with a big banner until someone
     taps it. Where push isn't available (iPhone Safari not added to the
     Home Screen, or notifications blocked) an open dashboard tab checks for
     new orders once a minute instead and still rings the alarm.
     ============================================================ */
  const ALERTS = (function(){
    const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    const chan = ('BroadcastChannel' in window) ? new BroadcastChannel('tpr-order-alerts') : null;
    let swReg = null, audioCtx = null, alarmTimer = null, alarmStopAt = 0, titleTimer = null;
    const baseTitle = document.title;

    // PWA bits so the dashboard can be added to the iPhone/Android home screen
    // (iPhone only allows push for home-screen web apps).
    [['link', { rel: 'manifest', href: '/dashboard.webmanifest' }],
     ['meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }],
     ['meta', { name: 'mobile-web-app-capable', content: 'yes' }],
     ['meta', { name: 'apple-mobile-web-app-title', content: 'Pink Room' }],
     ['meta', { name: 'theme-color', content: '#1c1a17' }]].forEach(([tag, attrs]) => {
      const el = document.createElement(tag);
      Object.keys(attrs).forEach(k => el.setAttribute(k, attrs[k]));
      document.head.appendChild(el);
    });

    /* ---------- sound: synthesized, no file to load, as loud as the device allows ---------- */
    function ctx(){
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(()=>{});
      return audioCtx;
    }
    // browsers only allow sound after the page has been touched once
    const unlock = () => { const c = ctx(); if (c) { const b = c.createBuffer(1, 1, 22050); const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } };
    ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, unlock, { once: true, capture: true }));

    function beep(c, t, freq, dur){
      const master = c.createGain();
      master.gain.setValueAtTime(0.0001, t);
      master.gain.exponentialRampToValueAtTime(1, t + 0.01);
      master.gain.setValueAtTime(1, t + dur - 0.04);
      master.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const comp = c.createDynamicsCompressor();
      master.connect(comp); comp.connect(c.destination);
      // square + an octave-up sine: harsh enough to cut through a room
      [['square', freq, 0.6], ['sine', freq * 2, 0.4]].forEach(([type, f, g]) => {
        const o = c.createOscillator(), og = c.createGain();
        o.type = type; o.frequency.setValueAtTime(f, t); og.gain.value = g;
        o.connect(og); og.connect(master); o.start(t); o.stop(t + dur + 0.02);
      });
    }
    function ringOnce(){
      const c = ctx(); if (!c) return;
      const t = c.currentTime + 0.02;
      // rising "ding-ding-ding — DING" pattern, ~1.3s
      beep(c, t,        988, 0.16);
      beep(c, t + 0.22, 1319, 0.16);
      beep(c, t + 0.44, 988, 0.16);
      beep(c, t + 0.66, 1568, 0.45);
    }
    function startAlarm(seconds){
      alarmStopAt = Date.now() + (seconds || 60) * 1000;
      if (alarmTimer) return;
      ringOnce();
      if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 800]);
      alarmTimer = setInterval(() => {
        if (Date.now() > alarmStopAt) return stopAlarm();
        ringOnce();
        if (navigator.vibrate) navigator.vibrate([400, 150, 400]);
      }, 1800);
      let on = false;
      titleTimer = setInterval(() => { on = !on; document.title = on ? '🔔 طلب جديد! NEW ORDER' : baseTitle; }, 900);
    }
    function stopAlarm(fromOtherTab){
      if (alarmTimer) clearInterval(alarmTimer);
      if (titleTimer) clearInterval(titleTimer);
      alarmTimer = titleTimer = null;
      document.title = baseTitle;
      if (navigator.vibrate) navigator.vibrate(0);
      const b = $('dbOrderAlert'); if (b) b.remove();
      if (!fromOtherTab && chan) chan.postMessage({ type: 'stop' });
    }
    if (chan) chan.onmessage = (e) => { if (e.data && e.data.type === 'stop') stopAlarm(true); };

    function showBanner(p){
      const old = $('dbOrderAlert'); if (old) old.remove();
      const el = document.createElement('div');
      el.id = 'dbOrderAlert';
      el.className = 'db-order-alert';
      el.setAttribute('role', 'alertdialog');
      el.innerHTML = `
        <div class="db-order-alert-card">
          <div class="db-order-alert-bell">🛍️</div>
          <h2>طلب جديد!<span>New order${p.orderId && p.orderId !== 'TEST' ? ' #' + escHtml(p.orderId) : ''}</span></h2>
          <p>${escHtml(p.body || '')}</p>
          <div class="db-order-alert-actions">
            <a class="db-oa-btn" id="dbOrderAlertView" href="${escAttr(p.url || '/dashboard-orders')}">VIEW ORDER</a>
            <button class="db-oa-btn ghost" id="dbOrderAlertStop" type="button">STOP SOUND</button>
          </div>
        </div>`;
      document.body.appendChild(el);
      $('dbOrderAlertStop').addEventListener('click', () => stopAlarm());
      $('dbOrderAlertView').addEventListener('click', () => stopAlarm());
    }

    function onNewOrder(p){
      p = p || {};
      showBanner(p);
      startAlarm(p.test ? 8 : 60);
      if (!p.test) window.dispatchEvent(new CustomEvent('dash:new-order', { detail: p }));
    }

    /* ---------- push subscription ---------- */
    function b64ToBytes(b64){
      const pad = '='.repeat((4 - b64.length % 4) % 4);
      const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
      return Uint8Array.from(raw, ch => ch.charCodeAt(0));
    }
    async function currentSub(){
      if (!swReg) return null;
      try { return await swReg.pushManager.getSubscription(); } catch(e){ return null; }
    }
    function deviceLabel(){
      const ua = navigator.userAgent;
      const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Device';
      const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
      return os + ' · ' + br;
    }
    async function enable(){
      unlock();
      if (!pushSupported){
        const ios = /iPhone|iPad/.test(navigator.userAgent);
        toast(ios ? 'On iPhone: tap Share → "Add to Home Screen", open the dashboard from there, then enable alerts.' : 'This browser can\'t show notifications — keep this tab open and the alarm will still ring.', 'bad');
        return false;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted'){ toast('Notifications are blocked — allow them for this site in the browser settings.', 'bad'); return false; }
      const kr = await fetch('/api/admin/settings?action=push-key'); const kd = await kr.json();
      if (!kd.ok) throw new Error(kd.error || 'Could not get the push key.');
      let sub = await currentSub();
      const key = b64ToBytes(kd.publicKey);
      if (sub && sub.options && sub.options.applicationServerKey){
        const cur = new Uint8Array(sub.options.applicationServerKey);
        if (cur.length !== key.length || cur.some((v, i) => v !== key[i])){ await sub.unsubscribe(); sub = null; }
      }
      if (!sub) sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const r = await fetch('/api/admin/settings?action=push-subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), label: deviceLabel() })
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'Could not turn alerts on.');
      return true;
    }
    async function disable(){
      const sub = await currentSub();
      if (sub){
        await fetch('/api/admin/settings?action=push-unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(()=>{});
        await sub.unsubscribe().catch(()=>{});
      }
    }
    async function test(){
      unlock();
      const r = await fetch('/api/admin/settings?action=push-test', { method: 'POST' });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'No device received the test.');
      return d;
    }
    async function status(){
      if (!pushSupported) return { supported: false, on: false };
      const sub = await currentSub();
      return { supported: true, permission: Notification.permission, on: !!sub && Notification.permission === 'granted' };
    }

    /* ---------- fallback: check once a minute while a dashboard tab is open ---------- */
    let pollTimer = null, lastSeenId = null;
    async function pollLatest(){
      try {
        const r = await fetch('/api/admin/orders?action=latest');
        const d = await r.json();
        if (!d.ok || !d.latest) return;
        if (lastSeenId && d.latest.id !== lastSeenId){
          onNewOrder({ orderId: d.latest.id, body: `${d.latest.customerName || 'Customer'} — ${money(d.latest.total)}`, url: '/dashboard-orders?id=' + encodeURIComponent(d.latest.id) });
          if ('Notification' in window && Notification.permission === 'granted'){
            try { new Notification('🛍️ طلب جديد! New order #' + d.latest.id, { body: (d.latest.customerName || '') + ' — ' + money(d.latest.total), icon: '/favicon-192.png', requireInteraction: true }); } catch(e){}
          }
        }
        lastSeenId = d.latest.id;
      } catch(e){ /* try again next minute */ }
    }
    function startFallbackPoll(){ if (pollTimer) return; pollLatest(); pollTimer = setInterval(pollLatest, 600000); }
    function stopFallbackPoll(){ if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

    /* ---------- sidebar button ---------- */
    async function refreshButton(){
      const btn = $('dbAlertsBtn'); if (!btn) return;
      const st = await status();
      btn.hidden = false;
      btn.classList.toggle('on', st.on);
      btn.innerHTML = st.on
        ? '<span class="dot"></span>ORDER ALERTS ON · TEST'
        : '<span class="dot"></span>ENABLE ORDER ALERTS';
      if (st.on) stopFallbackPoll(); else startFallbackPoll();
      window.dispatchEvent(new CustomEvent('dash:alerts-status', { detail: st }));
    }
    async function onButton(){
      const btn = $('dbAlertsBtn');
      btn.disabled = true;
      try {
        const st = await status();
        if (st.on){ const d = await test(); toast(`Test sent to ${d.sent} device${d.sent === 1 ? '' : 's'}.`, 'ok'); }
        else if (await enable()){ toast('Order alerts are on for this device. 🔔', 'ok'); }
      } catch(e){ toast(e.message, 'bad'); }
      finally { btn.disabled = false; refreshButton(); }
    }

    async function init(){
      const btn = $('dbAlertsBtn');
      if (btn) btn.addEventListener('click', onButton);
      if ('serviceWorker' in navigator){
        try {
          swReg = await navigator.serviceWorker.register('/dashboard-sw.js', { scope: '/dashboard' });
          navigator.serviceWorker.addEventListener('message', (e) => {
            const m = e.data || {};
            if (m.type === 'new-order') onNewOrder(m.payload);
            if (m.type === 'stop-alarm') stopAlarm();
          });
          await navigator.serviceWorker.ready;
        } catch(e){ swReg = null; }
      }
      refreshButton();
    }

    return { init, enable, disable, test, status, refreshButton, ring: () => onNewOrder({ test: true, body: 'This is how a new order will sound.' }), stop: () => stopAlarm() };
  })();

  window.DashUI = { requireAuth, money, fmtDate, fmtDateShort, escHtml, escAttr, toast, closeSidebar, alerts: ALERTS };
})();
