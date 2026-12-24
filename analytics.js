/* ============================================================
   THE PINK ROOM — lightweight visitor analytics
   Loaded on every customer-facing page (not the dashboard itself).
   Sends a pageview on load and exposes trackEvent() for pages to report product/category views and
   add-to-cart actions. Nothing here is tied to any real identity —
   `sessionId` is a random id kept in this browser's localStorage,
   purely to count unique visitors instead of raw hits.
   ============================================================ */
(function(){
  const KEY = 'tpr_session_id';

  function getSessionId(){
    try {
      let id = localStorage.getItem(KEY);
      if (!id) {
        id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('sid-' + Date.now() + '-' + Math.random().toString(36).slice(2));
        localStorage.setItem(KEY, id);
      }
      return id;
    } catch(e){
      return 'sid-' + Date.now();
    }
  }
  const sessionId = getSessionId();
  // only real shoppers are counted: not browsers signed in to the dashboard, nor automated ones
  let ignore = !!navigator.webdriver;
  try { ignore = ignore || localStorage.getItem('tpr_owner') === '1'; } catch(e){}

  /* Tracking must never compete with rendering for the network or the main
     thread: nothing on the page waits on these calls, and a visitor who
     leaves before the beacon lands was never going to be a useful data
     point anyway. So events fired before first paint are queued and flushed
     once the browser is idle. The script itself still loads normally, so
     window.TPRAnalytics is defined for the inline page scripts that call
     trackEvent() during parse (category and product views). */
  var flushed = false;
  var pending = [];

  function post(type, extra){
    if (ignore) return;
    try {
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({
          type, sessionId, path: location.pathname + location.search
        }, extra || {})),
        keepalive: true // lets the request finish even if the tab closes right after
      }).catch(()=>{});
    } catch(e){}
  }

  function flush(){
    if (flushed) return;
    flushed = true;
    var q = pending; pending = [];
    q.forEach(function(a){ post(a[0], a[1]); });
  }

  function send(type, extra){
    if (flushed) return post(type, extra);
    pending.push([type, extra]);
  }

  send('pageview');

  // Idle is the normal path; the timeout and pagehide are backstops so a busy
  // tab, or one closed immediately, still reports what it queued.
  if ('requestIdleCallback' in window) requestIdleCallback(flush, { timeout: 3000 });
  else setTimeout(flush, 1500);
  addEventListener('pagehide', flush, { once: true });
  document.addEventListener('visibilitychange', function(){ if (document.hidden) flush(); }); // phones often skip pagehide

  /* No heartbeat: each one was a function call plus a database write. The
     dashboard counts the visitors of the last hour from page views alone. */

  window.TPRAnalytics = { trackEvent: send, sessionId };
})();
