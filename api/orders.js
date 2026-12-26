/* ============================================================
   THE PINK ROOM — orders API (Vercel serverless function)
   POST /api/orders   — save a new order to Postgres, then fire the
                        shop/customer email + shop WhatsApp notifications
                        (via api/_lib/notify.js). Returns the saved order.
   GET  /api/orders?id=PR-XXXXXX — fetch a single order back, used by
                        order-success.html / receipt.html on any device,
                        not just the one that placed the order.
   GET  /api/orders?action=shipping-methods — public, checkout.js reads this
   POST /api/orders?action=validate-coupon  — public, checkout.js "Apply" preview
   POST /api/orders?action=upload-receipt   — public, checkout.js uploads an
                        InstaPay transfer screenshot before placing the order
   POST /api/orders?action=paymob-webhook   — Paymob calls this (see "Payments" —
                        integration pending, returns 501 until configured)
   ---- Abandoned Cart Recovery (logic in api/_lib/abandoned.js) ----
   POST /api/orders?action=cart-capture     — public, checkout saves bag + contact
   GET  /api/orders?action=cart-restore&t=  — the "return to my bag" link
   GET  /api/orders?action=cart-unsubscribe&t= — stop reminders for that cart
   GET  /api/orders?action=cart-reminders   — cron only (CRON_SECRET, or the derived key shown on the dashboard)
   ============================================================ */

const { cdnCache, purgeStore } = require('./_lib/cdn');
const { sql } = require('./_lib/db');
const { notifyOrder, notifyRejectedOrder, sendRewardEmail, notifyShopReview } = require('./_lib/notify');
const { validateCoupon } = require('./_lib/coupons');
const { getSetting } = require('./_lib/settings');
const { getActivePromotions, effectivePrice } = require('./_lib/promotions');
const { sendPurchaseCAPI } = require('./_lib/capi');
const { uploadToCloudinary } = require('./_lib/cloudinary');
const abandoned = require('./_lib/abandoned');
const { pushNewOrder } = require('./_lib/push');

// same shape/values as the seed row in db/schema.sql — used only if the
// settings table row is ever missing, so checkout never hard-fails.
// ratePerKg is optional (undefined here = no weight surcharge, same as
// every method saved before this feature existed).
const DEFAULT_SHIPPING_METHODS = {
  standard: { id: 'standard', label: 'Standard Delivery', sub: '3 – 5 Business Days', price: 80, minDays: 3, maxDays: 5 },
  express:  { id: 'express',  label: 'Express Delivery',  sub: '1 – 2 Business Days', price: 150, minDays: 1, maxDays: 2 }
};

function validateOrder(order) {
  if (!order || typeof order !== 'object') return 'Missing order payload.';
  if (!order.id || typeof order.id !== 'string') return 'Missing order id.';
  if (!order.customer || !order.customer.name || !order.customer.phone) return 'Missing customer details.';
  if (!order.shippingAddress || !order.shippingAddress.street) return 'Missing shipping address.';
  if (!order.shippingMethod || !order.shippingMethod.id) return 'Missing shipping method.';
  if (!order.paymentMethod || !order.paymentMethod.id) return 'Missing payment method.';
  if (!Array.isArray(order.items) || !order.items.length) return 'Order has no items.';
  if (order.items.length > 100) return 'Order has an unreasonable number of items.';
  if (!order.pricing || typeof order.pricing.total !== 'number') return 'Missing order pricing.';
  if (!order.paymentStatus || !order.orderStatus) return 'Missing order status.';
  return null;
}

/* DB rows come back with snake_case columns and JSONB either already
   parsed or still a string depending on driver version — normalize both
   so the frontend always gets exactly the shape checkout.js produces. */
function rowToOrder(row) {
  const parse = (v) => (v == null ? v : (typeof v === 'string' ? JSON.parse(v) : v));
  return {
    id: row.id,
    createdAt: new Date(row.created_at).getTime(),
    customer: parse(row.customer),
    shippingAddress: parse(row.shipping_address),
    shippingMethod: parse(row.shipping_method),
    billingAddress: parse(row.billing_address),
    paymentMethod: parse(row.payment_method),
    notes: row.notes || '',
    items: parse(row.items),
    pricing: parse(row.pricing),
    promo: parse(row.promo),
    paymentStatus: row.payment_status,
    paymentNote: row.payment_note || '',
    orderStatus: row.order_status,
    delivery: parse(row.delivery)
  };
}

