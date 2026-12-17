/* ============================================================
   THE PINK ROOM — checkout engine
   One shared module used by checkout.html, order-success.html and
   receipt.html so state, pricing and payment logic live in exactly
   one place. Everything here is front-end only (localStorage) —
   it is deliberately structured so a real backend/API can replace
   the storage + PaymentProviders.process() calls later without
   touching the UI layer.
   Requires: nothing (standalone) — but expects the shared cart
   (tpr_cart_v1) written by shared-ui.js to exist.
   ============================================================ */
(function(){

  const CART_KEY     = 'tpr_cart_v1';      // shared with shared-ui.js
  const CHECKOUT_KEY = 'tpr_checkout_v1';  // in-progress checkout answers
  const PROFILE_KEY = 'tpr_saved_profile_v1'; // name/email/phone/address kept for the NEXT order
  const ORDERS_KEY    = 'tpr_orders_v1';    // placed orders (order history)
  const CART_TOKEN_KEY = 'tpr_cart_token';  // abandoned-cart row this checkout is saved under

  const STEPS = ['information', 'shipping', 'payment', 'review'];

  /* Countries the store ships to. Egypt first (the default and the only
     one with a real Governorate list below); the rest are the countries
     added for international shipping, in the order shown on the shipping
     announcement. `dial` is shown next to the phone field and prefilled
     into it — same idea as any checkout that shows "+20" before the
     phone input once a country is picked — so a customer never has to
     know or type their own country code. `flag` is a plain Unicode flag
     emoji: no image asset to host, renders natively in every mobile OS
     and modern desktop browser without a network request. */
  const COUNTRIES = [
    { code:'EG', name:'Egypt',        flag:'🇪🇬', dial:'+20'  },
    { code:'SA', name:'Saudi Arabia', flag:'🇸🇦', dial:'+966' },
    { code:'AE', name:'United Arab Emirates', flag:'🇦🇪', dial:'+971' },
    { code:'QA', name:'Qatar',        flag:'🇶🇦', dial:'+974' },
    { code:'IQ', name:'Iraq',         flag:'🇮🇶', dial:'+964' },
    { code:'TN', name:'Tunisia',      flag:'🇹🇳', dial:'+216' },
    { code:'JO', name:'Jordan',       flag:'🇯🇴', dial:'+962' },
    { code:'OM', name:'Oman',         flag:'🇴🇲', dial:'+968' },
    { code:'KW', name:'Kuwait',       flag:'🇰🇼', dial:'+965' },
    { code:'MA', name:'Morocco',      flag:'🇲🇦', dial:'+212' },
    { code:'DZ', name:'Algeria',      flag:'🇩🇿', dial:'+213' }
  ];

  const GOVERNORATES = [
    'Cairo','Giza','Alexandria','Qalyubia','Port Said','Suez','Dakahlia','Sharqia',
    'Gharbia','Monufia','Beheira','Ismailia','Faiyum','Beni Suef','Minya','Asyut',
    'Sohag','Qena','Luxor','Aswan','Red Sea','New Valley','Matrouh','North Sinai',
    'South Sinai','Damietta','Kafr El Sheikh'
  ];

  // sane defaults so the page renders instantly — refreshed from the
  // dashboard's real Shipping settings just below. Mutated in place
  // (never reassigned) so anything holding a reference to this exact
  // object automatically sees the real numbers once they arrive, the
  // same pattern PRODUCTS uses in catalog.js.
  const SHIPPING_METHODS = {
    standard: { id:'standard', label:'Standard Delivery', sub:'3 – 5 Business Days', price:80,  minDays:3, maxDays:5 },
    express:  { id:'express',  label:'Express Delivery',  sub:'1 – 2 Business Days', price:150, minDays:1, maxDays:2 }
  };
  const SHIPPING_METHODS_READY = fetch('/api/orders?action=shipping-methods')
    .then(r => r.ok ? r.json() : null)
    .then(data => {
      if (data && data.ok && data.methods && Object.keys(data.methods).length) {
        Object.keys(SHIPPING_METHODS).forEach(k => delete SHIPPING_METHODS[k]);
        Object.assign(SHIPPING_METHODS, data.methods);
      }
      return SHIPPING_METHODS;
    })
    .catch(() => SHIPPING_METHODS);

  /* ---------- payment provider abstraction ----------
     Each provider exposes the same shape so a real gateway (Paymob,
     Stripe, etc.) can be dropped in later without changing checkout.html.
     process() never fakes a "paid" result — every provider we can
     actually offer today just returns 'pending' because there is no
     backend yet to confirm a real charge. Paymob is wired up but kept
     disabled until its API keys / webhook handler exist server-side. */
  const PaymentProviders = {
    cash_on_delivery: {
      id:'cash_on_delivery', label:'Cash on Delivery', enabled:true,
      description:'Pay when you receive your order',
      async process(){ return { status:'pending', note:'Payment due on delivery.' }; }
    },
    card: {
      id:'card', label:'Credit / Debit Card', enabled:false,
      description:'Coming soon.',
      /* Closed the same way Paymob is: disabled in the list, and process()
         refuses outright rather than recording a 'pending' order nobody can
         collect on. Card payments need a connected gateway holding the
         secret key server-side; until that exists there is nothing here
         that could take a real charge.
         NOTE for when it is switched back on: card number / expiry / CVV are
         read from the form for display purposes only and are NEVER written
         to checkout state, the order object, or localStorage. A real
         integration would tokenize them through a PCI-compliant gateway and
         only store the returned token. */
      async process(){ throw new Error('Card payments are not yet available.'); }
    },
    bank_transfer: {
      id:'bank_transfer', label:'Bank Transfer', enabled:false,
      description:'Coming soon.',
      async process(){ throw new Error('Bank transfer is not yet available.'); }
    },
    instapay: {
      id:'instapay', label:'InstaPay', enabled:true,
      description:'Instant payment, 24/7',
      // the number customers send to — shown on the payment step and
      // reused in the WhatsApp/email notification, so it only lives here
      instapayNumber:'01222201630',
      /* Unlike the other providers, this one needs a screenshot attached
         before checkout.html will even let the customer reach Review —
         see requireReceipt() there. Checked again here as a last line of
         defense in case placeOrder() is ever called some other way. */
      async process(state){
        if (!state || !state.instapayReceiptUrl) throw new Error('Please attach a screenshot of your InstaPay transfer.');
        if (!state.instapaySender || !String(state.instapaySender).trim()) throw new Error('Please enter the number you transferred from.');
        return { status:'pending', note:'Order will be confirmed once your InstaPay transfer is verified.' };
      }
    },
    paymob: {
      id:'paymob', label:'Paymob', enabled:false,
      description:'Coming soon.',
      /* Ready for: initiate(order) -> {iframeUrl, transactionId}
         handleCallback(payload) -> verifies HMAC, updates paymentStatus
         verifyTransaction(transactionId) -> polls Paymob's transaction API
         None of that can run from a static front-end — it needs a server
         route holding the Paymob secret key, so this stays disabled. */
      async process(){ throw new Error('Paymob is not yet available.'); }
    }
  };

  /* ---------- storage ---------- */
  function loadCart(){
    try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; }
    catch(e){ return []; }
  }
  function loadCheckoutState(){
    try { return JSON.parse(localStorage.getItem(CHECKOUT_KEY)) || {}; }
    catch(e){ return {}; }
  }
  function saveCheckoutState(state){
    try { localStorage.setItem(CHECKOUT_KEY, JSON.stringify(state)); } catch(e){}
  }
  /* Saved details for the next order: kept after a successful order when the
     customer left "Save this address for next time" ticked, wiped if they
     un-ticked it. Only contact + address — never notes, promo or payment. */
  function loadSavedProfile(){
    try {
      const p = JSON.parse(localStorage.getItem(PROFILE_KEY));
      if (p) return p;
    } catch(e){}
    // nothing saved yet (e.g. ordered before this existed): use the most recent
    // order this browser placed — it already holds the same name/phone/address
    try {
      const orders = loadOrders();
      for (let i = orders.length - 1; i >= 0; i--) {
        const o = orders[i];
        if (o && o.customer && o.customer.name && o.shippingAddress && o.shippingAddress.street) {
          return { customer: o.customer, shippingAddress: o.shippingAddress, billingAddress: o.billingAddress || { sameAsShipping: true } };
        }
      }
    } catch(e){}
    return null;
  }
  function updateSavedProfile(state){
    try {
      if (state.saveAddress === false) { localStorage.removeItem(PROFILE_KEY); return; }
      localStorage.setItem(PROFILE_KEY, JSON.stringify({
        customer: state.customer || {},
        shippingAddress: state.shippingAddress || {},
        billingAddress: state.billingAddress || { sameAsShipping: true },
        savedAt: Date.now()
      }));
    } catch(e){}
  }
  function clearCheckoutState(){
    try { localStorage.removeItem(CHECKOUT_KEY); } catch(e){}
  }
  function loadOrders(){
    try { return JSON.parse(localStorage.getItem(ORDERS_KEY)) || []; }
    catch(e){ return []; }
  }
  function saveOrders(orders){
    try { localStorage.setItem(ORDERS_KEY, JSON.stringify(orders)); } catch(e){}
  }
  function getOrder(id){
    return loadOrders().find(o => o.id === id) || null;
  }
  function getLatestOrder(){
    const orders = loadOrders();
    return orders.length ? orders[orders.length - 1] : null;
  }

  /* ---------- formatting ---------- */
  const money = n => 'EGP ' + Math.round(Number(n) || 0).toLocaleString('en-US');

  /* ---------- validation ---------- */
  const isEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v||'').trim());
  const isPhone = v => /^[0-9+\-\s()]{8,18}$/.test(String(v||'').trim());
  const isFilled = v => String(v||'').trim().length > 0;

  /* ---------- promo codes — real ones, validated server-side against
     the `coupons` table (api/_lib/coupons.js). This is a preview only:
     it tells the customer their code worked and roughly what it's
     worth, but the authoritative check (and the discount actually
     charged) happens again at order creation in api/orders.js, which
     never trusts anything the client sends about pricing. ---------- */
  async function checkPromo(code, subtotal){
    const c = String(code||'').trim().toUpperCase();
    if (!c) return null;
    try {
      const resp = await fetch('/api/orders?action=validate-coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: c, subtotal })
      });
      const data = await resp.json();
      if (!data.ok) return false; // false = invalid/expired/etc — data.error has why
      return { code: data.code, pct: data.pct, label: data.label, discount: data.discount };
    } catch(e){
      return false;
    }
  }

  /* ---------- the single source of truth for every total on the site.
     promo.discount (an absolute EGP amount from the server) is used
     directly rather than recomputed from pct here, since fixed-amount
     coupons don't have a pct at all — this only ever renders a preview,
     the real number is always recomputed server-side at order time. ---------- */
  function calculatePricing(cart, shippingMethod, promo){
    const subtotal = cart.reduce((s,i)=> s + (i.price * i.qty), 0);
    const discount = (promo && promo.discount) ? Math.min(promo.discount, subtotal) : 0;
    // Preview only — mirrors the server's recomputePricing() in
    // api/orders.js so what the customer sees here matches what they're
    // actually charged, but the server always re-reads weight/price from
    // the DB at order time and is the real source of truth.
    const basePrice = shippingMethod ? shippingMethod.price : 0;
    const totalWeight = cart.reduce((s,i)=> s + ((i.weight || 0) * i.qty), 0);
    const ratePerKg = (shippingMethod && shippingMethod.ratePerKg) || 0;
    const weightSurcharge = Math.round(totalWeight * ratePerKg * 100) / 100;
    const shipping = basePrice + weightSurcharge;
    const tax = 0; // VAT is included in listed prices, as on every product page ("Tax included.")
    const total = Math.max(0, subtotal - discount) + shipping + tax;
    return { subtotal, discount, shipping, tax, total, basePrice, weightSurcharge, totalWeight };
  }

  /* ---------- delivery estimate — real calendar dates, Fri/Sat weekend ---------- */
  function addBusinessDays(date, days){
    const d = new Date(date);
    let added = 0;
    while (added < days){
      d.setDate(d.getDate() + 1);
      const day = d.getDay(); // 0=Sun..6=Sat — Egypt weekend is Fri(5)/Sat(6)
      if (day !== 5 && day !== 6) added++;
    }
    return d;
  }
  function fmtDate(d){
    return d.toLocaleDateString('en-US', { weekday:'short', day:'numeric', month:'short' });
  }
  function deliveryEstimate(shippingMethod, from){
    const base = from ? new Date(from) : new Date();
    const min = addBusinessDays(base, shippingMethod.minDays);
    const max = addBusinessDays(base, shippingMethod.maxDays);
    return {
      minDate: min.toISOString(), maxDate: max.toISOString(),
      label: `${fmtDate(min)} – ${fmtDate(max)}`,
      days: `${shippingMethod.minDays} – ${shippingMethod.maxDays} business days`
    };
  }

  /* ---------- order id ---------- */
  function generateOrderId(){
    const n = Math.floor(100000 + Math.random() * 900000);
    return 'PR-' + n;
  }

  /* ---------- full-checkout validity, used to gate step access so a
     visitor can't jump ahead by editing the URL ---------- */
  function furthestAllowedStep(state, cart){
    if (!cart.length) return 'information'; // nothing to check out — send back
    if (!state.customer || !isFilled(state.customer.name) || (isFilled(state.customer.email) && !isEmail(state.customer.email)) ||
        !isPhone(state.customer.phone) || !state.shippingAddress || !isFilled(state.shippingAddress.street) ||
        !isFilled(state.shippingAddress.governorate)){
      return 'information';
    }
    if (!state.shippingMethod) return 'shipping';
    if (!state.paymentMethod) return 'payment';
    // InstaPay needs the transfer screenshot uploaded (and successfully
    // stored) before Review — otherwise placeOrder() would have no
    // receipt to attach to the order at all
    if (state.paymentMethod.id === 'instapay' &&
        (!state.instapayReceiptUrl || !isFilled(state.instapaySender))) return 'payment';
    return 'review';
  }
  function stepIndex(step){ return Math.max(0, STEPS.indexOf(step)); }
  function stepAllowed(step, state, cart){
    return stepIndex(step) <= stepIndex(furthestAllowedStep(state, cart));
  }

  /* ---------- order creation ----------
     Validates everything, calls the selected PaymentProvider (never
     assumes success), snapshots the cart, and persists the order.
     Returns { ok:true, order } or { ok:false, error }. */
  async function placeOrder(){
    await SHIPPING_METHODS_READY; // make sure the real prices are in before we price the order
    const cart = loadCart();
    const state = loadCheckoutState();

    if (!cart.length) return { ok:false, error:'Your bag is empty.' };
    if (furthestAllowedStep(state, cart) !== 'review') return { ok:false, error:'Please complete every step before placing your order.' };

    const provider = PaymentProviders[state.paymentMethod && state.paymentMethod.id];
    if (!provider || !provider.enabled) return { ok:false, error:'Please choose a valid payment method.' };

    const shippingMethod = SHIPPING_METHODS[state.shippingMethod.id];
    const promo = state.promo || null;
    const pricing = calculatePricing(cart, shippingMethod, promo);

    let paymentResult;
    try { paymentResult = await provider.process(state); }
    catch(e){ return { ok:false, error: e.message || 'Payment could not be processed.' }; }

    // the same attempt keeps the same order number until it succeeds, so a
    // retry after a lost reply is recognised by the server, never doubled
    const PENDING_KEY = 'tpr_pending_order_id';
    let pendingId = null;
    try { pendingId = localStorage.getItem(PENDING_KEY); } catch(e){}
    if (!pendingId){ pendingId = generateOrderId(); try { localStorage.setItem(PENDING_KEY, pendingId); } catch(e){} }

    let order = {
      id: pendingId,
      createdAt: Date.now(),
      customer: state.customer,
      shippingAddress: state.shippingAddress,
      shippingMethod: { id: shippingMethod.id, label: shippingMethod.label, sub: shippingMethod.sub, price: shippingMethod.price },
      billingAddress: state.billingAddress && !state.billingAddress.sameAsShipping ? state.billingAddress : { sameAsShipping:true },
      paymentMethod: provider.id === 'instapay'
        ? { id: provider.id, label: provider.label, receiptUrl: state.instapayReceiptUrl, senderNumber: state.instapaySender || '' }
        : { id: provider.id, label: provider.label },
      notes: state.notes || '',
      items: cart.map(i => ({ id:i.id, name:i.name, variant:i.variant||'', color:i.color||null, size:i.size||null, price:i.price, img:i.img, qty:i.qty })),
      pricing,
      promo,
      paymentStatus: paymentResult.status,       // pending | processing | paid | failed | cancelled
      paymentNote: paymentResult.note || '',
      orderStatus: provider.id === 'cash_on_delivery' ? 'confirmed' : 'confirmed',
      delivery: deliveryEstimate(shippingMethod, Date.now()),
      // lets the server stop this exact cart's abandoned-cart reminders
      cartToken: (function(){ try { return localStorage.getItem(CART_TOKEN_KEY) || null; } catch(e){ return null; } })()
    };

    // Save to the real database + fire shop/customer email + shop WhatsApp
    // notifications (all in one request — see api/orders.js). This never
    // blocks the sale itself: if the network/server hiccups, we still fall
    // back to saving the order locally so the customer sees success, just
    // flagged `_synced:false` so it's clear this one never reached the
    // server (only exists in this browser until someone notices and re-syncs).
    // The order only counts once the server has saved it. If the server
    // rejects it (out of stock, invalid data…) or can't be reached, the
    // customer sees the real reason and keeps her bag — never a fake
    // "success" page for an order the shop never received.
    const synced = await syncOrder(order);
    if (!synced.ok && synced.code === 'DUP_ID'){
      // number already used by someone else — pick a fresh one and retry once
      order.id = generateOrderId();
      try { localStorage.setItem(PENDING_KEY, order.id); } catch(e){}
      Object.assign(synced, await syncOrder(order));
    }
    if (!synced.ok){
      const ar = document.documentElement.lang === 'ar';
      const fallback = ar
        ? 'لم يتم تسجيل الطلب. من فضلك حاول مرة أخرى أو تواصل معنا على واتساب.'
        : 'Your order was not placed. Please try again or message us on WhatsApp.';
      return { ok:false, error: synced.error ? synced.error + ' — ' + fallback : fallback };
    }
    order = synced.order;
    order._synced = true;
    try { localStorage.removeItem(PENDING_KEY); } catch(e){}

    const orders = loadOrders();
    orders.push(order);
    saveOrders(orders);

    // order placed — remember the details for next time (if allowed), then clear the working answers and the cart
    updateSavedProfile(state);
    clearCheckoutState();
    try { localStorage.setItem(CART_KEY, JSON.stringify([])); } catch(e){}
    // only forget the cart token once the server has the order — a local-only
    // fallback order keeps it, so the shop still sees this cart in the dashboard
    if (order._synced) { try { localStorage.removeItem(CART_TOKEN_KEY); } catch(e){} }

    return { ok:true, order };
  }

  /* ---------- abandoned cart capture ----------
     As soon as the Information step has a valid email OR phone, the bag
     and contact details are saved server-side (api/_lib/abandoned.js) —
     no waiting for Place Order — so reminders can bring the shopper back.
     Debounced, and skipped when nothing changed since the last send.
     Fire-and-forget: it can never block or slow down checkout. */
  let captureTimer = null, lastCaptured = '';
  function captureCart(customer){
    clearTimeout(captureTimer);
    captureTimer = setTimeout(async ()=>{
      const c = customer || (loadCheckoutState().customer || {});
      const cart = loadCart();
      const hasContact = isEmail(c.email) || String(c.phone || '').replace(/\D/g, '').length >= 8;
      if (!hasContact || !cart.length) return;
      const payload = {
        token: (function(){ try { return localStorage.getItem(CART_TOKEN_KEY); } catch(e){ return null; } })(),
        name: c.name || '', email: isEmail(c.email) ? c.email.trim() : '', phone: c.phone || '',
        items: cart
      };
      const key = JSON.stringify(payload);
      if (key === lastCaptured) return;
      lastCaptured = key;
      try {
        const resp = await fetch('/api/orders?action=cart-capture', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: key, keepalive: true
        });
        const data = await resp.json().catch(() => ({}));
        if (data.ok && data.token) localStorage.setItem(CART_TOKEN_KEY, data.token);
      } catch(e){ lastCaptured = ''; }
    }, 900);
  }

  async function syncOrder(order){
    try {
      const resp = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(order)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) return { ok:false, code: data.code, error: data.error || ('Server responded ' + resp.status) };
      return { ok:true, order: data.order };
    } catch(e){
      // most likely: no backend deployed yet, or the visitor is offline.
      return { ok:false, error: e.message || 'Could not reach the server.' };
    }
  }

  /* Fetches an order by id from the server — used as a fallback when it
     isn't in this browser's localStorage (e.g. a different device, or a
     receipt link opened from an email). */
  async function fetchOrder(id){
    try {
      const resp = await fetch('/api/orders?id=' + encodeURIComponent(id));
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) return null;
      return data.order;
    } catch(e){
      return null;
    }
  }

  /* Server-first order lookup (so a dashboard status change — shipped,
     delivered, payment update — actually shows up when the customer
     reopens their receipt), falling back to this browser's local cache
     only if the server can't be reached (offline, or a brand-new order
     the API hasn't caught up on yet) — the one function
     order-success.html / receipt.html should call instead of
     getOrder() directly. */
  async function getOrderAnywhere(id){
    if (id) {
      const remote = await fetchOrder(id);
      if (remote) return remote;
      return getOrder(id);
    }
    return getLatestOrder();
  }

  window.TPRCheckout = {
    STEPS, GOVERNORATES, COUNTRIES, SHIPPING_METHODS, SHIPPING_METHODS_READY, PaymentProviders,
    loadCart, loadCheckoutState, saveCheckoutState, clearCheckoutState, loadSavedProfile,
    loadOrders, getOrder, getLatestOrder, fetchOrder, getOrderAnywhere,
    money, isEmail, isPhone, isFilled,
    checkPromo, calculatePricing, deliveryEstimate, fmtDate,
    generateOrderId, furthestAllowedStep, stepAllowed, stepIndex,
    placeOrder, captureCart
  };
})();
