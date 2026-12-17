/* ============================================================
   THE PINK ROOM — order notifications
   Shared by /api/orders.js. Sends three notifications in parallel:
     1. Order-details email to the shop's own Gmail
     2. Order-confirmation email to the customer's entered email
     3. Order-details WhatsApp message to the shop's WhatsApp number
   One channel failing never blocks the others — each result is
   reported back separately so the caller can log (not block) on a
   partial failure.

   Required environment variables (set in Vercel → Project → Settings
   → Environment Variables, never committed to the repo):
     GMAIL_USER            e.g. thepinkroomeg@gmail.com
     GMAIL_APP_PASSWORD    16-character Gmail App Password (not the
                            normal account password — see BACKEND-SETUP.md)
     SHOP_NOTIFY_EMAIL     where the "new order" email goes (defaults
                            to GMAIL_USER if unset)
     CALLMEBOT_APIKEY      from callmebot.com — WhatsApp their bot number
                            once from the shop's WhatsApp to get this
     SHOP_WHATSAPP_TO      the shop's WhatsApp number that receives the
                            notification, with country code e.g.
                            +201207803666 (same number that sent the
                            CallMeBot activation message)
   ============================================================ */

const nodemailer = require('nodemailer');
const mailer = require('./mailer');
const crypto = require('crypto');
const { getSetting } = require('./settings');
const { sql } = require('./db');

/* Email delivery log — every order / review email records whether Gmail
   accepted it (or the exact error), so "the email never came" can be
   answered from the dashboard instead of guessing. Never throws. */
let emailLogReady = false;
async function logEmail(kind, to, result) {
  if (!sql) return;
  try {
    if (!emailLogReady) {
      await sql`CREATE TABLE IF NOT EXISTS email_log (
        id bigserial PRIMARY KEY, kind text NOT NULL, to_addr text, ok boolean NOT NULL, error text,
        created_at timestamptz NOT NULL DEFAULT now())`;
      emailLogReady = true;
    }
    await sql`INSERT INTO email_log (kind, to_addr, ok, error) VALUES (${kind}, ${to || null}, ${!!(result && result.ok)}, ${result && !result.ok ? String(result.error || 'unknown').slice(0, 400) : null})`;
  } catch (e) { console.error('[email_log]', e.message); }
}
async function getEmailLog(limit) {
  if (!sql) return [];
  try {
    await sql`CREATE TABLE IF NOT EXISTS email_log (
      id bigserial PRIMARY KEY, kind text NOT NULL, to_addr text, ok boolean NOT NULL, error text,
      created_at timestamptz NOT NULL DEFAULT now())`;
    const rows = await sql`SELECT kind, to_addr, ok, error, created_at FROM email_log ORDER BY id DESC LIMIT ${limit || 30}`;
    return rows.map(r => ({ kind: r.kind, to: r.to_addr, ok: r.ok, error: r.error, at: new Date(r.created_at).getTime() }));
  } catch (e) { return []; }
}

/* HTML-only emails from a fresh Gmail sender are far more likely to land in
   Spam. Every customer email also carries a plain-text twin and a Reply-To. */
function htmlToText(html) {
  return String(html || '')
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|div|tr|h1|h2|h3|li)>|<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '  ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&middot;/g, '·').replace(/&minus;/g, '-').replace(/&rarr;/g, '→').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const money = (n) => 'EGP ' + Math.round(Number(n) || 0).toLocaleString('en-US');
const GOLD = '#c9a97c';
const INK = '#1c1a17';
const CREAM = '#f8f4ee';

/* Same country list checkout.js ships with (see COUNTRIES there) — kept
   as a plain code->name map here since notifications only ever need the
   display name, not the flag/dial-code fields the checkout UI also uses.
   order.shippingAddress.country is a code like "EG"/"SA"; anything older
   or missing falls back to Egypt, which was the only option before this
   field existed. */
const COUNTRY_NAMES = {
  EG: 'Egypt', SA: 'Saudi Arabia', AE: 'United Arab Emirates', QA: 'Qatar',
  IQ: 'Iraq', TN: 'Tunisia', JO: 'Jordan', OM: 'Oman', KW: 'Kuwait',
  MA: 'Morocco', DZ: 'Algeria'
};
const countryName = (code) => COUNTRY_NAMES[code] || COUNTRY_NAMES.EG;

/* Dashboard-editable pieces of the notifications — subjects, the two
   short customer-facing lines, and the WhatsApp message. Deliberately
   NOT the whole HTML layout: these are safe to edit as plain strings
   (can't break the email's markup), while the branded template around
   them stays consistent. Read once per notifyOrder() call, falling
   back to these exact defaults if nothing's been configured, so
   behavior is unchanged until an admin actually edits something. */