/* Reserves stock for every item that has inventory tracking on, one
   product at a time. Each decrement is its own atomic conditional
   UPDATE (`WHERE stock_quantity >= qty`), so two orders racing for the
   last unit can't both succeed — Postgres serializes the row lock. Not
   a single DB transaction (the HTTP driver's transaction() can't branch
   on a mid-transaction result), so on insufficient stock we compensate
   by putting back what we already took, which is safe here because
   nothing else touches stock_quantity between these calls. Items for
   products with track_inventory = false (the default — most items are
   made-to-order/no stock concept) are skipped entirely. */
/* Reserves one color's stock — an atomic conditional UPDATE just like the
   plain-product path below, but reaching into extra.colors for both the
   check and the decrement (jsonb_agg rebuilds the array with just that
   one element changed). stock_quantity, the top-level "sum of colors"
   number the rest of the dashboard reads, is decremented in the same
   statement so it never drifts out of sync with the colors underneath
   it. Returns true if reserved, false if that color doesn't have enough
   (or doesn't exist / isn't tracked). */
async function reserveColorStock(id, color, qty) {
  const rows = await sql`
    UPDATE products SET
      extra = jsonb_set(
        extra, '{colors}',
        (SELECT jsonb_agg(
           CASE WHEN elem->>'name' = ${color}
                THEN jsonb_set(elem, '{stockQuantity}', to_jsonb((elem->>'stockQuantity')::int - ${qty}))
                ELSE elem END
         ) FROM jsonb_array_elements(extra->'colors') elem)
      ),
      stock_quantity = stock_quantity - ${qty}
    WHERE id = ${id} AND track_inventory = true
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(extra->'colors') elem
        WHERE elem->>'name' = ${color} AND (elem->>'stockQuantity')::int >= ${qty}
      )
    RETURNING id
  `;
  return rows.length > 0;
}

async function releaseColorStock(id, color, qty) {
  await sql`
    UPDATE products SET
      extra = jsonb_set(
        extra, '{colors}',
        (SELECT jsonb_agg(
           CASE WHEN elem->>'name' = ${color}
                THEN jsonb_set(elem, '{stockQuantity}', to_jsonb((elem->>'stockQuantity')::int + ${qty}))
                ELSE elem END
         ) FROM jsonb_array_elements(extra->'colors') elem)
      ),
      stock_quantity = stock_quantity + ${qty}
    WHERE id = ${id}
  `;
}

/* Puts back whatever reserveStock successfully took — used both when a
   later item in the same order fails and when the order row itself
   fails to save. Mirrors whichever path (color-aware or plain) took it. */
async function releaseTaken(taken) {
  for (const t of taken) {
    if (t.color) await releaseColorStock(t.id, t.color, t.qty);
    else await sql`UPDATE products SET stock_quantity = stock_quantity + ${t.qty} WHERE id = ${t.id}`;
  }
}

async function reserveStock(items, orderId) {
  const taken = [];
  for (const item of items) {
    if (!item || !item.id) continue;
    const qty = Math.max(1, Math.round(Number(item.qty) || 1));

    if (item.color) {
      const ok = await reserveColorStock(item.id, item.color, qty);
      if (ok) { taken.push({ id: item.id, qty, color: item.color }); continue; }

      const row = await sql`SELECT track_inventory, name, extra FROM products WHERE id = ${item.id}`;
      if (!row.length || !row[0].track_inventory) continue; // untracked or unknown product — nothing to reserve
      const extra = typeof row[0].extra === 'string' ? JSON.parse(row[0].extra) : (row[0].extra || {});
      const colorRow = (extra.colors || []).find(c => c.name === item.color);

      await releaseTaken(taken);
      return { error: `"${row[0].name || item.name || item.id}"${item.color ? ' in ' + item.color : ''} only has ${colorRow ? colorRow.stockQuantity : 0} left in stock.` };
    }

    const ok = await sql`
      UPDATE products SET stock_quantity = stock_quantity - ${qty}
      WHERE id = ${item.id} AND track_inventory = true AND stock_quantity >= ${qty}
      RETURNING id
    `;
    if (ok.length) { taken.push({ id: item.id, qty }); continue; }

    const row = await sql`SELECT track_inventory, stock_quantity, name FROM products WHERE id = ${item.id}`;
    if (!row.length || !row[0].track_inventory) continue; // untracked or unknown product — nothing to reserve

    // insufficient stock — undo what we already reserved for this order
    await releaseTaken(taken);
    return { error: `"${row[0].name || item.name || item.id}" only has ${row[0].stock_quantity} left in stock.` };
  }

  for (const t of taken) {
    await sql`INSERT INTO inventory_log (product_id, change, reason, order_id, note) VALUES (${t.id}, ${-t.qty}, 'order', ${orderId}, ${t.color ? ('Color: ' + t.color) : null})`;
  }
  return { taken };
}

