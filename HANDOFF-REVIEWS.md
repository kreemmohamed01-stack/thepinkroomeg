# Handoff: Reviews + Promo Code feature (The Pink Room)

Paste the "Prompt" section into Claude on the desktop, with the repo `thepinkroomeg` open.

## Prompt (copy this)

أنت بتكمل شغل على موقع The Pink Room (static HTML + Vercel serverless + Neon Postgres). اقرأ ملف `HANDOFF-REVIEWS.md` في جذر المشروع كله قبل أي حاجة، وكمّل من اللي ناقص في قسم "Next steps". لا تعمل push على `main` مباشرة، اشتغل على branch وافتح Pull Request. ممنوع تضيف أي ريفيو وهمي يظهر للزوار على أنه حقيقي، والمعاينة بتتعمل بـ `?reviewsPreview=1` فقط. الألوان في أي واجهة جديدة: أبيض `#fff`، أسود `#1c1a17`، بيج فاتح `#efe6d8`، بيج غامق `#b8a487` فقط (بدون دهبي). الحركة على طريقة ovaperfume.com: easing `expo.out` = `cubic-bezier(.16,1,.3,1)` و`expo.inOut` = `cubic-bezier(.87,0,.13,1)`، مدد 0.9 إلى 1.4 ثانية، تأخير بين العناصر 0.05 إلى 0.12 ثانية. اتكلم معايا بالعربي المصري.

## What the owner asked for

Reviews across the site, with a discount as the incentive:
1. Customer orders normally (no review required before ordering).
2. On the thank-you page (`order-success.html`) they rate their order experience. They get a single-use 5% promo code for the NEXT order.
3. Approved reviews show on a luxury animated "reviews wall" section at the end of the homepage (before the footer).
4. Dashboard page to moderate them.
5. Owner wanted fake Arabic reviews shown until the first real one. We declined: only real, approved reviews are ever shown to visitors. Before the first one, the section shows an invitation. `?reviewsPreview=1` on the homepage shows clearly labelled SAMPLE cards (English or Arabic by site language), only for whoever opens that URL.

Decided design rules:
- Palette strictly white / black / light beige / dark beige (see prompt).
- Motion references: ovaperfume.com (GSAP + Lenis + ScrollTrigger, expo easings) and sn2studios.co (Shopify theme, custom cursor, Swiper). Ova's code was read; sn2 gave no specific motion code.
- Reward: 5%, valid 30 days, one use, one reward per customer (same email or phone), one review per order.

## What is built (all merged to `main` via PR #2, plus PR #3 open)

| Piece | Where |
|---|---|
| Table `experience_reviews` (UNIQUE order_id, rating, comment, coupon_code, status pending/approved/rejected) | `db/schema.sql` (end of file) |
| Create review + generate coupon `PINK-XXXXXX` into existing `coupons` table | `api/orders.js` → `POST /api/orders?action=experience-review` (function `experienceReview`) |
| Public list of approved reviews (first name + last initial only, cached 60s) | `api/products.js` → `GET /api/products?action=experience-reviews` |
| Admin list / moderate / delete | `api/admin/products.js`, same actions as product reviews plus `&kind=experience` |
| Dashboard UI: tab switch "Product reviews / Order experience" | `dashboard-reviews.html` |
| Thank-you page card: stars, black curtain wipe, black promo ticket (odometer number, scrambling code, copy button, barcode, marquee), reward saved in `localStorage` key `tpr_reward_<orderId>`; "Shop now" sets `tpr_pending_promo` which checkout already applies | `order-success.html` (CSS block `REWARD`, JS block `rate -> unlock promo code`) |
| Translations (en + ar), keys start with `rw` | `i18n.js` |
| Homepage reviews wall (CSS + JS, standalone) | `reviews-wall.css`, `reviews-wall.js`, mount point `<section class="rvw" id="rvw" hidden>` in `index.html` before `<footer>` |

Coupon rules live in `api/_lib/coupons.js` (server validates, never trusts the browser). Reward constants (`REWARD_PCT`, `REWARD_DAYS`) are at the top of `experienceReview` in `api/orders.js`.

## Status and known gaps

- PR #2 merged to `main`.
- PR #3 (Arabic preview samples + Arabic title clipping / letter-spacing fixes): https://github.com/kreemmohamed01-stack/thepinkroomeg/pull/3 — needs merging.
- **The database migration has NOT been run.** The session had no DB credentials. Run once from a machine with Vercel access:
  `vercel env pull .env.local` then `node db/migrate.js`. Until then, submitting a review on the thank-you page returns an error (orders are unaffected).
- Everything was verified only locally with a static server and mocked API responses (Playwright screenshots). The real API + DB path, the coupon actually applying at checkout, and the emailed code have not been tested end to end.
- Review moderation: new reviews are `pending` until approved in the dashboard (so nothing shows on the homepage until approval).

## Next steps (not done yet)

1. Merge PR #3, run the migration, then test end to end with a real test order: rate, copy code, apply at checkout (5% off, single use), approve in dashboard, see it on the homepage wall.
2. Send the reward code by email (and WhatsApp if available) after the customer submits. Email helpers are in `api/_lib/notify.js`.
3. Product-page reviews after delivery: link/email sent ~3 to 5 days after the order is marked delivered, with Verified Purchase badge, optional photo, and a second 5% code for the following order. Needs an order status flow (ask the owner how delivery is recorded in the dashboard).
4. Restyle the existing product-page review section (`product.html`, `loadReviews`) to match the new look: rating summary with star distribution, animated stars, same palette and easings.
5. Show average stars on product cards in shop/category.
6. Optional: Lenis smooth scroll and a custom cursor consistent with the rest of the homepage (`home-motion.js` already lazy-loads Lenis on desktop).
7. Optional: admin setting for reward percent and days instead of constants.

## Repo conventions worth knowing

- Static site on Vercel (`cleanUrls`), serverless functions in `api/`. Function count is kept low on purpose, so new public endpoints are folded into existing files via `?action=`.
- Language: `html[lang="ar"]` switches RTL; `i18n.js` holds the `t()` strings. Do not use letter-spacing on Arabic text.
- Git: never push to `main` directly. Work on a branch and open a PR.
