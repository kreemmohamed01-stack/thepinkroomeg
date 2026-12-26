/* ============================================================
   RAMADAN SEASON — one place for the dates. Everything Ramadan on the
   storefront (home strip, hero crescent + lanterns) turns itself on and
   off from these, so nothing needs editing by hand each season.
   Update the dates once a year (Ramadan moves ~11 days earlier yearly).
   ============================================================ */
window.TPR_RAMADAN = (function(){
  const SHOW_FROM      = '2026-12-01'; // Ramadan decor starts appearing
  const RAMADAN_START  = '2027-02-08'; // 1 Ramadan 1448 (expected)
  const EID            = '2027-03-10'; // Eid al-Fitr (expected)
  const SHOW_UNTIL     = '2027-03-13'; // last day of Eid decor
  const CHRISTMAS_UNTIL= '2027-01-07'; // Coptic Christmas — Christmas strip ends after this
  const today = () => { // calendar date in Cairo, as YYYY-MM-DD
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()); }
    catch (e) { return new Date().toISOString().slice(0, 10); }
  };
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  const tr = (k, fb) => { const I = window.TPR_I18N, v = I && I.t && I.t(k); return (!v || v === k) ? fb : v; };
  function phase(){
    const d = today();
    if (d < SHOW_FROM || d > SHOW_UNTIL) return 'off';
    if (d < RAMADAN_START) return 'pre';
    if (d < EID) return 'ramadan';
    return 'eid';
  }
  function countdownText(){
    const d = today(), p = phase();
    if (p === 'pre') {
      const n = days(d, RAMADAN_START);
      return n === 1 ? tr('ramDayTo', '1 day to Ramadan') : tr('ramDaysTo', '{n} days to Ramadan').replace('{n}', n);
    }
    if (p === 'ramadan') {
      if (d === RAMADAN_START) return tr('ramToday', 'Ramadan begins today');
      return tr('ramDuring', 'Ramadan Kareem · {n} days to Eid').replace('{n}', days(d, EID));
    }
    if (p === 'eid') return tr('ramEid', 'Eid Mubarak');
    return '';
  }
  return { phase, countdownText, christmasOn: () => today() <= CHRISTMAS_UNTIL, on: () => phase() !== 'off' };
})();