/* Recomputes subtotal from the DB's own product prices (falling back to
   the client's price only for an item whose product no longer exists —
   e.g. deleted after being added to a cart, a rare edge case that
   shouldn't block a real sale), then re-validates the promo code
   against that real subtotal. Nothing about pricing.subtotal/discount/
   total is ever taken from the client as-is. Shipping price isn't
   cross-checked yet — SHIPPING_METHODS is still a client-side constant
   until Phase 4 moves it server-side; documented as a known gap. */
async function recomputePricing(order) {
  const ids = (order.items || []).map(i => i && i.id).filter(Boolean);
  const [rows, activePromotions] = await Promise.all([
    ids.length ? sql`SELECT id, price, sale_price, extra FROM products WHERE id = ANY(${ids})` : Promise.resolve([]),
    getActivePromotions()
  ]);
  const rowMap = new Map(rows.map(r => [r.id, r]));
  // same overlay the public product list applies — a product in a live
  // sale campaign is charged its campaign price here too, never just
  // its raw price/sale_price, so the banner's "15% off" is never a lie
  // at the register
  const priceMap = new Map(rows.map(r => [
    r.id,
    effectivePrice(r.id, r.price != null ? Number(r.price) : null, r.sale_price != null ? Number(r.sale_price) : null, activePromotions)
  ]));
  // weight (kg) lives in extra, same place dimensions/finish do — see
  // api/_lib/products.js. Read from the DB, never trusted from the client,
  // same reasoning as price above: the client can't lower what it's billed
  // by claiming a lighter item.
  const weightMap = new Map(rows.map(r => {
    const extra = typeof r.extra === 'string' ? JSON.parse(r.extra) : (r.extra || {});
    return [r.id, extra.weight != null ? Number(extra.weight) : 0];
  }));

  // A size can carry its own price (set in the dashboard's product editor)
  // that overrides the product's normal price/salePrice — e.g. "Large"
  // costs more than "Small". Read straight from the DB's extra.sizeOptions,
  // never trusted from the client, same reasoning as price/weight above:
  // a shopper can't pick "Large" and still be charged for "Small".
  function sizePriceOverride(productId, sizeName){
    if (!sizeName) return null;
    const row = rowMap.get(productId);
    if (!row) return null;
    const extra = typeof row.extra === 'string' ? JSON.parse(row.extra) : (row.extra || {});
    const sizeOpt = (extra.sizeOptions || []).find(s => s.name === sizeName);
    return (sizeOpt && sizeOpt.price != null) ? Number(sizeOpt.price) : null;
  }

  let subtotal = 0, totalWeight = 0;
  const items = order.items.map(item => {
    const qty = Math.max(1, Math.round(Number(item.qty) || 1));
    const sizeOverride = sizePriceOverride(item.id, item.size);
    const known = priceMap.get(item.id);
    const price = sizeOverride != null ? sizeOverride : (known != null ? known : (Number(item.price) || 0));
    subtotal += price * qty;
    totalWeight += (weightMap.get(item.id) || 0) * qty;
    return { ...item, price };
  });

  let discount = 0, promo = null;
  if (order.promo && order.promo.code) {
    const result = await validateCoupon(order.promo.code, subtotal);
    if (result.error) return { error: result.error };
    discount = result.discount;
    promo = { code: result.code, pct: result.pct, label: result.label };
  }

  // shipping price comes from the real settings row, not the client —
  // an unrecognized method id falls back to its price being 0 rather
  // than trusting whatever the client sent
  const methods = await getSetting('shipping_methods', DEFAULT_SHIPPING_METHODS);
  const methodId = order.shippingMethod && order.shippingMethod.id;
  const method = methodId ? methods[methodId] : null;
  const basePrice = method ? Number(method.price) || 0 : 0;
  if (methodId && !method) return { error: `"${methodId}" isn't a valid shipping method.` };

  // Weight-based surcharge, on top of the flat price above — e.g. an order
  // weighing 12kg at 5 EGP/kg adds 60 EGP to that method's base price.
  // ratePerKg is optional per method (dashboard-shipping.html); methods
  // without one behave exactly as before this feature existed. Rounded to
  // the nearest piastre so the total never carries a fractional-cent tail.
  const ratePerKg = method && method.ratePerKg != null ? Number(method.ratePerKg) || 0 : 0;
  const weightSurcharge = Math.round(totalWeight * ratePerKg * 100) / 100;
  const shipping = basePrice + weightSurcharge;

  const total = Math.max(0, subtotal - discount) + shipping;

  return {
    items, promo,
    shippingMethod: method
      ? { id: method.id, label: method.label, sub: method.sub, price: shipping, basePrice, weightSurcharge, totalWeight }
      : order.shippingMethod,
    pricing: { subtotal, discount, shipping, tax: 0, total }
  };
}

