/* One place that decides HOW email leaves the server.
   - RESEND_API_KEY set  -> Resend's HTTP API (sends from EMAIL_FROM, e.g.
     "The Pink Room <orders@thepinkroomeg.com>" once the domain is verified at
     resend.com; until then Resend only delivers to its own sandbox address).
   - otherwise           -> Gmail SMTP with GMAIL_USER / GMAIL_APP_PASSWORD
                            (the original setup, unchanged).
   Both expose the same nodemailer-style sendMail(), so no caller changes. */
const nodemailer = require('nodemailer');

function resendTransport() {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || 'The Pink Room <onboarding@resend.dev>';
  return {
    async sendMail(m) {
      const body = { from, to: Array.isArray(m.to) ? m.to : [m.to], subject: m.subject, html: m.html };
      if (m.text) body.text = m.text;
      if (m.replyTo) body.reply_to = m.replyTo;
      if (m.headers) body.headers = m.headers;
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error('Resend: ' + (d.message || d.name || r.status));
      return { id: d.id, accepted: body.to, rejected: [], response: 'resend ' + d.id };
    }
  };
}

/* Returns a transport with sendMail(), or null when nothing is configured. */
function createTransport() {
  if (process.env.RESEND_API_KEY) return resendTransport();
  const user = process.env.GMAIL_USER, pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) return null;
  return nodemailer.createTransport({ service: 'gmail', auth: { user, pass } });
}

/* The shop's own address (default inbox for shop alerts). */
function shopAddress() {
  return process.env.SHOP_NOTIFY_EMAIL || process.env.GMAIL_USER || '';
}

module.exports = { createTransport, shopAddress, usingResend: () => !!process.env.RESEND_API_KEY };