const DEFAULT_TEMPLATES = {
  shopEmailSubject: '🔔 New Order #{orderId} — {total}',
  customerEmailSubject: 'Your Pink Room order #{orderId} is confirmed',
  customerEmailIntro: 'Your order has been placed and is being prepared.',
  customerEmailFooter: 'Questions about your order? WhatsApp us at {shopWhatsapp} or reply to this email.',
  whatsappTemplate: [
    '🛍️ *New Order — The Pink Room*',
    'Order #{orderId}',
    '',
    '👤 {customerName}',
    '📞 {customerPhone}',
    '✉️ {customerEmail}',
    '📍 {address}',
    '',
    '{items}',
    '',
    'Subtotal: {subtotal}',
    '{discountLine}',
    'Shipping: {shipping}',
    '*Total: {total}*',
    '',
    '💳 {paymentMethod} ({paymentStatus})',
    '{receiptLine}',
    '🚚 {shippingMethod} — {deliveryLabel}',
    '{notesLine}'
  ].join('\n')
};

/* {placeholder} substitution — simple and predictable, no template
   engine dependency for a handful of fields. */
function fillTemplate(str, vars) {
  return String(str || '').replace(/\{(\w+)\}/g, (m, key) => (key in vars ? vars[key] : m));
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function itemsRowsHtml(items) {
  return items.map(i => `
    <tr>
      <td style="padding:10px 8px;border-bottom:1px solid #e2d8c6;font-size:13px;color:${INK}">
        <b>${escapeHtml(i.name)}</b>${i.variant ? `<br><span style="color:#6b6459;font-size:11.5px">${escapeHtml(i.variant)}</span>` : ''}
      </td>
      <td style="padding:10px 8px;border-bottom:1px solid #e2d8c6;font-size:13px;color:${INK};text-align:center">${i.qty}</td>
      <td style="padding:10px 8px;border-bottom:1px solid #e2d8c6;font-size:13px;color:${INK};text-align:right">${money(i.price * i.qty)}</td>
    </tr>`).join('');
}
function pricingRowsHtml(p, promo) {
  let rows = `<tr><td style="padding:4px 8px;font-size:13px;color:#6b6459">Subtotal</td><td style="padding:4px 8px;font-size:13px;text-align:right">${money(p.subtotal)}</td></tr>`;
  if (p.discount) rows += `<tr><td style="padding:4px 8px;font-size:13px;color:#6b6459">Discount${promo ? ' (' + escapeHtml(promo.code) + ')' : ''}</td><td style="padding:4px 8px;font-size:13px;text-align:right;color:#5a7a52">&minus;${money(p.discount)}</td></tr>`;
  rows += `<tr><td style="padding:4px 8px;font-size:13px;color:#6b6459">Shipping</td><td style="padding:4px 8px;font-size:13px;text-align:right">${money(p.shipping)}</td></tr>`;
  rows += `<tr><td style="padding:10px 8px 4px;font-size:16px;font-weight:700;border-top:1.5px solid ${INK}">Total</td><td style="padding:10px 8px 4px;font-size:16px;font-weight:700;text-align:right;border-top:1.5px solid ${INK}">${money(p.total)}</td></tr>`;
  return rows;
}

function shopEmailHtml(order) {
  const c = order.customer, a = order.shippingAddress;
  return `<div style="font-family:Arial,Helvetica,sans-serif;background:${CREAM};padding:28px 16px">
    <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2d8c6;border-radius:6px;overflow:hidden">
      <div style="background:${INK};padding:20px 24px">
        <p style="margin:0;color:${GOLD};font-size:11px;letter-spacing:2px">NEW ORDER RECEIVED</p>
        <h1 style="margin:6px 0 0;color:#fff;font-size:22px;font-weight:400">#${escapeHtml(order.id)}</h1>
      </div>
      <div style="padding:22px 24px">
        <table style="width:100%;border-collapse:collapse;margin-bottom:18px">
          <tr><td style="padding:4px 0;font-size:12px;color:#6b6459;width:140px">Customer</td><td style="padding:4px 0;font-size:13px"><b>${escapeHtml(c.name)}</b></td></tr>
          <tr><td style="padding:4px 0;font-size:12px;color:#6b6459">Phone</td><td style="padding:4px 0;font-size:13px"><a href="tel:${escapeHtml(c.phone)}">${escapeHtml(c.phone)}</a></td></tr>
          <tr><td style="padding:4px 0;font-size:12px;color:#6b6459">Email</td><td style="padding:4px 0;font-size:13px"><a href="mailto:${escapeHtml(c.email)}">${escapeHtml(c.email)}</a></td></tr>
          <tr><td style="padding:4px 0;font-size:12px;color:#6b6459;vertical-align:top">Address</td><td style="padding:4px 0;font-size:13px">${escapeHtml([a.street, a.apt].filter(Boolean).join(', '))}<br>${escapeHtml([a.city, a.governorate].filter(Boolean).join(', '))}, ${escapeHtml(countryName(a.country))}</td></tr>
          <tr><td style="padding:4px 0;font-size:12px;color:#6b6459">Shipping</td><td style="padding:4px 0;font-size:13px">${escapeHtml(order.shippingMethod.label)} (${escapeHtml(order.shippingMethod.sub)})</td></tr>
          <tr><td style="padding:4px 0;font-size:12px;color:#6b6459">Payment</td><td style="padding:4px 0;font-size:13px">${escapeHtml(order.paymentMethod.label)} &middot; <b>${escapeHtml(order.paymentStatus.toUpperCase())}</b></td></tr>
          ${order.paymentMethod.senderNumber ? `<tr><td style="padding:4px 0;font-size:12px;color:#6b6459">Paid from</td><td style="padding:4px 0;font-size:13px"><b>${escapeHtml(order.paymentMethod.senderNumber)}</b></td></tr>` : ''}
          ${order.notes ? `<tr><td style="padding:4px 0;font-size:12px;color:#6b6459;vertical-align:top">Notes</td><td style="padding:4px 0;font-size:13px">${escapeHtml(order.notes)}</td></tr>` : ''}
        </table>
        ${order.paymentMethod.receiptUrl ? `
        <div style="margin-bottom:18px">
          <p style="margin:0 0 8px;font-size:11px;letter-spacing:1px;color:#6b6459">INSTAPAY TRANSFER RECEIPT</p>
          <a href="${escapeHtml(order.paymentMethod.receiptUrl)}" target="_blank">
            <img src="${escapeHtml(order.paymentMethod.receiptUrl)}" alt="InstaPay receipt" style="max-width:260px;width:100%;border-radius:4px;border:1px solid #e2d8c6;display:block">
          </a>
        </div>` : ''}
        <table style="width:100%;border-collapse:collapse;margin-bottom:6px">
          <thead><tr>
            <th style="text-align:left;padding:6px 8px;font-size:10.5px;letter-spacing:1px;color:#fff;background:${INK}">ITEM</th>
            <th style="text-align:center;padding:6px 8px;font-size:10.5px;letter-spacing:1px;color:#fff;background:${INK}">QTY</th>
            <th style="text-align:right;padding:6px 8px;font-size:10.5px;letter-spacing:1px;color:#fff;background:${INK}">TOTAL</th>
          </tr></thead>
          <tbody>${itemsRowsHtml(order.items)}</tbody>
        </table>
        <table style="width:100%;border-collapse:collapse">${pricingRowsHtml(order.pricing, order.promo)}</table>
      </div>
    </div>
  </div>`;
}

function customerEmailHtml(order, tpl, storeSettings) {
  const c = order.customer, a = order.shippingAddress;
  return `<div style="font-family:Arial,Helvetica,sans-serif;background:${CREAM};padding:28px 16px">
    <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2d8c6;border-radius:6px;overflow:hidden">
      <div style="background:${INK};padding:28px 24px;text-align:center">
        <p style="margin:0 0 6px;font-family:Georgia,serif;font-size:13px;letter-spacing:3px;color:${GOLD}">THE PINK ROOM</p>
        <h1 style="margin:0;color:#fff;font-size:23px;font-weight:400;font-style:italic">Thank you, ${escapeHtml(c.name.split(' ')[0] || c.name)}!</h1>
        <p style="margin:10px 0 0;color:rgba(255,255,255,.7);font-size:13px">${escapeHtml(tpl.customerEmailIntro)}</p>
      </div>
      <div style="padding:22px 24px">
        <table style="width:100%;border-collapse:collapse;margin-bottom:18px;background:${CREAM};border-radius:4px">
          <tr><td style="padding:12px 14px;font-size:11px;letter-spacing:1px;color:#6b6459">ORDER NUMBER</td><td style="padding:12px 14px;font-size:14px;font-weight:700;text-align:right;color:${GOLD}">#${escapeHtml(order.id)}</td></tr>
          <tr><td style="padding:0 14px 12px;font-size:11px;letter-spacing:1px;color:#6b6459">ESTIMATED DELIVERY</td><td style="padding:0 14px 12px;font-size:13px;text-align:right">${escapeHtml(order.delivery.days)}</td></tr>
        </table>
        <p style="margin:0 0 8px;font-size:11px;letter-spacing:2px;color:#6b6459">ORDER DETAILS &middot; \u062a\u0641\u0627\u0635\u064a\u0644 \u0627\u0644\u0637\u0644\u0628</p>
        <table style="width:100%;border-collapse:collapse;margin-bottom:6px">
          <thead><tr>
            <th style="text-align:left;padding:6px 8px;font-size:10.5px;letter-spacing:1px;color:#fff;background:${INK}">ITEM</th>
            <th style="text-align:center;padding:6px 8px;font-size:10.5px;letter-spacing:1px;color:#fff;background:${INK}">QTY</th>
            <th style="text-align:right;padding:6px 8px;font-size:10.5px;letter-spacing:1px;color:#fff;background:${INK}">TOTAL</th>
          </tr></thead>
          <tbody>${itemsRowsHtml(order.items)}</tbody>
        </table>
        <table style="width:100%;border-collapse:collapse;margin-bottom:20px">${pricingRowsHtml(order.pricing, order.promo)}</table>
        <p style="font-size:12px;color:#6b6459;line-height:1.8;margin-bottom:4px"><b style="color:${INK}">Delivery address:</b><br>${escapeHtml([a.street, a.apt].filter(Boolean).join(', '))}, ${escapeHtml([a.city, a.governorate].filter(Boolean).join(', '))}, ${escapeHtml(countryName(a.country))}</p>
        <p style="font-size:12px;color:#6b6459;line-height:1.8;margin-bottom:4px"><b style="color:${INK}">Name:</b> ${escapeHtml(c.name)}<br><b style="color:${INK}">Phone:</b> ${escapeHtml(c.phone)}${c.email ? `<br><b style="color:${INK}">Email:</b> ${escapeHtml(c.email)}` : ''}</p>
        <p style="font-size:12px;color:#6b6459;line-height:1.8;margin-bottom:4px"><b style="color:${INK}">Shipping:</b> ${escapeHtml(order.shippingMethod.label)}${order.shippingMethod.sub ? ' (' + escapeHtml(order.shippingMethod.sub) + ')' : ''}</p>
        <p style="font-size:12px;color:#6b6459;line-height:1.8;margin-bottom:4px"><b style="color:${INK}">Payment method:</b> ${escapeHtml(order.paymentMethod.label)}</p>
        ${order.notes ? `<p style="font-size:12px;color:#6b6459;line-height:1.8;margin-bottom:4px"><b style="color:${INK}">Your notes:</b> ${escapeHtml(order.notes)}</p>` : ''}
        <div style="height:16px"></div>
        <p style="font-size:12.5px;color:#6b6459;line-height:1.8;text-align:center;border-top:1px solid #e2d8c6;padding-top:16px">${fillTemplate(escapeHtml(tpl.customerEmailFooter), { shopWhatsapp: `<a href="https://wa.me/${String((storeSettings && storeSettings.whatsapp) || '+201207803666').replace(/[^0-9]/g, '')}" style="color:${GOLD}">${escapeHtml((storeSettings && storeSettings.whatsapp) || '+20 120 780 3666')}</a>` })}</p>
      </div>
    </div>
  </div>`;
}

function whatsappText(order, tpl) {
  const c = order.customer, a = order.shippingAddress, p = order.pricing;
  const items = order.items.map(i => `• ${i.name}${i.variant ? ' (' + i.variant + ')' : ''} x${i.qty} — ${money(i.price * i.qty)}`).join('\n');
  const filled = fillTemplate(tpl.whatsappTemplate, {
    orderId: order.id,
    customerName: c.name,
    customerPhone: c.phone,
    customerEmail: c.email || '—',
    address: `${[a.street, a.apt].filter(Boolean).join(', ')}, ${[a.city, a.governorate].filter(Boolean).join(', ')}, ${countryName(a.country)}`,
    items,
    subtotal: money(p.subtotal),
    discountLine: p.discount ? `Discount: -${money(p.discount)}` : '',
    shipping: money(p.shipping),
    total: money(p.total),
    paymentMethod: order.paymentMethod.label,
    paymentStatus: order.paymentStatus,
    // InstaPay orders carry the customer's transfer screenshot as a
    // Cloudinary URL (uploaded from checkout.js before the order was
    // placed) — dropped straight into the WhatsApp text as a link since
    // CallMeBot only relays plain text, not attachments. Tapping it opens
    // the receipt the same way any shared photo link would.
    receiptLine: [
      order.paymentMethod.senderNumber ? `📲 Paid from: ${order.paymentMethod.senderNumber}` : '',
      order.paymentMethod.receiptUrl ? `🧾 Receipt: ${order.paymentMethod.receiptUrl}` : ''
    ].filter(Boolean).join('\n'),
    shippingMethod: order.shippingMethod.label,
    deliveryLabel: order.delivery.label,
    notesLine: order.notes ? `📝 ${order.notes}` : ''
  });
  // collapse the up-to-two blank lines left behind when discountLine/notesLine were empty
  return filled.replace(/\n{3,}/g, '\n\n').trim();
}

async function sendEmails(order, tpl, storeSettings) {
  const user = process.env.GMAIL_USER || mailer.shopAddress();
  const transporter = mailer.createTransport();
  if (!transporter) throw new Error('Email is not configured (RESEND_API_KEY, or GMAIL_USER / GMAIL_APP_PASSWORD).');

  const shopTo = process.env.SHOP_NOTIFY_EMAIL || user;
  const results = {};
  const vars = { orderId: order.id, total: money(order.pricing.total) };

  results.shopEmail = await transporter.sendMail({
    from: `"The Pink Room" <${user}>`,
    to: shopTo,
    subject: fillTemplate(tpl.shopEmailSubject, vars),
    html: shopEmailHtml(order)
  }).then(() => ({ ok: true })).catch(e => ({ ok: false, error: e.message }));

  await logEmail('order-shop', shopTo, results.shopEmail);

  if (order.customer && order.customer.email) {
    results.customerEmail = await transporter.sendMail({
      from: `"The Pink Room" <${user}>`,
      to: order.customer.email,
      subject: fillTemplate(tpl.customerEmailSubject, vars),
      replyTo: shopTo,
      html: customerEmailHtml(order, tpl, storeSettings),
      text: htmlToText(customerEmailHtml(order, tpl, storeSettings))
    }).then(() => ({ ok: true })).catch(e => ({ ok: false, error: e.message }));
  } else {
    results.customerEmail = { ok: false, error: 'No customer email provided.' };
  }
  await logEmail('order-customer', order.customer && order.customer.email, results.customerEmail);

  return results;
}

/* Sent via CallMeBot (callmebot.com) — a free, no-signup WhatsApp relay for
   personal/small-business use: you WhatsApp their bot number once to
   authorize your own number, it replies with an API key, and from then on
   a plain GET request to this endpoint delivers a text message to that same
   number. No Meta developer account / business verification needed. */
/* Green API (green-api.com) — preferred when configured. A WhatsApp account
   is linked to an "instance" by scanning a QR code, then this POST sends a
   message from that account to SHOP_WHATSAPP_TO. Falls back to CallMeBot
   when the GREENAPI_* vars are not set.
   GREENAPI_ID_INSTANCE, GREENAPI_API_TOKEN, optional GREENAPI_API_URL
   (the "apiUrl" shown on the instance page; defaults to api.green-api.com). */
async function sendGreenApi(to, text) {
  const id = process.env.GREENAPI_ID_INSTANCE;
  const token = process.env.GREENAPI_API_TOKEN;
  const base = (process.env.GREENAPI_API_URL || 'https://api.green-api.com').replace(/\/+$/, '');
  const resp = await fetch(`${base}/waInstance${id}/sendMessage/${token}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chatId: `${String(to).replace(/[^0-9]/g, '')}@c.us`, message: text })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.idMessage) throw new Error(data.message || `Green API responded ${resp.status}`);
  return { status: 'sent', id: data.idMessage };
}

async function sendWhatsapp(order, tpl) {
  const to = process.env.SHOP_WHATSAPP_TO;
  if (to && process.env.GREENAPI_ID_INSTANCE && process.env.GREENAPI_API_TOKEN) {
    return sendGreenApi(to, whatsappText(order, tpl));
  }
  const apiKey = process.env.CALLMEBOT_APIKEY;
  if (!apiKey || !to) throw new Error('GREENAPI_* (or CALLMEBOT_APIKEY) / SHOP_WHATSAPP_TO not configured.');

  const url = 'https://api.callmebot.com/whatsapp.php?' + new URLSearchParams({
    phone: to,
    text: whatsappText(order, tpl),
    apikey: apiKey
  }).toString();

  const resp = await fetch(url);
  const text = await resp.text().catch(() => '');
  if (!resp.ok || /error|invalid|not allowed/i.test(text)) {
    throw new Error(text || `CallMeBot responded ${resp.status}`);
  }
  return { status: text };
}

/* Fires all three notifications in parallel. Never throws — every failure
   is captured per-channel in the returned object. */
async function notifyOrder(order) {
  // never let a template-loading hiccup block the notification itself —
  // fall straight back to the exact defaults if settings can't be read
  const tpl = await getSetting('notification_templates', DEFAULT_TEMPLATES).catch(() => DEFAULT_TEMPLATES);
  const merged = { ...DEFAULT_TEMPLATES, ...tpl }; // fills in any field an older/partial saved template is missing
  // same Store Settings (Dashboard) WhatsApp number the storefront shows —
  // so the customer email's "chat with us" link matches the real number
  const storeSettings = await getSetting('store_settings', { whatsapp: '+201207803666' }).catch(() => ({ whatsapp: '+201207803666' }));

  const [emailResult, whatsappResult] = await Promise.allSettled([
    sendEmails(order, merged, storeSettings),
    sendWhatsapp(order, merged)
  ]);

  return {
    shopEmail: emailResult.status === 'fulfilled' ? emailResult.value.shopEmail : { ok: false, error: emailResult.reason.message },
    customerEmail: emailResult.status === 'fulfilled' ? emailResult.value.customerEmail : { ok: false, error: emailResult.reason.message },
    whatsapp: whatsappResult.status === 'fulfilled' ? { ok: true } : { ok: false, error: whatsappResult.reason.message }
  };
}

/* ============================================================
   Newsletter — the homepage "Stay Inspired" form (api/products.js's
   ?action=newsletter-subscribe) and the "notify subscribers" checkbox
   on the product form (api/admin/products.js). Reuses the same Gmail
   transporter/credentials as order emails — no separate setup needed.
   ============================================================ */

/* Every unsubscribe link is signed so nobody can unsubscribe someone
   else's email by guessing it — HMAC over the email using the same
   session secret already required for the dashboard, with a distinct
   prefix so this token can never be replayed as a login session or
   vice versa. */
function unsubscribeToken(email) {
  const secret = process.env.ADMIN_SESSION_SECRET || '';
  return crypto.createHmac('sha256', 'newsletter-unsub:' + secret).update(email.toLowerCase()).digest('hex');
}
function verifyUnsubscribeToken(email, token) {
  if (!email || !token) return false;
  const expected = unsubscribeToken(email);
  const a = Buffer.from(token), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function getTransporter() {
  const transporter = mailer.createTransport();
  if (!transporter) return null;
  return { user: process.env.GMAIL_USER || mailer.shopAddress(), transporter };
}

function unsubscribeFooter(email, baseUrl) {
  const token = unsubscribeToken(email);
  const link = `${baseUrl}/api/products?action=newsletter-unsubscribe&email=${encodeURIComponent(email)}&token=${token}`;
  return `<p style="font-size:11px;color:#9a9184;text-align:center;margin-top:24px">
    You're receiving this because you subscribed at The Pink Room.
    <a href="${link}" style="color:#9a9184">Unsubscribe</a>
  </p>`;
}

async function sendNewsletterWelcome(email, baseUrl) {
  const t = getTransporter();
  if (!t) return { ok: false, error: 'Email is not configured (RESEND_API_KEY, or GMAIL_USER / GMAIL_APP_PASSWORD).' };
  try {
    await t.transporter.sendMail({
      from: `"The Pink Room" <${t.user}>`,
      to: email,
      subject: "You're in — welcome to The Pink Room",
      html: `<div style="font-family:Arial,Helvetica,sans-serif;background:${CREAM};padding:28px 16px">
        <div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2d8c6;border-radius:6px;overflow:hidden">
          <div style="background:${INK};padding:26px 24px;text-align:center">
            <p style="margin:0;font-family:Georgia,serif;font-size:13px;letter-spacing:3px;color:${GOLD}">THE PINK ROOM</p>
            <h1 style="margin:10px 0 0;color:#fff;font-size:20px;font-weight:400;font-style:italic">Welcome to The Room</h1>
          </div>
          <div style="padding:24px;text-align:center">
            <p style="font-size:13px;color:#3a362f;line-height:1.8">You'll be the first to know about new arrivals, styling ideas and exclusive offers.</p>
          </div>
        </div>
        ${unsubscribeFooter(email, baseUrl)}
      </div>`
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* Thank-you email carrying the single-use review reward code (sent by
   api/orders.js experienceReview right after the customer rates their order).
   Bilingual (AR above EN) because the order does not record a language.
   Never throws — a failed email must not undo the review or the coupon. */
async function sendRewardEmailRaw(to, name, code, pct, days, baseUrl) {
  const t = getTransporter();
  if (!t) return { ok: false, error: 'Email is not configured (RESEND_API_KEY, or GMAIL_USER / GMAIL_APP_PASSWORD).' };
  const first = escapeHtml(String(name || '').trim().split(/\s+/)[0] || '');
  const shop = (baseUrl || 'https://thepinkroomeg.com').replace(/\/+$/, '');
  try {
    await t.transporter.sendMail({
      from: `"The Pink Room" <${t.user}>`,
      to,
      replyTo: process.env.SHOP_NOTIFY_EMAIL || t.user,
      subject: `شكراً لرأيك · Your ${pct}% thank-you code`,
      text: `شكراً ${first} على تقييمك. كود الخصم ${pct}% على طلبك الجاي: ${code} (صالح ${days} يوم، لمرة واحدة).\n\nThank you for rating your order. Your ${pct}% code for your next order: ${code} (valid ${days} days, single use).\n\n${shop}/shop.html`,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;background:#efe6d8;padding:28px 16px">
        <div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #d9cdb8;border-radius:6px;overflow:hidden">
          <div style="background:#1c1a17;padding:26px 24px;text-align:center">
            <p style="margin:0;font-family:Georgia,serif;font-size:13px;letter-spacing:3px;color:#b8a487">THE PINK ROOM</p>
          </div>
          <div style="padding:26px 24px;text-align:center">
            <p dir="rtl" style="margin:0 0 6px;font-size:15px;color:#1c1a17;line-height:1.9">شكراً ${first} على تقييمك 🤍<br>هديتنا ليكِ: خصم <b>${pct}%</b> على طلبك الجاي، صالح ${days} يوم ولمرة واحدة.</p>
            <p style="margin:14px 0 0;font-size:13px;color:#5a5348;line-height:1.8">Thank you${first ? ', ' + first : ''} for rating your order. Here is <b>${pct}% off</b> your next one — valid ${days} days, single use.</p>
            <div style="margin:22px auto;padding:16px 10px;max-width:300px;background:#efe6d8;border:1px dashed #b8a487;border-radius:4px">
              <p style="margin:0;font-family:'Courier New',monospace;font-size:26px;letter-spacing:4px;color:#1c1a17;font-weight:700">${escapeHtml(code)}</p>
            </div>
            <a href="${shop}/shop.html" style="display:inline-block;padding:12px 26px;background:#1c1a17;color:#fff;text-decoration:none;font-size:12px;letter-spacing:2px">SHOP NOW · تسوّقي الآن</a>
          </div>
        </div>
      </div>`
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* Tells the shop (same inbox as the new-order emails) the moment a customer
   rates their order: stars, comment and the reward code that was issued.
   Never throws. */
async function notifyShopReviewRaw(info) {
  const t = getTransporter();
  if (!t) return { ok: false, error: 'Email is not configured (RESEND_API_KEY, or GMAIL_USER / GMAIL_APP_PASSWORD).' };
  const stars = '\u2605'.repeat(info.rating) + '\u2606'.repeat(5 - info.rating);
  try {
    await t.transporter.sendMail({
      from: `"The Pink Room" <${t.user}>`,
      to: process.env.SHOP_NOTIFY_EMAIL || t.user,
      subject: `New review ${stars} · order ${info.orderId}`,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;background:#efe6d8;padding:24px 14px">
        <div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #d9cdb8;border-radius:6px;overflow:hidden">
          <div style="background:#1c1a17;padding:20px;text-align:center"><p style="margin:0;font-family:Georgia,serif;font-size:13px;letter-spacing:3px;color:#b8a487">NEW REVIEW</p></div>
          <div style="padding:22px 24px;font-size:14px;color:#1c1a17;line-height:1.8">
            <p style="margin:0;font-size:24px;letter-spacing:3px;color:#b8a487">${stars}</p>
            <p style="margin:12px 0 0"><b>Order:</b> ${escapeHtml(info.orderId)}<br><b>Customer:</b> ${escapeHtml(info.name || '-')}${info.email ? ' · ' + escapeHtml(info.email) : ''}${info.phone ? ' · ' + escapeHtml(info.phone) : ''}</p>
            ${info.comment ? `<p style="margin:14px 0;padding:12px 14px;background:#efe6d8;border-radius:4px">${escapeHtml(info.comment)}</p>` : ''}
            <p style="margin:14px 0 0"><b>Reward code issued:</b> ${info.code ? `<span style="font-family:'Courier New',monospace;font-size:18px;letter-spacing:3px;background:#efe6d8;padding:3px 10px;border-radius:3px">${escapeHtml(info.code)}</span> (${info.pct}% · ${info.days} days · single use)` : 'none (this customer already got one)'}</p>
            <p style="margin:16px 0 0;font-size:12px;color:#8b8173">The review stays hidden on the site until you approve it.</p>
            ${info.dashboardUrl ? `<p style="margin:18px 0 0;text-align:center"><a href="${info.dashboardUrl}" style="display:inline-block;padding:13px 28px;background:#1c1a17;color:#fff;text-decoration:none;font-size:12px;letter-spacing:2px">OPEN DASHBOARD &middot; APPROVE</a></p><p style="margin:8px 0 0;text-align:center;font-size:11px;color:#8b8173">Reviews &rarr; Order experience &rarr; Approve</p>` : ''}
          </div>
        </div>
      </div>`
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function sendRewardEmail(to, name, code, pct, days, baseUrl) {
  const r = await sendRewardEmailRaw(to, name, code, pct, days, baseUrl);
  await logEmail('review-code-customer', to, r);
  return r;
}
async function notifyShopReview(info) {
  const r = await notifyShopReviewRaw(info);
  await logEmail('review-shop', process.env.SHOP_NOTIFY_EMAIL || process.env.GMAIL_USER, r);
  return r;
}

/* Test email from the dashboard: goes to the shop inbox and returns Gmail's real answer. */
async function sendTestEmail() {
  const t = getTransporter();
  let r;
  if (!t) r = { ok: false, error: 'No email provider is configured on the server (RESEND_API_KEY, or GMAIL_USER / GMAIL_APP_PASSWORD).' };
  else {
    try {
      await t.transporter.sendMail({ from: `"The Pink Room" <${t.user}>`, to: process.env.SHOP_NOTIFY_EMAIL || t.user,
        subject: 'The Pink Room — test email', html: '<p style="font-family:Arial">If you can read this, order and review emails can be delivered.</p>' });
      r = { ok: true };
    } catch (e) { r = { ok: false, error: e.message }; }
  }
  await logEmail('test', process.env.SHOP_NOTIFY_EMAIL || (t && t.user), r);
  return { ...r, from: t && t.user, to: process.env.SHOP_NOTIFY_EMAIL || (t && t.user) };
}

/* Sent to every active subscriber when the admin ticks "notify
   subscribers" while saving a product. One send per recipient (not a
   single email with everyone BCC'd — keeps each unsubscribe link
   correctly scoped to that one address) — fine at small-list scale;
   Gmail's own sending caps are the real ceiling if this list grows
   large, at which point a dedicated bulk-email provider would be the
   next step, not a code change here. */
async function notifySubscribersNewProduct(product, emails, baseUrl) {
  const t = getTransporter();
  if (!t) return { ok: false, error: 'Email is not configured (RESEND_API_KEY, or GMAIL_USER / GMAIL_APP_PASSWORD).', sent: 0 };

  const img = (product.images && product.images[0]) || '';
  const priceHtml = product.salePrice != null
    ? `${money(product.salePrice)} <span style="text-decoration:line-through;color:#9a9184">${money(product.price)}</span>`
    : (product.price != null ? money(product.price) : '');
  const productUrl = `${baseUrl}/product.html?slug=${encodeURIComponent(product.slug)}`;

  let sent = 0, failed = 0;
  await Promise.all(emails.map(email =>
    t.transporter.sendMail({
      from: `"The Pink Room" <${t.user}>`,
      to: email,
      subject: `New at The Pink Room: ${product.name}`,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;background:${CREAM};padding:28px 16px">
        <div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2d8c6;border-radius:6px;overflow:hidden">
          <div style="background:${INK};padding:20px 24px;text-align:center">
            <p style="margin:0;font-family:Georgia,serif;font-size:12px;letter-spacing:3px;color:${GOLD}">THE PINK ROOM</p>
          </div>
          ${img ? `<img src="${img}" alt="${product.name}" style="width:100%;display:block">` : ''}
          <div style="padding:22px 24px;text-align:center">
            <h1 style="margin:0 0 8px;font-size:19px;font-weight:400;color:${INK}">${product.name}</h1>
            <p style="font-size:15px;color:${INK};margin-bottom:18px">${priceHtml}</p>
            <a href="${productUrl}" style="display:inline-block;background:${INK};color:#fff;padding:12px 28px;font-size:11px;letter-spacing:1.6px;text-decoration:none;border-radius:2px">SHOP NOW</a>
          </div>
        </div>
        ${unsubscribeFooter(email, baseUrl)}
      </div>`
    }).then(() => { sent++; }).catch(() => { failed++; })
  ));

  return { ok: true, sent, failed };
}

/* Alert the shop by email whenever the site REJECTS a customer's order
   (sold out, Cairo-only, bad promo...), so no real customer is ever lost
   silently. Never throws. */
async function notifyRejectedOrder(order, reason) {
  try {
    const t = getTransporter(); if (!t) return;
    const o = order || {}; const c = o.customer || {}; const a = o.shippingAddress || {};
    const name = [c.firstName, c.lastName].filter(Boolean).join(' ') || c.name || '-';
    const items = (o.items || []).map(i => '<li>' + escapeHtml(i.name || i.id) + (i.color ? ' — ' + escapeHtml(i.color) : '') + ' × ' + (i.qty || 1) + '</li>').join('');
    await t.transporter.sendMail({
      from: '"The Pink Room" <' + t.user + '>',
      to: process.env.SHOP_NOTIFY_EMAIL || t.user,
      subject: '⚠️ طلب اترفض على الموقع — ' + name + ' ' + (c.phone || ''),
      html: '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.7">'
        + '<h2 style="color:#b3261e">⚠️ عميل حاول يطلب والموقع رفض الطلب</h2>'
        + '<p><b>السبب:</b> ' + escapeHtml(reason) + '</p>'
        + '<p><b>الاسم:</b> ' + escapeHtml(name) + '<br><b>الموبايل:</b> ' + escapeHtml(c.phone || '-') + '<br><b>الإيميل:</b> ' + escapeHtml(c.email || '-')
        + '<br><b>العنوان:</b> ' + escapeHtml([a.street || a.address, a.area, a.city, a.governorate].filter(Boolean).join('، ') || '-') + '</p>'
        + '<p><b>المنتجات:</b></p><ul dir="ltr">' + items + '</ul>'
        + '<p>كلّم العميل عشان تكمّل معاه الطلب يدوي.</p></div>'
    });
  } catch (e) { /* alert must never break checkout */ }
}

module.exports = {
  notifyOrder, notifyRejectedOrder,
  sendNewsletterWelcome, notifySubscribersNewProduct, sendRewardEmail, notifyShopReview, sendTestEmail, getEmailLog,
  unsubscribeToken, verifyUnsubscribeToken
};