/* POST /api/orders?action=paymob-webhook — Paymob calls this after a
   card payment is processed. NOT wired into checkout yet (Paymob stays
   `enabled:false` in checkout.js until real API keys exist) — this is
   the receiving end built ahead of time, per the "build the correct
   architecture, mark it pending, never fake it" instruction. Returns
   501 (never pretends to succeed) unless PAYMOB_HMAC_SECRET is set.

   HMAC verification follows Paymob's documented "Transaction Processed
   Callback" field order (amount_cents, created_at, currency,
   error_occured, has_parent_transaction, id, integration_id,
   is_3d_secure, is_auth, is_capture, is_refunded, is_standalone_payment,
   is_voided, order.id, owner, pending, source_data.pan,
   source_data.sub_type, source_data.type, success — HMAC-SHA512, hex).
   This hasn't been exercised against Paymob's actual sandbox (no
   account/keys yet) — verify against a real test transaction before
   relying on it once Paymob is actually connected. */
const crypto = require('crypto');

function verifyPaymobHmac(obj, hmacParam, secret) {
  const g = (v) => (v === undefined || v === null ? '' : String(v));
  const fields = [
    g(obj.amount_cents), g(obj.created_at), g(obj.currency), g(obj.error_occured),
    g(obj.has_parent_transaction), g(obj.id), g(obj.integration_id), g(obj.is_3d_secure),
    g(obj.is_auth), g(obj.is_capture), g(obj.is_refunded), g(obj.is_standalone_payment),
    g(obj.is_voided), g(obj.order && obj.order.id), g(obj.owner), g(obj.pending),
    g(obj.source_data && obj.source_data.pan), g(obj.source_data && obj.source_data.sub_type),
    g(obj.source_data && obj.source_data.type), g(obj.success)
  ].join('');
  const computed = crypto.createHmac('sha512', secret).update(fields).digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(String(hmacParam || ''))); }
  catch (e) { return false; } // length mismatch etc — definitely not a match
}

async function paymobWebhook(req, res) {
  const secret = process.env.PAYMOB_HMAC_SECRET;
  if (!secret) {
    console.warn('[orders] paymob-webhook called but PAYMOB_HMAC_SECRET is not set — integration pending, ignoring.');
    return res.status(501).json({ ok: false, error: 'Paymob integration is not configured yet.' });
  }
  if (!sql) return res.status(500).json({ ok: false, error: 'Database is not configured.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { return res.status(400).json({ ok: false, error: 'Invalid JSON body.' }); } }
  const obj = body && body.obj;
  if (!obj) return res.status(400).json({ ok: false, error: 'Missing transaction payload.' });

  if (!verifyPaymobHmac(obj, req.query.hmac, secret)) {
    console.error('[orders] paymob-webhook HMAC mismatch — rejecting.');
    return res.status(401).json({ ok: false, error: 'Invalid signature.' });
  }

  const orderId = obj.order && obj.order.merchant_order_id;
  if (!orderId) return res.status(400).json({ ok: false, error: 'Missing merchant_order_id.' });

  const newStatus = obj.success ? 'paid' : 'failed';
  await sql`UPDATE orders SET payment_status = ${newStatus}, payment_note = ${obj.success ? 'Paid via Paymob.' : 'Paymob payment failed.'} WHERE id = ${orderId}`;

  return res.status(200).json({ ok: true });
}

async function validateCouponPreview(req, res) {
  if (!sql) return res.status(500).json({ ok: false, error: 'Database is not configured.' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { return res.status(400).json({ ok: false, error: 'Invalid JSON body.' }); } }
  const { code, subtotal } = body || {};
  if (!code) return res.status(400).json({ ok: false, error: 'Missing promo code.' });
  const result = await validateCoupon(code, Number(subtotal) || 0);
  if (result.error) return res.status(400).json({ ok: false, error: result.error });
  return res.status(200).json({ ok: true, discount: result.discount, code: result.code, pct: result.pct, label: result.label });
}

/* POST /api/orders?action=upload-receipt — public, checkout.js calls this
   right before placing an InstaPay order, so the receipt screenshot is
   already a Cloudinary URL by the time createOrder() runs and can be
   stored on the order like any other field, then included in the shop's
   WhatsApp/email notification.

   Deliberately not behind requireAuth — a customer mid-checkout has no
   dashboard session. Kept safe a different way instead of via auth: a
   hard size cap, image-only mimetypes, and its own Cloudinary folder
   (payment-receipts) so a flood of junk uploads can't be mistaken for
   product images or moderated from the same place. */
async function uploadPaymentReceipt(req, res) {
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { return res.status(400).json({ ok: false, error: 'Invalid JSON body.' }); } }
  const { dataUrl } = body || {};

  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    return res.status(400).json({ ok: false, error: 'Missing receipt image.' });
  }
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return res.status(400).json({ ok: false, error: 'Unsupported image format.' });

  const [, mime, base64] = match;
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length > 8 * 1024 * 1024) return res.status(400).json({ ok: false, error: 'Image is too large (max 8MB).' });

  try {
    const url = await uploadToCloudinary(buffer, mime, `receipt-${Date.now()}`, 'payment-receipts');
    return res.status(200).json({ ok: true, url });
  } catch (e) {
    console.error('[orders] receipt upload error:', e);
    return res.status(500).json({ ok: false, error: e.message || 'Upload failed.' });
  }
}