/* Home hero: crescent, twinkling stars and hanging lanterns while the season is on */
(function(){
  const HERO_DECOR = false; // hero crescent/stars/lanterns: switched off for now, set true to bring back
  function decorate(){
    const sky = document.getElementById('ramSky');
    if (!HERO_DECOR || !sky || !window.TPR_RAMADAN.on()) return;
    const moon = '<svg class="ram-moon" viewBox="0 0 24 24" fill="currentColor"><path d="M15.5 2.5a9.5 9.5 0 1 0 6 16.9A8 8 0 0 1 15.5 2.5z"/></svg>';
    const star = (x, y, delay) => `<svg class="ram-star" style="left:${x}%;top:${y}%;animation-delay:${delay}s" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c.7 6.4 5.6 11.3 12 12-6.4.7-11.3 5.6-12 12-.7-6.4-5.6-11.3-12-12C6.4 11.3 11.3 6.4 12 0z"/></svg>`;
    const lantern = (side, pos, len, size, delay) => `<span class="ram-lantern" style="${side}:${pos}%;--len:${len}px;--sz:${size}px;animation-delay:${delay}s">` +
      '<svg viewBox="0 0 40 64"><defs><radialGradient id="rg" cx="50%" cy="55%" r="50%"><stop offset="0" stop-color="#ffe7a8"/><stop offset=".6" stop-color="#f0b452"/><stop offset="1" stop-color="#b06a1c"/></radialGradient></defs>' +
      '<path d="M14 6h12l-2-5h-8z" fill="#c9a46a"/><path d="M8 10h24l-3-4H11z" fill="#d9b877"/>' +
      '<path d="M8 10h24l2 8v22l-6 8H12l-6-8V18z" fill="url(#rg)" stroke="#c9a46a" stroke-width="1.5"/>' +
      '<path d="M20 12v34M13 14l-3 6v18l4 6M27 14l3 6v18l-4 6" stroke="#8a5a1e" stroke-width="1.2" fill="none" opacity=".7"/>' +
      '<path d="M12 48h16l-3 6H15z" fill="#c9a46a"/><path d="M18 54h4v6h-4z" fill="#d9b877"/><circle cx="20" cy="62" r="2" fill="#d9b877"/></svg></span>';
    sky.innerHTML = moon +
      star(14, 30, 0) + star(24, 18, 1.1) + star(70, 22, .5) + star(82, 40, 1.7) + star(60, 12, 2.3) + star(36, 26, .8) +
      lantern('left', 3, 90, 34, 0) + lantern('left', 10, 150, 26, .7) + lantern('right', 4, 120, 30, .3) + lantern('right', 12, 70, 24, 1.1);
    sky.hidden = false;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', decorate); else decorate();
})();

/* Products priced per size (no single price) show "From <lowest size price>"
   on cards, search and lists instead of an empty / 0 price. */
window.tprSizeMin = function(p){
  if (!p || !Array.isArray(p.sizeOptions)) return null;
  const v = p.sizeOptions.map(s => Number(s && s.price)).filter(n => n > 0);
  return v.length ? Math.min.apply(null, v) : null;
};
window.tprFromLabel = function(){ return document.documentElement.lang === 'ar' ? 'يبدأ من ' : 'From '; };
/* ============================================================
   THE PINK ROOM — shared chrome controller
   Injects the navbar, menu drawer, cart drawer, search drawer and
   bottom tabbar into any page that includes it, so every page
   behaves identically. Cart lives in localStorage and is shared
   across the whole site.
   Requires: i18n.js (window.TPR_I18N — must be loaded first),
   catalog.js, shared-ui.css
   ============================================================ */
(function(){
  const { t } = window.TPR_I18N;

  const WA = 'https://wa.me/201207803666';
  const IG = 'https://www.instagram.com/thepinkroom_eg?igsh=dnZrbW9xazV2dGp5';
  const MAP = 'https://maps.app.goo.gl/s7NcLQyFgrmkZEms6?g_st=ac';
  const CART_KEY = 'tpr_cart_v1';
  const WISH_KEY = 'tpr_wishlist_v1';

  const ICONS = {
    menu:  '<svg viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>',
    search:'<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    heart: '<svg viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>',
    bag:   '<svg viewBox="0 0 24 24"><path d="M6.5 8h11l.9 12.1a2 2 0 0 1-2 2.15H7.6a2 2 0 0 1-2-2.15L6.5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
    globe: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><line x1="3" y1="12" x2="21" y2="12"/><path d="M12 3c2.5 2.5 3.8 5.7 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.7-3.8-9s1.3-6.5 3.8-9Z"/></svg>',
    home:  '<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>',
    grid:  '<svg viewBox="0 0 24 24"><circle cx="8" cy="8" r="3"/><circle cx="16" cy="8" r="3"/><circle cx="8" cy="16" r="3"/><circle cx="16" cy="16" r="3"/></svg>',
    arrow: '<svg viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
    back:  '<svg viewBox="0 0 24 24"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>',
    x:     '<svg viewBox="0 0 24 24"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>',
    mail:  '<svg viewBox="0 0 24 24"><path d="M3 6h18v12H3z"/><path d="m3 7 9 6 9-6"/></svg>',
    pin:   '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/></svg>',
    insta: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1"/></svg>',
    wa:    '<svg viewBox="0 0 32 32" fill="#fff" stroke="none"><path d="M16.004 3C9.06 3 3.43 8.62 3.43 15.56c0 2.45.68 4.73 1.86 6.68L3 29l6.94-2.24a12.5 12.5 0 0 0 6.06 1.55h.005c6.94 0 12.57-5.62 12.57-12.56C28.58 8.8 22.95 3 16.004 3Zm0 22.9h-.004a10.4 10.4 0 0 1-5.3-1.45l-.38-.22-4.12 1.33 1.35-4.02-.25-.41a10.35 10.35 0 0 1-1.6-5.53c0-5.75 4.68-10.42 10.44-10.42 2.79 0 5.4 1.09 7.37 3.06a10.34 10.34 0 0 1 3.05 7.36c0 5.75-4.68 10.3-10.53 10.3Zm5.72-7.72c-.31-.16-1.87-.92-2.16-1.03-.29-.1-.5-.16-.72.16-.21.31-.83 1.03-1.02 1.25-.19.21-.38.24-.7.08-.31-.16-1.32-.49-2.51-1.56-.93-.83-1.56-1.85-1.74-2.17-.18-.31-.02-.48.14-.64.14-.14.31-.37.47-.55.16-.19.21-.31.31-.52.1-.21.05-.4-.03-.55-.08-.16-.72-1.75-.99-2.39-.26-.63-.53-.54-.72-.55-.19-.01-.4-.01-.61-.01-.21 0-.55.08-.84.4-.29.31-1.1 1.08-1.1 2.63 0 1.55 1.13 3.05 1.29 3.26.16.21 2.22 3.42 5.39 4.79.75.32 1.34.52 1.8.66.76.24 1.44.21 1.99.13.61-.09 1.87-.76 2.13-1.5.26-.73.26-1.36.18-1.5-.08-.13-.28-.21-.6-.36Z"/></svg>'
  };

  const LOGO_MARK = `<img src="logo-beige-500.png" alt="The Pink Room" width="500" height="119">`;

  /* a product is sold out either because the admin flagged it manually,
     or because its tracked stock quantity has hit zero — "Made to Order"
     is intentionally NOT sold out, it's just custom-made.
     When colorName is given and the product has color options, stock is
     checked for that specific color instead of the product total. */
  function isOutOfStock(p, colorName){
    if (!p) return false;
    if (p.availability === 'Out of Stock') return true;
    if (colorName && Array.isArray(p.colors) && p.colors.length){
      const c = p.colors.find(c => c.name === colorName);
      return !c || Number(c.stockQuantity) <= 0;
    }
    if (p.trackInventory && Number(p.stockQuantity) <= 0) return true;
    return false;
  }

  /* How many of this product (in this color) can be bought at most:
     the tracked stock, or no limit for made-to-order pieces. Sizes share
     their color's stock, so the cap covers all sizes of one color together. */
  function maxQtyFor(p, colorName){
    if (!p) return Infinity;
    if (colorName && Array.isArray(p.colors) && p.colors.length){
      const c = p.colors.find(c => c.name === colorName);
      return c ? Math.max(0, Number(c.stockQuantity) || 0) : 0;
    }
    if (p.trackInventory) return Math.max(0, Number(p.stockQuantity) || 0);
    return Infinity;
  }
  /* Live product list for stock checks. Uses the page's catalogue when it
     has one (catalog.js), otherwise fetches it — every page, incl. shop and
     checkout, gets real stock limits. */
  let liveProducts = [];
  const liveProductsReady = (typeof PRODUCTS_READY !== 'undefined'
      ? PRODUCTS_READY
      : fetch('/api/products').then(r => r.ok ? r.json() : null).then(d => (d && d.products) || []))
    .then(list => { liveProducts = Array.isArray(list) ? list.slice() : []; return liveProducts; })
    .catch(() => liveProducts);
  function productById(id){
    return liveProducts.find(x => String(x.id) === String(id)) || null;
  }
  /* small toast: "only N available" when the customer hits the stock cap */
  let maxToastTimer;
  function notifyMax(n){
    const I = window.TPR_I18N;
    let msg = I && I.t ? I.t('maxQtyReached') : '';
    if (!msg || msg === 'maxQtyReached') msg = 'Only {n} available — that’s the maximum for this piece';
    msg = msg.replace('{n}', n);
    let el = document.getElementById('tprMaxToast');
    if (!el){
      el = document.createElement('div'); el.id = 'tprMaxToast'; el.setAttribute('role','status'); el.setAttribute('aria-live','polite');
      el.style.cssText = 'position:fixed;left:50%;bottom:28px;z-index:2147483600;transform:translate(-50%,20px);opacity:0;max-width:calc(100% - 32px);'+
        'background:#14110f;color:#f8f4ee;border:1px solid rgba(201,169,124,.55);padding:13px 20px;border-radius:40px;'+
        "font:500 13px/1.4 'Poppins',sans-serif;letter-spacing:.2px;text-align:center;box-shadow:0 12px 34px rgba(0,0,0,.28);"+
        'transition:opacity .35s ease,transform .45s cubic-bezier(.16,1,.3,1);pointer-events:none;';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    requestAnimationFrame(()=>{ el.style.opacity = '1'; el.style.transform = 'translate(-50%,0)'; });
    clearTimeout(maxToastTimer);
    maxToastTimer = setTimeout(()=>{ el.style.opacity = '0'; el.style.transform = 'translate(-50%,20px)'; }, 2600);
  }

  /* ---------- cart storage (shared across pages) ---------- */
  function loadCart(){
    try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; }
    catch(e){ return []; }
  }
  function saveCart(c){
    try { localStorage.setItem(CART_KEY, JSON.stringify(c)); } catch(e){}
  }
  let cart = loadCart();

  /* ---------- wishlist storage (shared across pages) ---------- */
  function loadWish(){
    try { return JSON.parse(localStorage.getItem(WISH_KEY)) || []; }
    catch(e){ return []; }
  }
  function saveWish(w){
    try { localStorage.setItem(WISH_KEY, JSON.stringify(w)); } catch(e){}
  }
  let wishlist = loadWish();

  const money = n => 'EGP ' + Number(n).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});

  /* ---------- markup ---------- */
  function navMarkup(){
    return `
    <header class="tpr-nav">
      <div class="tpr-side">
        <button class="tpr-icon" id="tprMenuBtn" aria-label="Menu">${ICONS.menu}</button>
        <button class="tpr-lang" id="tprLangBtn" aria-label="Switch language"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><line x1="3.2" y1="9" x2="20.8" y2="9"/><line x1="3.2" y1="15" x2="20.8" y2="15"/></svg><span id="tprLangLabel">ENG</span></button>
        <nav class="tpr-desknav">
          <a href="category.html?cat=all">${t('shopAll')}</a>
          <a href="category.html?cat=paintings">${t('paintings')}</a>
          <a href="category.html?cat=lighting">${t('lighting')}</a>
          <a href="category.html?cat=furniture">${t('furniture')}</a>
        </nav>
      </div>
      <a class="tpr-logo" href="index.html" aria-label="The Pink Room">${LOGO_MARK}</a>
      <div class="tpr-side">
        <button class="tpr-icon" id="tprSearchBtn" aria-label="Search">${ICONS.search}</button>
        <a class="tpr-icon" href="wishlist.html" aria-label="Wishlist">${ICONS.heart}<span class="tpr-badge" id="tprWishBadge">0</span></a>
        <button class="tpr-icon" id="tprCartBtn" aria-label="Cart">${ICONS.bag}<span class="tpr-badge" id="tprCartBadge">0</span></button>
      </div>
    </header>`;
  }

  function chromeMarkup(drawersOnly){
    const roomLinks = (typeof ROOMS !== 'undefined' ? Object.keys(ROOMS) : [])
      .map(k => `<a href="category.html?room=${k}">${ROOMS[k].name}</a>`).join('');

    const tabbar = drawersOnly ? '' : `
    <nav class="tpr-tabbar">
      <a href="index.html">${ICONS.home}${t('tabHome')}</a>
      <a href="category.html?cat=all" id="tprTabShop">${ICONS.grid}${t('tabShop')}</a>
      <button id="tprTabSearch">${ICONS.search}${t('tabSearch')}</button>
      <a href="wishlist.html">${ICONS.heart}${t('tabWishlist')}<span class="tpr-tab-badge" id="tprWishBadgeTab">0</span></a>
      <button id="tprTabCart">${ICONS.bag}${t('tabCart')}<span class="tpr-tab-badge" id="tprCartBadgeTab">0</span></button>
    </nav>`;

    return `
    <div class="tpr-overlay" id="tprOverlay"></div>

    <aside class="tpr-menu" id="tprMenu">
      <div class="tpr-menu-head">
        <div class="tpr-menu-logo"><img src="logo-sidebar-300.webp" alt="The Pink Room" width="300" height="177" decoding="async"></div>
        <button class="tpr-close" id="tprMenuClose" aria-label="Close">&times;</button>
      </div>
      <nav class="tpr-menu-nav">
        <a href="index.html">${t('home')}</a>
        <a href="category.html?cat=christmas-decor" class="tpr-menu-xmas">
          <span class="tpr-menu-xmas-txt"><b>${t('christmas')}</b><em>${t('shopTheCollection')} <i>&rsaquo;</i></em></span>
        </a>
        <a href="category.html?cat=ramadan" class="tpr-menu-ramadan" aria-label="${t('ramadan')}">
          <img data-src="categ photos/ramadan-decor-banner-v3-700.webp" alt="" width="1181" height="402" decoding="async">
        </a>
        <a href="category.html?cat=all">${t('shopAll')}</a>
        <a href="category.html?cat=paintings">${t('paintings')}</a>
        <a href="category.html?cat=accessories">${t('accessories')}</a>
        <a href="category.html?cat=lighting">${t('lighting')}</a>
        <a href="category.html?cat=furniture">${t('furniture')}</a>
        <a href="category.html?cat=wall-art">${t('wallArt')}</a>
        <a href="category.html?cat=plants">${t('plants')}</a>
        <a href="category.html?cat=sale-offers">${t('sale')}</a>
        <a href="${WA}" target="_blank" rel="noopener" id="tprMenuContact">${t('contact')}</a>
      </nav>
      <p class="tpr-menu-label">${t('shopByRoom')}</p>
      <div class="tpr-menu-rooms">${roomLinks}</div>

      <div class="tpr-prefs">
        <div class="tpr-pref">
          <span>${t('currency')}</span>
          <div class="tpr-dd" id="tprCurrencyDd">
            <span id="tprCurrencyLabel">EGP</span>
            <svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>
            <ul class="tpr-dd-menu">
              <li class="selected" data-val="EGP">EGP</li>
              <li data-val="USD">USD</li>
              <li data-val="EUR">EUR</li>
            </ul>
          </div>
        </div>
      </div>

      <div class="tpr-menu-foot">
        <a href="${IG}" target="_blank" rel="noopener" class="tpr-social" aria-label="Instagram" id="tprSocialIG">${ICONS.insta}</a>
        <a href="${MAP}" target="_blank" rel="noopener" class="tpr-social" aria-label="Google Maps" id="tprSocialMap">${ICONS.pin}</a>
        <a href="${WA}" target="_blank" rel="noopener" class="tpr-social" aria-label="WhatsApp" id="tprSocialWA">${ICONS.wa}</a>
      </div>

      <div class="footer-credit">
        <span class="footer-credit-box">
          Powered by
          <a href="https://kreemaly.com" target="_blank" rel="noopener" class="footer-credit-name">Kreemaly</a>
        </span>
      </div>
    </aside>

    <aside class="tpr-drawer" id="tprCart" aria-label="Shopping bag">
      <div class="tpr-drawer-head">
        <div>
          <p class="tpr-eyebrow">${t('yourBag')}</p>
          <h2 class="tpr-drawer-title">${t('shoppingBag')} <span class="count" id="tprCartCount">(0)</span></h2>
        </div>
        <button class="tpr-close-light" id="tprCartClose" aria-label="Close">&times;</button>
      </div>
      <div class="tpr-rule"></div>
      <div class="tpr-cart-items" id="tprCartItems"></div>
      <div class="tpr-empty" id="tprCartEmpty">
        ${ICONS.bag}
        <p class="tpr-empty-title">${t('yourBag')}</p>
        <p class="tpr-empty-sub">${t('bagEmptySub')}</p>
        <a href="category.html?cat=all" class="tpr-btn">${t('exploreProducts')} ${ICONS.arrow}</a>
      </div>
      <div class="tpr-summary" id="tprCartSummary">
        <div class="tpr-rule"></div>
        <label class="tpr-gov">
          <span>${t('cartDeliverTo')}</span>
          <select id="tprGov"><option value="">${t('cartPickGov')}</option></select>
        </label>
        <div id="tprCairoNote" hidden style="margin:-6px 0 14px;padding:10px 12px;border-radius:4px;background:#fdecec;border:1px solid #e0a3a3;color:#c0392b;font-size:11.5px;line-height:1.5"></div>
        <div class="tpr-subtotal sm"><span>${t('subtotal')}</span><span id="tprSubtotal">EGP 0.00</span></div>
        <div class="tpr-subtotal sm"><span>${t('cartShipping')}</span><span id="tprShip">${t('cartShipPending')}</span></div>
        <div class="tpr-subtotal"><span>${t('cartTotal')}</span><span id="tprTotal">EGP 0.00</span></div>
        <p class="tpr-cod">${t('codBadge')}</p>
        <button class="tpr-checkout" id="tprCheckout"><span>${t('checkout')}</span> ${ICONS.arrow}</button>
        <a class="tpr-wa-order" id="tprWaOrder" href="${WA}" target="_blank" rel="noopener">${t('orderViaWhatsapp')}</a>
        <p class="tpr-tax">${t('taxNote')}</p>
        <p class="tpr-policy">${t('policyPrefix')} <a href="#">${t('termsConditions')}</a> ${t('policyAnd')} <a href="refund-return-policy.html">${t('refundPolicy')}</a>.</p>
        <a href="category.html?cat=all" class="tpr-continue">${t('continueShopping')} ${ICONS.arrow}</a>
      </div>
    </aside>

    <aside class="tpr-drawer" id="tprSearch" aria-label="Search">
      <div class="tpr-drawer-head">
        <div>
          <p class="tpr-eyebrow">${t('search')}</p>
          <h2 class="tpr-drawer-title" style="font-style:italic">${t('findSomethingBeautiful')}</h2>
        </div>
        <button class="tpr-close-light" id="tprSearchClose" aria-label="Close">&times;</button>
      </div>
      <div class="tpr-search-input">
        ${ICONS.search}
        <input type="text" id="tprSearchInput" placeholder="${t('searchPlaceholder')}" autocomplete="off">
        <button class="tpr-search-clear" id="tprSearchClear" aria-label="Clear">&times;</button>
      </div>
      <div class="tpr-search-body">
        <div id="tprSearchDefault">
          <p class="tpr-section-label">${t('popularSearches')}</p>
          <div class="tpr-pills">
            <a href="#" data-term="Vase">${t('pillVases')}</a>
            <a href="#" data-term="Lamp">${t('pillLighting')}</a>
            <a href="#" data-term="Table">${t('pillTables')}</a>
            <a href="#" data-term="Candle">${t('pillCandles')}</a>
            <a href="#" data-term="Marble">${t('pillMarble')}</a>
            <a href="#" data-term="Sale">${t('pillSale')}</a>
          </div>
          <p class="tpr-section-label">${t('exploreTheEdit')}</p>
          <div class="tpr-edit-grid" id="tprEditGrid"></div>
        </div>
        <div id="tprSearchResults" class="tpr-hidden">
          <p class="tpr-section-label" id="tprResultsLabel">${t('results')}</p>
          <div id="tprResultsList"></div>
          <a href="category.html?cat=all" class="tpr-viewall" id="tprViewAll">${t('viewAllResults')} ${ICONS.arrow}</a>
        </div>
        <div id="tprSearchEmpty" class="tpr-empty" style="padding-top:40px">
          <p class="tpr-empty-title">${t('nothingFound')}</p>
          <p class="tpr-empty-sub">${t('nothingFoundSub')}</p>
          <p style="font-size:13px;color:var(--ink-soft);margin-bottom:24px">${t('trySearching')}</p>
          <a href="category.html?cat=all" class="tpr-btn">${t('exploreAllProducts')} ${ICONS.arrow}</a>
        </div>
      </div>
    </aside>

    ${tabbar}`;
  }

  /* ---------- mount ---------- */
  const navHost = document.querySelector('[data-tpr-nav]');
  if (navHost) navHost.outerHTML = navMarkup();

  // The homepage keeps its own hero navbar and has no bottom tabbar —
  // it opts out with <body data-tpr-chrome="drawers-only">.
  const drawersOnly = document.body.dataset.tprChrome === 'drawers-only';
  document.body.insertAdjacentHTML('beforeend', chromeMarkup(drawersOnly));
  if (!drawersOnly) document.body.classList.add('tpr-has-tabbar');


  const $ = id => document.getElementById(id);
  const overlay = $('tprOverlay');
  const menu    = $('tprMenu');
  const cartEl  = $('tprCart');
  const searchEl= $('tprSearch');

  /* ---------- open/close ---------- */
  function closeAll(){
    [menu, cartEl, searchEl].forEach(el => el.classList.remove('open'));
    overlay.classList.remove('active');
    document.body.style.overflow = '';
  }
  function open(el){
    closeAll();
    el.classList.add('open');
    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';
  }
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };

  overlay.addEventListener('click', closeAll);
  // these three only exist when the shared navbar is injected (i.e. not on the homepage)
  /* The seasonal menu artwork only downloads when the visitor reaches for the
     menu (finger/cursor on the button), not on every page view. */
  function loadMenuArt(){
    if (!menu || menu.classList.contains('art')) return;
    menu.classList.add('art');
    menu.querySelectorAll('img[data-src]').forEach(i => { i.src = i.dataset.src; });
  }
  ['pointerenter','touchstart','focus'].forEach(ev => { const b = $('tprMenuBtn'); if (b) b.addEventListener(ev, loadMenuArt, { passive:true }); });
  if (menu) new MutationObserver(()=>{ if (menu.classList.contains('open')) loadMenuArt(); }).observe(menu, { attributes:true, attributeFilter:['class'] });
  /* Browsers that support it fetch the next page's HTML while the link is being
     hovered/pressed, so shop and product pages open almost at once. Prefetch
     only — nothing runs, so analytics and the pixel are not affected. */
  if (HTMLScriptElement.supports && HTMLScriptElement.supports('speculationrules')){
    const sr = document.createElement('script'); sr.type = 'speculationrules';
    sr.textContent = JSON.stringify({ prefetch:[{ source:'document', eagerness:'moderate',
      where:{ href_matches:['/','/index*','/category*','/product*','/shop*','/wishlist*'] } }] });
    document.head.appendChild(sr);
  }
  on('tprMenuBtn',   'click', ()=> open(menu));
  on('tprCartBtn',   'click', ()=> { renderCart(); open(cartEl); });
  on('tprSearchBtn', 'click', ()=> { open(searchEl); setTimeout(()=> $('tprSearchInput').focus(), 350); });
  /* Language pill — shows the language you'd switch TO, so it reads as an
     action ("ENG" while the site is Arabic, "ع" while it's English). */
  function syncLangLabel(){
    const el = $('tprLangLabel');
    if (!el || !window.TPR_I18N) return;
    const isAr = window.TPR_I18N.getLang() === 'ar';
    el.textContent = isAr ? 'ENG' : 'ع';
    const btn = $('tprLangBtn');
    if (btn) btn.setAttribute('aria-label', isAr ? 'Switch to English' : 'التبديل إلى العربية');
  }
  syncLangLabel();
  on('tprLangBtn', 'click', ()=>{
    const current = window.TPR_I18N.getLang();
    window.TPR_I18N.setLang(current === 'ar' ? 'en' : 'ar');
    syncLangLabel();
  });
  on('tprMenuClose',   'click', closeAll);
  on('tprCartClose',   'click', closeAll);
  on('tprSearchClose', 'click', closeAll);
  on('tprTabCart',   'click', ()=> { renderCart(); open(cartEl); });
  on('tprTabSearch', 'click', ()=> { open(searchEl); setTimeout(()=> $('tprSearchInput').focus(), 350); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });

  /* ---------- currency / language ---------- */
  function setupDropdown(ddId, labelId, onSelect){
    const dd = $(ddId); if (!dd) return;
    const label = $(labelId);
    dd.addEventListener('click', e => {
      e.stopPropagation();
      document.querySelectorAll('.tpr-dd.open').forEach(o => { if (o !== dd) o.classList.remove('open'); });
      dd.classList.toggle('open');
    });
    dd.querySelectorAll('.tpr-dd-menu li').forEach(li => {
      li.addEventListener('click', e => {
        e.stopPropagation();
        dd.querySelectorAll('.tpr-dd-menu li').forEach(x => x.classList.remove('selected'));
        li.classList.add('selected');
        label.textContent = li.dataset.val;
        dd.classList.remove('open');
        if (onSelect) onSelect(li.dataset.val);
      });
    });
  }
  setupDropdown('tprCurrencyDd', 'tprCurrencyLabel');
  // language now switches via the small globe icon next to search in the
  // topbar (see tprLangBtn above) — no longer a dropdown in this drawer.
  document.addEventListener('click', ()=> {
    document.querySelectorAll('.tpr-dd.open').forEach(o => o.classList.remove('open'));
  });

  /* ---------- fly-to-bag ----------
     The product photo lifts off the card, spins through 3D on an arc and
     drops into the bag icon, which gulps it; the drawer opens after.
     Returns the delay (ms) before the drawer should open, or 0 if skipped. */
  let lastTap = null, flyBusy = 0, flyOpenTimer = 0;
  document.addEventListener('pointerdown', e => { lastTap = e.target; }, true);

  function visibleRect(el){
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return null;
    const cs = getComputedStyle(el);
    return cs.visibility === 'hidden' || cs.display === 'none' ? null : r;
  }
  function flyToBag(src){
    if (!src || !Element.prototype.animate) return 0;
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
    const now = Date.now();
    if (now - flyBusy < 600) return 900;          // product page adds qty×; one flight is enough
    flyBusy = now;

    const bag = ['tprCartBtn','cartTrigger','tprTabCart'].map($).find(visibleRect);
    if (!bag) return 0;
    const to = bag.getBoundingClientRect();

    // start from the product photo nearest the tapped button, else the button itself
    const tap = lastTap && lastTap.closest ? lastTap : null;
    const card = tap && tap.closest('article, li, [class*="card"], [class*="item"], [class*="product"]');
    let fromEl = card && Array.from(card.querySelectorAll('img')).find(visibleRect);
    if (!fromEl && document.body.querySelector('.pdp-main img, .gallery img, [class*="gallery"] img'))
      fromEl = Array.from(document.querySelectorAll('.pdp-main img, .gallery img, [class*="gallery"] img')).find(visibleRect);
    if (!fromEl) fromEl = tap && tap.closest('button, a');
    const from = visibleRect(fromEl) || { left: innerWidth/2 - 60, top: innerHeight/2 - 60, width: 120, height: 120 };

    const size = Math.max(70, Math.min(170, Math.min(from.width, from.height)));
    const sx = from.left + from.width/2 - size/2, sy = from.top + from.height/2 - size/2;
    const tx = to.left + to.width/2 - size/2,     ty = to.top + to.height/2 - size/2;
    const dx = tx - sx, dy = ty - sy;
    const lift = Math.min(220, Math.max(110, Math.abs(dx) * .35 + 80));

    const stage = document.createElement('div');
    stage.setAttribute('aria-hidden', 'true');
    stage.style.cssText = `position:fixed;left:${sx}px;top:${sy}px;width:${size}px;height:${size}px;z-index:2147483600;pointer-events:none;perspective:700px;`;
    const card3d = document.createElement('div');
    card3d.style.cssText = `width:100%;height:100%;border-radius:16px;overflow:hidden;transform-style:preserve-3d;background:#f6eee8 center/cover no-repeat;background-image:url("${String(src).replace(/"/g,'%22')}");box-shadow:0 18px 40px rgba(60,20,30,.35),0 0 0 2px rgba(255,255,255,.85) inset;will-change:transform,opacity;`;
    const shine = document.createElement('div');
    shine.style.cssText = 'position:absolute;inset:0;background:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.55) 48%,transparent 62%);background-size:250% 100%;mix-blend-mode:screen;';
    card3d.appendChild(shine);
    stage.appendChild(card3d);
    document.body.appendChild(stage);

    const D = 950, ease = 'cubic-bezier(.45,0,.2,1)';
    // the path: lift toward the viewer, arc up and over, then dive into the bag
    stage.animate([
      { transform: 'translate(0,0)' },
      { transform: `translate(${dx*.08}px,${-lift*.45}px)`, offset: .18 },
      { transform: `translate(${dx*.5}px,${Math.min(dy*.5, 0) - lift}px)`, offset: .55 },
      { transform: `translate(${dx}px,${dy}px)` }
    ], { duration: D, easing: ease, fill: 'forwards' });
    // the card itself: pops out in 3D, spins, shrinks and is swallowed
    const spin = card3d.animate([
      { transform: 'translateZ(0) rotateX(0) rotateY(0) scale(1)', opacity: 1, borderRadius: '16px' },
      { transform: 'translateZ(140px) rotateX(18deg) rotateY(-25deg) scale(1.08)', opacity: 1, offset: .18 },
      { transform: 'translateZ(60px) rotateX(-12deg) rotateY(200deg) scale(.62)', opacity: 1, offset: .55 },
      { transform: 'translateZ(-40px) rotateX(10deg) rotateY(340deg) scale(.32)', opacity: 1, borderRadius: '50%', offset: .86 },
      { transform: 'translateZ(-160px) rotateX(0) rotateY(360deg) scale(.04)', opacity: 0, borderRadius: '50%' }
    ], { duration: D, easing: ease, fill: 'forwards' });
    shine.animate([{ backgroundPosition: '150% 0' }, { backgroundPosition: '-50% 0' }], { duration: D * .6, delay: D * .1, fill: 'forwards' });

    spin.onfinish = () => {
      stage.remove();
      // the bag "swallows" it: squash, stretch, settle
      bag.animate([
        { transform: 'scale(1)' },
        { transform: 'scale(1.28,.78)', offset: .25 },
        { transform: 'scale(.88,1.16)', offset: .5 },
        { transform: 'scale(1.06,.96)', offset: .75 },
        { transform: 'scale(1)' }
      ], { duration: 520, easing: 'ease-out' });
      const ring = document.createElement('span');
      ring.setAttribute('aria-hidden', 'true');
      ring.style.cssText = `position:fixed;left:${to.left + to.width/2 - 22}px;top:${to.top + to.height/2 - 22}px;width:44px;height:44px;border-radius:50%;border:2px solid #f2b8c6;pointer-events:none;z-index:2147483600;`;
      document.body.appendChild(ring);
      ring.animate([{ transform: 'scale(.4)', opacity: .9 }, { transform: 'scale(1.9)', opacity: 0 }], { duration: 600, easing: 'ease-out' }).onfinish = () => ring.remove();
      ['tprCartBadge','tprCartBadgeTab','tprCartBadgeHero'].forEach(id => { const b = $(id); if (b) { b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse'); setTimeout(()=> b.classList.remove('pulse'), 500); } });
    };
    return D + 380;
  }

  /* ---------- cart ---------- */
  function badge(id, n){
    const el = $(id); if(!el) return;
    el.textContent = n;
    el.classList.add('pulse');
    setTimeout(()=> el.classList.remove('pulse'), 500);
  }

  /* Governorate + shipping preview in the bag, so the full price is seen
     before checkout. Same numbers checkout.js shows: the dashboard's
     standard method price plus its per-kg surcharge — the server still
     recomputes everything at order time. The chosen governorate is written
     into the checkout's saved answers so it arrives there prefilled. */
  const CHECKOUT_KEY = 'tpr_checkout_v1';
  const GOVS = [
    ['Cairo','القاهرة'],['Giza','الجيزة'],['Alexandria','الإسكندرية'],['Qalyubia','القليوبية'],
    ['Port Said','بورسعيد'],['Suez','السويس'],['Dakahlia','الدقهلية'],['Sharqia','الشرقية'],
    ['Gharbia','الغربية'],['Monufia','المنوفية'],['Beheira','البحيرة'],['Ismailia','الإسماعيلية'],
    ['Faiyum','الفيوم'],['Beni Suef','بني سويف'],['Minya','المنيا'],['Asyut','أسيوط'],
    ['Sohag','سوهاج'],['Qena','قنا'],['Luxor','الأقصر'],['Aswan','أسوان'],['Red Sea','البحر الأحمر'],
    ['New Valley','الوادي الجديد'],['Matrouh','مطروح'],['North Sinai','شمال سيناء'],
    ['South Sinai','جنوب سيناء'],['Damietta','دمياط'],['Kafr El Sheikh','كفر الشيخ']
  ];
  const govSel = $('tprGov');
  const isArUI = window.TPR_I18N.getLang && window.TPR_I18N.getLang() === 'ar';
  GOVS.forEach(([en, ar]) => {
    const o = document.createElement('option'); o.value = en; o.textContent = isArUI ? ar : en; govSel.appendChild(o);
  });
  function loadCheckout(){ try { return JSON.parse(localStorage.getItem(CHECKOUT_KEY)) || {}; } catch(e){ return {}; } }
  (function(){
    const a = loadCheckout().shippingAddress;
    if (a && (!a.country || a.country === 'EG') && a.governorate) govSel.value = a.governorate;
  })();
  function escCairo(x){ return String(x).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
  govSel.addEventListener('change', ()=>{
    const s = loadCheckout();
    s.shippingAddress = Object.assign({}, s.shippingAddress, { country:'EG', governorate: govSel.value });
    try { localStorage.setItem(CHECKOUT_KEY, JSON.stringify(s)); } catch(e){}
    if (window.TPRAnalytics && govSel.value) window.TPRAnalytics.trackEvent('cart_governorate', { governorate: govSel.value });
    renderCart();
  });
  /* the Cairo-only flag is copied onto a bag line when it's added; bags
     saved before the product was flagged learn it here from the server */
  // reuse the page's own product list when it has one (catalog.js), and
  // otherwise fetch it only once the page is idle, so it never competes
  // with the page's images
  if (cart.length){
    const later = window.requestIdleCallback || (fn => setTimeout(fn, 2000));
    (typeof PRODUCTS_READY !== 'undefined' ? PRODUCTS_READY
      : new Promise(res => later(() => fetch('/api/products').then(r => r.ok ? r.json() : null).then(d => res(d && d.products ? d.products : [])).catch(() => res([])))))
    .then(list => {
      let changed = false;
      cart.forEach(i => {
        const p = (list || []).find(x => String(x.id) === String(i.id));
        if (p && !!p.cairoOnly !== !!i.cairoOnly){ i.cairoOnly = !!p.cairoOnly; changed = true; }
      });
      if (changed) renderCart();
    }).catch(()=>{});
  }
  let shipMethod = null;
  fetch('/api/orders?action=shipping-methods').then(r => r.ok ? r.json() : null).then(d => {
    const ms = d && d.ok && d.methods ? Object.values(d.methods) : [];
    shipMethod = (d && d.methods && d.methods.standard) ||
      ms.sort((a,b)=> (Number(a.price)||0) - (Number(b.price)||0))[0] || null;
    renderCart();
  }).catch(()=>{});

  // bags saved before slugs were stored fall back to the catalogue by id
  function cartItemHref(item){
    let slug = item.slug;
    if (!slug && typeof PRODUCTS !== 'undefined'){
      const p = PRODUCTS.find(p => String(p.id) === String(item.id));
      slug = p && p.slug;
    }
    return slug ? 'product.html?slug=' + encodeURIComponent(slug) : 'category.html?cat=all';
  }

  function renderCart(){
    const qty = cart.reduce((s,i)=> s + i.qty, 0);
    badge('tprCartBadge', qty);
    badge('tprCartBadgeTab', qty);
    badge('tprCartBadgeHero', qty); // homepage keeps its own hero navbar
    $('tprCartCount').textContent = '(' + qty + ')';

    const list = $('tprCartItems');
    const empty = $('tprCartEmpty');
    const summary = $('tprCartSummary');

    if (!cart.length){
      list.innerHTML = '';
      empty.classList.add('show');
      summary.style.display = 'none';
      return;
    }
    empty.classList.remove('show');
    summary.style.display = '';

    let subtotal = 0;
    list.innerHTML = cart.map((item, i) => {
      subtotal += item.price * item.qty;
      return `<div class="tpr-cart-item" data-id="${item.id}" data-i="${i}" style="animation-delay:${i*0.06}s">
        <a class="tpr-cart-img" href="${cartItemHref(item)}"><img src="${tprThumb(item.img, 200)}" alt="${item.name}"></a>
        <div class="tpr-cart-info">
          <h4 class="tpr-cart-name">${item.name}</h4>
          <p class="tpr-cart-variant">${item.variant || ''}</p>
          ${item.cairoOnly ? `<p class="tpr-cart-cairo" style="display:inline-block;margin:4px 0 2px;padding:2px 8px;border-radius:20px;background:#fdf3f5;border:1px solid rgba(196,120,140,.35);color:#9c4f63;font-size:10px;letter-spacing:.6px;font-weight:600;text-transform:uppercase">📍 ${t('cairoOnlyTag')}</p>` : ''}
          <div class="tpr-cart-bottom">
            <div class="tpr-qty">
              <button class="minus" aria-label="Decrease">&minus;</button>
              <span class="val">${item.qty}</span>
              <button class="plus" aria-label="Increase">+</button>
            </div>
            <span class="tpr-cart-price">${money(item.price * item.qty)}</span>
          </div>
        </div>
        <button class="tpr-cart-remove" aria-label="Remove">${ICONS.x}</button>
      </div>`;
    }).join('');

    $('tprSubtotal').textContent = money(subtotal);
    // a "Cairo delivery only" piece going to another governorate: the
    // customer can still pick any governorate, but is pointed to WhatsApp
    // to arrange that delivery personally
    const cairoItems = cart.filter(i => i && i.cairoOnly);
    const outGov = govSel.value && !['Cairo','Giza'].includes(govSel.value) ? govSel.selectedOptions[0].textContent : '';
    const cairoNote = $('tprCairoNote');
    cairoNote.hidden = !(cairoItems.length && outGov);
    if (!cairoNote.hidden){
      const names = cairoItems.map(i => i.name).join(' + ');
      const waText = t('cairoOutWa').replace('{items}', names).replace('{gov}', outGov);
      cairoNote.innerHTML = `<b style="display:block;margin-bottom:3px">⚠ ${t('cairoOutTitle')}</b>${escCairo(t('cairoOutText').replace('{items}', names).replace('{gov}', outGov))}
        <br><a href="${WA}?text=${encodeURIComponent(waText)}" target="_blank" rel="noopener" style="display:inline-block;margin-top:7px;padding:6px 14px;border-radius:20px;background:#25d366;color:#fff;font-weight:600;text-decoration:none">${t('cairoOutBtn')}</a>`;
    }
    const gov = govSel.value;
    let shipping = null;
    if (gov && shipMethod){
      const kg = cart.reduce((s,i)=> s + (Number(i.weight) || 0) * i.qty, 0);
      shipping = (Number(shipMethod.price) || 0) + Math.round(kg * (Number(shipMethod.ratePerKg) || 0) * 100) / 100;
    }
    $('tprShip').textContent = shipping == null ? t('cartShipPending') : money(shipping);
    $('tprTotal').textContent = money(subtotal + (shipping || 0));
    govSel.closest('.tpr-gov').classList.toggle('need', !gov);
    const lines = cart.map(i => '• ' + i.name + (i.variant ? ' (' + i.variant + ')' : '') + ' × ' + i.qty + ' — ' + money(i.price * i.qty));
    const msg = [t('waOrderIntro'), ...lines,
      gov ? t('waOrderGov') + ': ' + gov : '',
      t('waOrderTotal') + ': ' + money(subtotal + (shipping || 0))].filter(Boolean).join('\n');
    $('tprWaOrder').href = WA + '?text=' + encodeURIComponent(msg);
    saveCart(cart);
  }

  $('tprCartItems').addEventListener('click', async e => {
    const row = e.target.closest('.tpr-cart-item'); if(!row) return;
    const id = row.dataset.id;
    const idx = Number(row.dataset.i);
    const item = cart[idx] && String(cart[idx].id) === String(id) ? cart[idx] : cart.find(i => String(i.id) === String(id));
    if(!item) return;

    if (e.target.closest('.plus')){
      // never add without knowing the real stock
      await liveProductsReady;
      const prod = productById(item.id);
      if (!prod){ notifyMax(item.qty); return; }
      const max = maxQtyFor(prod, item.color);
      const inBag = cart.filter(i => String(i.id) === String(item.id) && (i.color || null) === (item.color || null))
                        .reduce((n, i) => n + i.qty, 0);
      if (inBag >= max){ notifyMax(max); return; }
      item.qty++; renderCart();
      const v = document.querySelector(`.tpr-cart-item[data-id="${id}"] .val`);
      if (v){ v.classList.add('bump'); setTimeout(()=> v.classList.remove('bump'), 300); }
    } else if (e.target.closest('.minus')){
      item.qty = Math.max(1, item.qty - 1); renderCart();
    } else if (e.target.closest('.tpr-cart-remove')){
      cart = cart.filter(i => i !== item); renderCart();
    }
  });

  $('tprCheckout').addEventListener('click', ()=> {
    if (!cart.length) return; // button is hidden with an empty bag, but guard anyway
    // governorate first, so shipping + total are seen before checkout
    if (!govSel.value){
      const box = govSel.closest('.tpr-gov');
      govSel.focus(); box.classList.add('shake'); setTimeout(()=> box.classList.remove('shake'), 500);
      return;
    }
    location.href = 'checkout.html?step=information';
  });

  /* ---------- wishlist ---------- */
  function renderWishBadge(){
    badge('tprWishBadge', wishlist.length);
    badge('tprWishBadgeTab', wishlist.length);
  }

  /* public API so pages can add to bag / manage the wishlist */
  window.TPR = {
    isOutOfStock,
    maxQtyFor,
    notifyMax,
    /* units of this product+color already in the bag (all sizes) */
    qtyInCart(id, colorName){
      return cart.filter(i => String(i.id) === String(id) && (i.color || null) === (colorName || null))
                 .reduce((n, i) => n + i.qty, 0);
    },
    /* colorName is required when the product has color options — the UI
       (product.html) forces a color pick before this can be called. Two
       different colors of the same product are kept as separate cart
       lines (matched by id + color), same as any other store. */
    addToCart(product, colorName, sizeName){
      // safety net — the UI should already stop a sold-out item / an
      // unpicked color from reaching this point, this just makes sure
      // nothing can add one to the bag even if it somehow does
      if (isOutOfStock(product, colorName)) return false;
      if (Array.isArray(product.colors) && product.colors.length && !colorName) return false;
      const maxQ = maxQtyFor(product, colorName);
      if (window.TPR.qtyInCart(product.id, colorName) >= maxQ){ notifyMax(maxQ); return false; }
      if (Array.isArray(product.sizeOptions) && product.sizeOptions.length && !sizeName) return;

      // color AND size together identify a cart line, so a Large Beige and
      // a Small Beige of the same product stay two separate lines
      const existing = cart.find(i => String(i.id) === String(product.id)
        && (i.color || null) === (colorName || null)
        && (i.size || null) === (sizeName || null));
      // a size can carry its own price (set in the dashboard) that
      // overrides the product's normal price/salePrice. The server
      // re-checks this from the DB regardless (see recomputePricing() in
      // api/orders.js), so this is only a preview.
      const sizeOpt = sizeName && Array.isArray(product.sizeOptions)
        ? product.sizeOptions.find(s => s.name === sizeName)
        : null;
      const linePrice = (sizeOpt && sizeOpt.price != null) ? sizeOpt.price : (product.salePrice || product.price);

      if (existing) existing.qty++;
      else {
        // the bag thumbnail follows the same precedence the product
        // gallery uses: the color's own photo, else the size's, else the
        // product's first picture
        const colorImg = colorName && Array.isArray(product.colors)
          ? (product.colors.find(c => c.name === colorName) || {}).images
          : null;
        const sizeImg = sizeName && Array.isArray(product.sizeOptions)
          ? (product.sizeOptions.find(s => s.name === sizeName) || {}).images
          : null;
        const variantBits = [colorName, sizeName].filter(Boolean);
        cart.push({
          id: product.id,
          name: product.name,
          slug: product.slug,
          variant: variantBits.length ? variantBits.join(' · ') : (product.subcategoryName || product.categoryName || ''),
          color: colorName || null,
          size: sizeName || null,
          price: linePrice,
          // carried along only so checkout.js can preview the weight-based
          // shipping surcharge before the order is placed — the server
          // never trusts this and re-reads the real weight from the DB
          // (see recomputePricing() in api/orders.js)
          weight: product.weight != null ? Number(product.weight) : 0,
          // "Cairo delivery only" product — outside Cairo the customer is
          // pointed to WhatsApp; the server re-checks this from the DB
          cairoOnly: product.cairoOnly === true,
          img: (colorImg && colorImg[0]) || (sizeImg && sizeImg[0]) || (product.images && product.images[0]) || product.img,
          qty: 1
        });
      }
      if (window.TPRAnalytics){
        window.TPRAnalytics.trackEvent('add_to_cart', {
          productId: product.id, productName: product.name,
          category: product.category, categoryName: product.categoryName
        });
      }
      if (typeof fbq === 'function'){
        fbq('track', 'AddToCart', {
          content_ids: [String(product.id)],
          content_type: 'product',
          content_name: product.name,
          value: linePrice || 0,
          currency: 'EGP'
        });
      }
      renderCart();
      const line = cart.find(i => String(i.id) === String(product.id)
        && (i.color || null) === (colorName || null)
        && (i.size || null) === (sizeName || null));
      const flight = flyToBag(line && line.img);
      if (flight) { clearTimeout(flyOpenTimer); flyOpenTimer = setTimeout(()=> open(cartEl), flight); }
      else open(cartEl);
      return true;
    },
    openCart(){ renderCart(); open(cartEl); },
    openSearch(){ open(searchEl); setTimeout(()=> $('tprSearchInput').focus(), 350); },
    openMenu(){ open(menu); },
    closeAll,
    setWishCount(n){ badge('tprWishBadge', n); badge('tprWishBadgeTab', n); },
    /* returns the id's new liked state (true = now saved, false = now removed) */
    toggleWishlist(id){
      id = String(id);
      const i = wishlist.indexOf(id);
      const liked = i === -1;
      if (liked) wishlist.push(id); else wishlist.splice(i, 1);
      saveWish(wishlist);
      renderWishBadge();
      return liked;
    },
    isWished(id){ return wishlist.includes(String(id)); },
    getWishlist(){ return wishlist.slice(); }
  };

  /* ---------- search ----------
     `catalogue` is the same array object as PRODUCTS (never reassigned,
     only mutated in place by catalog.js's fetch), so anything below that
     reads it lazily — like runSearch() — just works once the fetch
     lands. The "Explore the Edit" picks are the exception: they're
     computed once up front, so that specific bit has to wait. */
  const catalogue = (typeof PRODUCTS !== 'undefined' ? PRODUCTS : []);

  /* The bag lives in the visitor's browser and can be days old. Once the live
     catalogue is in, drop anything that has since sold out and trim
     quantities down to what is left, telling the visitor what changed. */
  function reconcileCart(){
    if (!liveProducts.length || !cart.length) return;
    const removed = [];
    let changed = false;
    const used = {};
    cart = cart.filter(item => {
      const p = productById(item.id);
      if (!p) return true;                       // unknown here: the server still checks at checkout
      if (isOutOfStock(p, item.color)){ removed.push(item.name); changed = true; return false; }
      const key = item.id + '|' + (item.color || '');
      const left = maxQtyFor(p, item.color) - (used[key] || 0);
      if (left <= 0){ removed.push(item.name); changed = true; return false; }
      if (item.qty > left){ item.qty = left; changed = true; }
      used[key] = (used[key] || 0) + item.qty;
      return true;
    });
    if (!changed) return;
    renderCart();
    const ar = document.documentElement.lang === 'ar';
    const msg = removed.length
      ? (ar ? 'تم حذف منتج نفد من المخزون من سلتك: ' : 'Removed from your bag — now sold out: ') + removed.join('، ')
      : (ar ? 'تم تعديل الكمية في سلتك حسب المتاح في المخزون' : 'Your bag was updated to match the stock available');
    let el = document.getElementById('tprMaxToast');
    notifyMax(0);
    el = document.getElementById('tprMaxToast');
    if (el) el.textContent = msg;
  }

  liveProductsReady.then(reconcileCart);
  if (typeof PRODUCTS_READY !== 'undefined') {
    PRODUCTS_READY.then(()=>{
      const editPicks = [catalogue[0], catalogue[10], catalogue[18]].filter(Boolean);
      $('tprEditGrid').innerHTML = editPicks.map(p => `
        <a class="tpr-edit-card" href="product.html?slug=${p.slug}">
          <div class="tpr-edit-card-img"><img src="${tprThumb((p.images&&p.images[0])||'logo-beige.png', 200)}" alt="" loading="lazy" decoding="async" width="200" height="200"></div>
          <span>${p.name}</span>
        </a>`).join('');
    });
  }

  /* ---------- store contact/social links — dashboard-editable (Store
     Settings page). WA/IG/MAP above are the launch defaults; once
     SITE_STRUCTURE_READY resolves, patch the few DOM spots that were
     already built from them rather than re-injecting the whole chrome
     (avoids double-binding the click listeners wired elsewhere in this
     file). Every page gets this since shared-ui.js runs on all of them. */
  if (typeof SITE_STRUCTURE_READY !== 'undefined') {
    SITE_STRUCTURE_READY.then(()=>{
      if (typeof STORE_SETTINGS === 'undefined') return;
      const s = STORE_SETTINGS;
      const waHref = s.whatsapp ? 'https://wa.me/' + String(s.whatsapp).replace(/[^0-9]/g, '') : null;
      const igEl = $('tprSocialIG'), mapEl = $('tprSocialMap');
      const waEls = [$('tprSocialWA'), $('tprMenuContact')].filter(Boolean);
      if (igEl && s.instagramUrl) igEl.href = s.instagramUrl;
      if (mapEl && s.mapsUrl) mapEl.href = s.mapsUrl;
      if (waHref) waEls.forEach(el => el.href = waHref);
    });
  }

  const sInput = $('tprSearchInput');
  const sClear = $('tprSearchClear');
  const sDefault = $('tprSearchDefault');
  const sResults = $('tprSearchResults');
  const sEmpty   = $('tprSearchEmpty');

  function runSearch(q){
    const term = q.trim().toLowerCase();
    if (!term){
      sDefault.classList.remove('tpr-hidden');
      sResults.classList.add('tpr-hidden');
      sEmpty.classList.remove('show');
      sClear.classList.remove('show');
      return;
    }
    sClear.classList.add('show');
    sDefault.classList.add('tpr-hidden');

    // every word must appear somewhere (any order); a match in the name ranks first
    const norm = v => String(v == null ? '' : v).toLowerCase().replace(/[–—\-_,.|×]+/g, ' ');
    const words = norm(term).split(/\s+/).filter(Boolean);
    const hits = catalogue.map(p => {
      const name = norm(p.name);
      const hay = [name, norm(p.slug), norm(p.categoryName), norm(p.subcategoryName), norm(p.material), norm(p.color),
        norm(p.sizeLabel), norm(p.shortDescription), Array.isArray(p.colors) ? norm(p.colors.map(c => c && c.name).join(' ')) : ''].join(' ');
      if (!words.every(w => hay.includes(w))) return null;
      return { p, score: words.filter(w => name.includes(w)).length * 10 + (name.startsWith(words[0]) ? 5 : 0) };
    }).filter(Boolean).sort((x, y) => y.score - x.score).map(x => x.p).slice(0, 8);

    if (!hits.length){
      sResults.classList.add('tpr-hidden');
      sEmpty.classList.add('show');
      return;
    }
    sEmpty.classList.remove('show');
    sResults.classList.remove('tpr-hidden');
    $('tprResultsLabel').textContent = `RESULTS FOR “${q.trim().toUpperCase()}”`;
    $('tprViewAll').href = 'category.html?cat=all&q=' + encodeURIComponent(q.trim());
    $('tprResultsList').innerHTML = hits.map((p,i) => `
      <a class="tpr-result" href="product.html?slug=${p.slug}" style="animation-delay:${i*0.05}s">
        <div class="tpr-result-img"><img src="${tprThumb((p.images&&p.images[0])||'logo-beige.png', 150)}" alt="" loading="lazy" decoding="async"></div>
        <div class="tpr-result-info">
          <div class="tpr-result-name">${p.name}</div>
          <div class="tpr-result-cat">${p.subcategoryName || p.categoryName || ''}</div>
        </div>
        <div class="tpr-result-price">${(p.salePrice||p.price) ? 'EGP ' + Number(p.salePrice||p.price).toLocaleString() : (window.tprSizeMin(p) ? window.tprFromLabel() + 'EGP ' + window.tprSizeMin(p).toLocaleString() : '')}</div>
      </a>`).join('');
  }

  sInput.addEventListener('input', ()=> runSearch(sInput.value));
  sClear.addEventListener('click', ()=> { sInput.value=''; runSearch(''); sInput.focus(); });
  document.querySelectorAll('.tpr-pills a').forEach(a => {
    a.addEventListener('click', e => {
      e.preventDefault();
      sInput.value = a.dataset.term;
      runSearch(a.dataset.term);
    });
  });

  /* ---------- init ---------- */
  renderCart();
  renderWishBadge();
})();

/* ============================================================
   THE PINK ROOM — scroll reveal
   Sections/cards fade + rise into place as they're scrolled into
   view, instead of everything being visible on load. Entirely
   additive — doesn't touch any existing render function on any page;
   it just watches the DOM (MutationObserver) for elements matching
   known content-block selectors, tags them for the CSS transition in
   shared-ui.css, and reveals each with IntersectionObserver (fires
   once, then stops watching that element — no per-scroll work, so
   this stays cheap no matter how much the visitor scrolls).
   Skipped entirely if the visitor has "reduce motion" turned on.
   ============================================================ */
(function(){
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!('IntersectionObserver' in window) || !('MutationObserver' in window)) return;

  const SELECTOR = [
    // homepage
    '.cats-eyebrow', '.cats-title', '.cats-divider', '.cats-sub', '.cat-card',
    '.eyebrow-badge', '.ts-title', '.ts-desc', '.ts-card',
    '.trust-item',
    '.rooms-glass-card', '.room-card',
    '.journal-eyebrow', '.journal-title', '.journal-sub', '.journal-insta', '.journal-video-wrap', '.journal-newsletter',
    // category.html / wishlist.html product grids
    '.product-card',
    // product.html
    '.gallery', '.pdp-info', '.rel-card', '.rev-item', '.rev-form',
    // wishlist.html
    '.wish-body-head'
  ].join(', ');

  const staggerCount = new WeakMap(); // parent element -> how many children already given a stagger delay

  const io = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('tpr-revealed');
      io.unobserve(entry.target);
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });

  function wire(el){
    if (el.classList.contains('tpr-reveal')) return; // already wired
    el.classList.add('tpr-reveal');
    const parent = el.parentElement;
    const i = staggerCount.get(parent) || 0;
    staggerCount.set(parent, i + 1);
    el.style.transitionDelay = Math.min(i * 70, 420) + 'ms';
    io.observe(el);
  }

  function scan(node){
    if (!node || node.nodeType !== 1) return;
    if (node.matches && node.matches(SELECTOR)) wire(node);
    if (node.querySelectorAll) node.querySelectorAll(SELECTOR).forEach(wire);
  }

  scan(document.body);

  new MutationObserver((mutations) => {
    mutations.forEach(m => m.addedNodes.forEach(scan));
  }).observe(document.body, { childList: true, subtree: true });
})();