async function createOrder(req, res) {
  // every rejection of a real order attempt also emails the shop
  const _status = res.status.bind(res);
  res.status = (code) => {
    const r = _status(code);
    if (code >= 400 && code !== 405) {
      const _json = r.json.bind(r);
      r.json = async (payload) => {
        const o = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch (e) { return null; } })() : req.body;
        if (o && o.customer && (o.customer.phone || o.customer.email) && !(payload && payload.code === 'DUP_ID')) await notifyRejectedOrder(o, (payload && payload.error) || ('HTTP ' + code));
        return _json(payload);
      };
    }
    return r;
  };
  let order = req.body;
  if (typeof order === 'string') {
    try { order = JSON.parse(order); } catch (e) { return res.status(400).json({ ok: false, error: 'Invalid JSON body.' }); }
  }

  const validationError = validateOrder(order);
  if (validationError) return res.status(400).json({ ok: false, error: validationError });

  if (!sql) return res.status(500).json({ ok: false, error: 'Database is not configured.' });

  // Retry-safe: if this exact order was already saved (the first reply got
  // lost on a weak connection / timeout and the customer pressed again),
  // confirm it instead of rejecting it for "no stock" or "duplicate id".
  try {
    const prev = await sql`SELECT * FROM orders WHERE id = ${order.id}`;
    if (prev.length) {
      const c = order.customer || {};
      const same = (c.phone && prev[0].customer_phone === c.phone) || (c.email && prev[0].customer_email === c.email);
      if (same) return res.status(200).json({ ok: true, order: rowToOrder(prev[0]), _retry: true });
      return res.status(409).json({ ok: false, error: 'That order id already exists — please try again.', code: 'DUP_ID' });
    }
  } catch (e) { /* fall through to the normal insert */ }

  // products the dashboard marked "Cairo delivery only" can't ship anywhere
  // else — enforced here too so an old cart or a tampered request can't slip by
  const cairoIds = (order.items || []).map(i => i && i.id).filter(Boolean);
  if (cairoIds.length) {
    const cairoRows = await sql`SELECT name FROM products WHERE id = ANY(${cairoIds}) AND extra->>'cairoOnly' = 'true'`;
    const addr = order.shippingAddress || {};
    const inCairo = (addr.country || 'EG') === 'EG' && ['cairo', 'giza'].includes(String(addr.governorate || '').trim().toLowerCase());
    if (cairoRows.length && !inCairo) {
      return res.status(400).json({ ok: false, error: `"${cairoRows[0].name}" is delivered within Cairo and Giza only. For delivery elsewhere, please message us on WhatsApp and we will arrange it with you.` });
    }
  }

  const recomputed = await recomputePricing(order);
  if (recomputed.error) return res.status(400).json({ ok: false, error: recomputed.error });
  order = { ...order, items: recomputed.items, pricing: recomputed.pricing, promo: recomputed.promo, shippingMethod: recomputed.shippingMethod };

  const stock = await reserveStock(order.items, order.id);
  if (stock.error) return res.status(409).json({ ok: false, error: stock.error });

  try {
    await sql`
      INSERT INTO orders (
        id, created_at, customer, shipping_address, shipping_method,
        billing_address, payment_method, notes, items, pricing, promo,
        payment_status, payment_note, order_status, delivery,
        customer_email, customer_phone
      ) VALUES (
        ${order.id}, to_timestamp(${(order.createdAt || Date.now()) / 1000}),
        ${JSON.stringify(order.customer)}::jsonb,
        ${JSON.stringify(order.shippingAddress)}::jsonb,
        ${JSON.stringify(order.shippingMethod)}::jsonb,
        ${order.billingAddress ? JSON.stringify(order.billingAddress) : null}::jsonb,
        ${JSON.stringify(order.paymentMethod)}::jsonb,
        ${order.notes || null},
        ${JSON.stringify(order.items)}::jsonb,
        ${JSON.stringify(order.pricing)}::jsonb,
        ${order.promo ? JSON.stringify(order.promo) : null}::jsonb,
        ${order.paymentStatus},
        ${order.paymentNote || null},
        ${order.orderStatus},
        ${order.delivery ? JSON.stringify(order.delivery) : null}::jsonb,
        ${order.customer.email || null},
        ${order.customer.phone || null}
      )
    `;
  } catch (e) {
    // the order row didn't save — put back any stock we already reserved
    try { await releaseTaken(stock.taken || []); } catch (e2) {}
    if (e.message && /duplicate key/i.test(e.message)) {
      return res.status(409).json({ ok: false, error: 'That order id already exists — please try again.', code: 'DUP_ID' });
    }
    console.error('[orders] insert failed:', e);
    return res.status(500).json({ ok: false, error: 'Could not save the order.' });
  }

  if (order.promo && order.promo.code) {
    try { await sql`UPDATE coupons SET usage_count = usage_count + 1 WHERE code = ${order.promo.code}`; } catch (e) { console.error('[orders] coupon usage increment failed:', e); }
  }

  // the order exists — stop any abandoned-cart reminders for this shopper
  // right now. Never allowed to fail the order itself.
  try { await abandoned.markRecovered(order); } catch (e) { console.error('[orders] abandoned-cart recovery mark failed:', e); }

  // never lets a Meta outage/misconfiguration delay or fail order creation —
  // logged, not thrown; fires exactly once per saved order (see capi.js)
  const capi = await sendPurchaseCAPI(order, req).catch(e => ({ ok: false, error: e.message }));
  if (!capi.ok && !capi.skipped) console.error('[orders] Meta CAPI Purchase failed:', capi.error);

  // email/WhatsApp and the dashboard push alert go out together; neither throws
  // the CDN copy of the catalogue is cleared too, so the new stock shows at once
  const [notify, push] = await Promise.all([notifyOrder(order), pushNewOrder(order), purgeStore()]);
  if (!push.ok && !push.skipped) console.error('[orders] dashboard push alert failed:', push.error || push);
  return res.status(200).json({ ok: true, order: { ...order, _notify: notify } });
}

async function getOrder(req, res) {
  const id = req.query.id;
  if (!id || typeof id !== 'string') return res.status(400).json({ ok: false, error: 'Missing order id.' });
  if (!sql) return res.status(500).json({ ok: false, error: 'Database is not configured.' });

  const rows = await sql`SELECT * FROM orders WHERE id = ${id} LIMIT 1`;
  if (!rows.length) return res.status(404).json({ ok: false, error: 'Order not found.' });
  return res.status(200).json({ ok: true, order: rowToOrder(rows[0]) });
}

function siteBaseUrl(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '');
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}

function parseBody(req) {
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { return null; } }
  return body && typeof body === 'object' ? body : null;
}

async function abandonedCartRoute(req, res, action) {
  if (!sql) return res.status(500).json({ ok: false, error: 'Database is not configured.' });

  if (action === 'cart-capture') {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Method not allowed.' }); }
    const body = parseBody(req);
    if (!body) return res.status(400).json({ ok: false, error: 'Invalid JSON body.' });
    const result = await abandoned.captureCart(body);
    if (result.error) return res.status(400).json({ ok: false, error: result.error });
    return res.status(200).json({ ok: true, token: result.token });
  }

  if (action === 'cart-restore') {
    const result = await abandoned.restorePage(String(req.query.t || ''), req.query.s);
    if (result.redirect) { res.setHeader('Location', result.redirect); return res.status(302).end(); }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(result.html);
  }

  if (action === 'cart-unsubscribe') {
    await abandoned.unsubscribe(String(req.query.t || ''));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send('<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The Pink Room</title></head><body style="font-family:Arial,sans-serif;background:#f8f4ee;color:#1c1a17;text-align:center;padding-top:30vh"><p style="letter-spacing:3px;font-size:13px">THE PINK ROOM</p><p style="font-size:14px">You will not receive any more reminders about this bag.</p><p><a href="/" style="color:#c9a97c">Back to the store</a></p></body></html>');
  }

  // Public "tick" for the scheduled GitHub Action (.github/workflows/cart-reminders.yml).
  // Safe without a secret: it can only send reminders that are already due,
  // and runs at most once every 5 minutes no matter how often it's called —
  // exactly what any visitor's analytics heartbeat already triggers.
  if (action === 'cart-delete') {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Method not allowed.' }); }
    const deleted = await abandoned.deleteCart({ token: String(req.query.t || '') });
    return res.status(200).json({ ok: true, deleted });
  }

  if (action === 'cart-tick') {
    const summary = await abandoned.runRemindersIfDue(siteBaseUrl(req));
    return res.status(200).json({ ok: true, ran: !!summary, sent: summary ? summary.sent.length : 0 });
  }

  if (action === 'cart-reminders') {
    // Vercel Cron sends "Authorization: Bearer <CRON_SECRET>"; an external
    // cron (cron-job.org etc.) can pass ?key=<CRON_SECRET> instead
    const secret = abandoned.cronKey();
    const given = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || String(req.query.key || '');
    const a = Buffer.from(given), b = Buffer.from(secret || '');
    if (!secret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ ok: false, error: 'Unauthorized.' });
    const summary = await abandoned.runReminders(siteBaseUrl(req));
    return res.status(200).json({ ok: true, ...summary });
  }
  return null;
}

/* ---------- "rate your experience" -> next-order coupon ----------
   POST /api/orders?action=experience-review  { orderId, rating, comment }
   The thank-you page calls this once per order. We trust nothing from the
   browser except the order id: name/email/phone come from the saved order,
   the coupon is generated here, and UNIQUE(order_id) + a per-customer
   check stop anyone farming codes. */
const REWARD_PCT = 5;
const REWARD_DAYS = 30;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeRewardCode() {
  const b = crypto.randomBytes(6);
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_CHARS[b[i] % CODE_CHARS.length];
  return 'PINK-' + s;
}

async function experienceReview(req, res) {
  if (!sql) return res.status(500).json({ ok: false, error: 'Database is not configured.' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { return res.status(400).json({ ok: false, error: 'Invalid JSON body.' }); } }
  const { orderId, rating, comment } = body || {};
  const r = Math.round(Number(rating));
  if (!orderId) return res.status(400).json({ ok: false, error: 'Missing order.' });
  if (!r || r < 1 || r > 5) return res.status(400).json({ ok: false, error: 'Please choose 1-5 stars.' });
  const text = comment ? String(comment).trim().slice(0, 1000) : '';

  const orders = await sql`SELECT id, customer->>'name' AS customer_name, customer_email, customer_phone FROM orders WHERE id = ${String(orderId)}`;
  if (!orders.length) return res.status(404).json({ ok: false, error: 'Order not found.' });
  const o = orders[0];

  // already reviewed this order -> hand back the same code instead of a new one
  const prev = await sql`SELECT coupon_code FROM experience_reviews WHERE order_id = ${o.id}`;
  if (prev.length) return res.status(200).json({ ok: true, code: prev[0].coupon_code, pct: REWARD_PCT, again: true });

  // one reward per customer (same email or phone), not one per order
  const dup = await sql`
    SELECT coupon_code FROM experience_reviews
    WHERE coupon_code IS NOT NULL AND ((${o.customer_email}::text IS NOT NULL AND email = ${o.customer_email}) OR (${o.customer_phone}::text IS NOT NULL AND phone = ${o.customer_phone}))
    LIMIT 1`;
  const rewarded = !dup.length;

  let code = null;
  if (rewarded) {
    const expires = new Date(Date.now() + REWARD_DAYS * 86400000).toISOString();
    for (let i = 0; i < 5 && !code; i++) {
      const c = makeRewardCode();
      const ins = await sql`
        INSERT INTO coupons (code, type, value, label, usage_limit, expires_at, active)
        VALUES (${c}, 'percent', ${REWARD_PCT}, ${REWARD_PCT + '% thank-you discount'}, 1, ${expires}, true)
        ON CONFLICT (code) DO NOTHING RETURNING code`;
      if (ins.length) code = c;
    }
  }

  try {
    await sql`
      INSERT INTO experience_reviews (order_id, name, email, phone, rating, comment, coupon_code)
      VALUES (${o.id}, ${o.customer_name}, ${o.customer_email}, ${o.customer_phone}, ${r}, ${text || null}, ${code})`;
  } catch (e) {
    if (e && e.code === '23505') { // double-click / second tab won the race
      const again = await sql`SELECT coupon_code FROM experience_reviews WHERE order_id = ${o.id}`;
      if (code) await sql`DELETE FROM coupons WHERE code = ${code}`;
      return res.status(200).json({ ok: true, code: again.length ? again[0].coupon_code : null, pct: REWARD_PCT, again: true });
    }
    throw e;
  }
  // Two emails, sent together (best effort — a mail failure never undoes the
  // review or the coupon): the customer gets their code, the shop gets the
  // review with a button that opens the dashboard to approve it.
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const base = host ? `${proto}://${host}` : '';
  const fail = e => ({ ok: false, error: e && e.message });
  const [toShop, toCustomer] = await Promise.all([
    notifyShopReview({ orderId: o.id, name: o.customer_name, email: o.customer_email, phone: o.customer_phone, rating: r, comment: text, code, pct: REWARD_PCT, days: REWARD_DAYS, dashboardUrl: base ? base + '/dashboard-reviews' : '' }).catch(fail),
    (code && o.customer_email) ? sendRewardEmail(o.customer_email, o.customer_name, code, REWARD_PCT, REWARD_DAYS, base).catch(fail) : Promise.resolve({ ok: true, skipped: true })
  ]);
  if (!toShop.ok) console.error('[orders] shop review email failed:', toShop.error);
  if (!toCustomer.ok) console.error('[orders] reward email failed:', toCustomer.error);
  return res.status(200).json({ ok: true, code, pct: REWARD_PCT, days: REWARD_DAYS, rewarded });
}

module.exports = async (req, res) => {
  const action = req.query.action;
  if (action && action.startsWith('cart-')) {
    try {
      const handled = await abandonedCartRoute(req, res, action);
      if (handled !== null) return handled;
    } catch (e) {
      console.error('[orders] ' + action + ' error:', e);
      return res.status(500).json({ ok: false, error: 'Something went wrong.' });
    }
  }
  if (req.query.action === 'paymob-webhook') {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Method not allowed.' }); }
    return paymobWebhook(req, res);
  }
  if (req.query.action === 'experience-review') {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Method not allowed.' }); }
    try { return await experienceReview(req, res); }
    catch (e) { console.error('[orders] experience-review error:', e); return res.status(500).json({ ok: false, error: 'Could not save your review.' }); }
  }
  if (req.query.action === 'validate-coupon') {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Method not allowed.' }); }
    return validateCouponPreview(req, res);
  }
  if (req.query.action === 'upload-receipt') {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Method not allowed.' }); }
    return uploadPaymentReceipt(req, res);
  }
  if (req.query.action === 'shipping-methods') {
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ ok: false, error: 'Method not allowed.' }); }
    if (!sql) return res.status(200).json({ ok: true, methods: DEFAULT_SHIPPING_METHODS });
    try {
      const methods = await getSetting('shipping_methods', DEFAULT_SHIPPING_METHODS);
      // asked on every page that shows the bag — let Vercel's edge serve it
      // for 5 min so page views don't each wake the database. Vercel's own
      // header, because vercel.json sets no-store on Cache-Control for /api/*.
      cdnCache(res, { ttl: 86400, fallback: 3600 });
      return res.status(200).json({ ok: true, methods });
    } catch (e) {
      console.error('[orders] shipping-methods error:', e);
      return res.status(200).json({ ok: true, methods: DEFAULT_SHIPPING_METHODS }); // never break checkout over this
    }
  }
  if (req.method === 'POST') return createOrder(req, res);
  if (req.method === 'GET') return getOrder(req, res);
  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ ok: false, error: 'Method not allowed.' });
};
