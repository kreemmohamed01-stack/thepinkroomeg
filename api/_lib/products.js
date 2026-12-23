/* Shared between /api/products.js (public) and /api/admin/products.js
   (dashboard CRUD) — one mapping so the shape returned to the browser
   is always identical to what catalog.js used to hardcode, meaning
   category.html / product.html / index.html don't need to know or
   care that the data now comes from Postgres instead of a JS array. */

function parseMaybe(v, fallback){
  if (v == null) return fallback;
  return typeof v === 'string' ? JSON.parse(v) : v;
}

function rowToProduct(row){
  const extra = parseMaybe(row.extra, {}) || {};
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    category: row.category,
    categoryName: row.category_name,
    subcategory: row.subcategory,
    subcategoryName: row.subcategory_name,
    size: row.size,
    price: row.price == null ? null : Number(row.price),
    salePrice: row.sale_price == null ? null : Number(row.sale_price),
    images: parseMaybe(row.images, []),
    sizeLabel: row.size_label,
    dimensions: extra.dimensions || null,
    // weight in kilograms, used only to add a per-kg shipping surcharge on
    // top of the flat shipping price — see recomputePricing() in
    // api/orders.js and the "Weight-based shipping" section of each
    // method in dashboard-shipping.html. null = no surcharge for this item.
    weight: extra.weight != null ? Number(extra.weight) : null,
    finish: extra.finish || null,
    finishes: extra.finishes || null,
    shortDescription: row.short_description,
    material: row.material,
    color: row.color,
    // tracked stock at 0 always reads Out of Stock, whatever the stored label says
    availability: (row.track_inventory && Number(row.stock_quantity) <= 0 && row.availability === 'In Stock') ? 'Out of Stock' : row.availability,
    hidden: row.is_hidden === true,
    sku: row.sku,
    collection: extra.collection || [],
    _provisional: extra._provisional || [],
    rooms: extra.rooms || [],
    // additional categories this product is also listed under, on top of
    // its primary `category` — see productPlacements() in catalog.js
    extraCategories: extra.extraCategories || [],
    // color options a customer picks between before adding to bag — each
    // { name, hex, images: [urls from `images` above], stockQuantity }.
    // hex is the dashboard-picked swatch color (null on older products —
    // product.html falls back to guessing one from the name in that case).
    // Empty array = no color choice for this product (the common case).
    colors: extra.colors || [],
    // size options a customer picks between — each { name, images, price }, a
    // free-text label (word or measurement) with an optional subset of
    // the product's photos and an optional per-size price override (null =
    // uses the product's normal price/salePrice). Empty = no size choice.
    sizeOptions: extra.sizeOptions || [],
    // per-image crop focus for the square card thumbnail — { url: "50% 30%" },
    // used as CSS object-position so the card can show the part of the photo
    // the admin picked instead of always centering it. Missing entry = center.
    imageFocus: extra.imageFocus || {},
    // true = this product is delivered inside Cairo only (dashboard toggle)
    cairoOnly: extra.cairoOnly === true,
    isNew: !!row.is_new,
    createdAt: new Date(row.created_at).getTime(),
    trackInventory: !!row.track_inventory,
    stockQuantity: row.stock_quantity == null ? 0 : Number(row.stock_quantity),
    lowStockThreshold: row.low_stock_threshold == null ? 5 : Number(row.low_stock_threshold)
  };
}

/* Validates + normalizes an incoming product payload from the dashboard
   before it's written to the DB. Returns { error } or { values } where
   values is ready to spread into an INSERT/UPDATE param list. */
function validateProduct(p){
  if (!p || typeof p !== 'object') return { error: 'Missing product payload.' };
  if (!p.name || !String(p.name).trim()) return { error: 'Name is required.' };
  if (!p.category || !String(p.category).trim()) return { error: 'Category is required.' };
  if (!Array.isArray(p.images)) return { error: 'Images must be a list.' };
  if (p.price != null && (isNaN(Number(p.price)) || Number(p.price) < 0)) return { error: 'Price must be a positive number.' };
  if (p.salePrice != null && (isNaN(Number(p.salePrice)) || Number(p.salePrice) < 0)) return { error: 'Sale price must be a positive number.' };
  if (p.stockQuantity != null && (isNaN(Number(p.stockQuantity)) || Number(p.stockQuantity) < 0)) return { error: 'Stock quantity must be a positive number.' };
  if (p.lowStockThreshold != null && (isNaN(Number(p.lowStockThreshold)) || Number(p.lowStockThreshold) < 0)) return { error: 'Low stock threshold must be a positive number.' };
  if (p.weight != null && p.weight !== '' && (isNaN(Number(p.weight)) || Number(p.weight) < 0)) return { error: 'Weight must be a positive number.' };

  const slugify = (s) => String(s).toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  let slug = p.slug ? slugify(p.slug) : slugify(p.name);
  // An Arabic (or numbers-only) name leaves nothing to build a URL from: add a
  // short code derived from the name, so it stays the same on every later edit.
  if (!/[a-z]/.test(slug)){
    const code = require('crypto').createHash('sha1').update(String(p.name).trim()).digest('hex').slice(0, 8);
    slug = ['item', slug, code].filter(Boolean).join('-');
  }
  if (!slug) return { error: 'Could not derive a URL slug from the name.' };

  const category = String(p.category).trim();

  /* Extra categories the product is ALSO listed under (dashboard's
     "Also show in" checkboxes). Same shape as the primary placement so
     the front end can treat them identically. The primary category and
     any duplicates are dropped so a product can never be listed twice
     in the same place. */
  const seenCats = new Set([category]);
  const extraCategories = (Array.isArray(p.extraCategories) ? p.extraCategories : [])
    .map(e => {
      if (!e) return null;
      const cat = String(e.category || '').trim();
      if (!cat || seenCats.has(cat)) return null;
      seenCats.add(cat);
      return {
        category: cat,
        categoryName: e.categoryName ? String(e.categoryName).trim() : cat,
        subcategory: e.subcategory || null,
        subcategoryName: e.subcategoryName || null
      };
    })
    .filter(Boolean);

  /* Color options — each { name, hex, images: [urls from p.images], stockQuantity }.
     Images are matched by URL rather than index so reordering/removing a
     photo in the dashboard (which shifts indices) never silently points a
     color at the wrong picture. Names are deduped (case-insensitive). A
     product with colors is inventory-tracked by definition — its
     top-level stockQuantity becomes the sum of every color's, kept here
     so the rest of the dashboard/site (low-stock badges, the inventory
     page) that only look at the one number keep working without knowing
     colors exist.
     hex is the actual swatch color picked in the dashboard (e.g.
     "#c9a97c") so the product page can show a real color circle instead
     of the name as text — optional, null when not set (older products,
     or a name that isn't really a single color), in which case the
     product page falls back to guessing from the name. */
  const validImages = new Set(p.images.filter(Boolean));
  const hexPattern = /^#[0-9a-f]{6}$/i;
  const seenColorNames = new Set();
  const colors = (Array.isArray(p.colors) ? p.colors : [])
    .map(c => {
      if (!c) return null;
      const name = String(c.name || '').trim();
      if (!name) return null;
      const key = name.toLowerCase();
      if (seenColorNames.has(key)) return null;
      seenColorNames.add(key);
      const images = (Array.isArray(c.images) ? c.images : [])
        .filter(u => typeof u === 'string' && validImages.has(u));
      const stockQuantity = Math.max(0, Math.round(Number(c.stockQuantity) || 0));
      const hex = typeof c.hex === 'string' && hexPattern.test(c.hex.trim()) ? c.hex.trim().toLowerCase() : null;
      return { name, hex, images, stockQuantity };
    })
    .filter(Boolean);

  const colorStockTotal = colors.reduce((sum, c) => sum + c.stockQuantity, 0);

  /* Size options a customer picks between — free-text labels set per
     product in the dashboard, so they can be words ("Small", "Large") or
     plain measurements ("120 × 80 cm", "40"). Each can also point at its
     own subset of the product's photos (matched by URL, exactly like
     colors above) so the gallery swaps when a size is picked; an empty
     images list just means that size shows all of them. Deduped
     case-insensitively and capped so a bad payload can't bloat the row.
     Empty = no size choice, and `sizeLabel` renders as it always has.
     `price` optionally overrides the product's base price/salePrice for
     that one size (e.g. "Large" costs more than "Small") — null means
     that size just uses the product's normal price, same as before this
     field existed. Server-side order pricing (recomputePricing() in
     api/orders.js) is the actual source of truth for what a customer is
     charged, so this value is re-read from here rather than trusted from
     the browser. */
  const seenSizeNames = new Set();
  const sizeOptions = (Array.isArray(p.sizeOptions) ? p.sizeOptions : [])
    .map(s => {
      const name = String((s && s.name != null ? s.name : s) || '').trim();
      if (!name || name.length > 60) return null;
      const key = name.toLowerCase();
      if (seenSizeNames.has(key)) return null;
      seenSizeNames.add(key);
      const images = (s && Array.isArray(s.images) ? s.images : [])
        .filter(u => typeof u === 'string' && validImages.has(u));
      const price = (s && s.price != null && s.price !== '') ? Math.max(0, Number(s.price)) : null;
      return { name, images, price: Number.isFinite(price) ? price : null };
    })
    .filter(Boolean)
    .slice(0, 30);

  /* Per-image crop focus point, e.g. { "https://…/a.jpg": "50% 20%" } —
     dropped for any url no longer among this product's images, and any
     value that isn't a plain "X% Y%" string (guards against junk being
     posted to the API directly). */
  const focusPattern = /^\d{1,3}%\s+\d{1,3}%$/;
  const imageFocus = {};
  if (p.imageFocus && typeof p.imageFocus === 'object') {
    for (const [url, pos] of Object.entries(p.imageFocus)) {
      if (validImages.has(url) && typeof pos === 'string' && focusPattern.test(pos.trim())) {
        imageFocus[url] = pos.trim();
      }
    }
  }

  return {
    values: {
      name: String(p.name).trim(),
      slug,
      category,
      categoryName: p.categoryName ? String(p.categoryName).trim() : String(p.category).trim(),
      subcategory: p.subcategory || null,
      subcategoryName: p.subcategoryName || null,
      size: p.size || null,
      price: p.price == null || p.price === '' ? null : Number(p.price),
      salePrice: p.salePrice == null || p.salePrice === '' ? null : Number(p.salePrice),
      images: p.images.filter(Boolean),
      sizeLabel: p.sizeLabel || null,
      shortDescription: p.shortDescription || null,
      material: p.material || null,
      color: p.color || null,
      availability: p.availability || 'In Stock',
      sku: p.sku || null,
      isNew: !!p.isNew,
      trackInventory: colors.length ? true : !!p.trackInventory,
      stockQuantity: colors.length
        ? colorStockTotal
        : (p.stockQuantity == null || p.stockQuantity === '' ? 0 : Math.max(0, Math.round(Number(p.stockQuantity)))),
      lowStockThreshold: p.lowStockThreshold == null || p.lowStockThreshold === '' ? 5 : Math.max(0, Math.round(Number(p.lowStockThreshold))),
      extra: {
        dimensions: p.dimensions || null,
        weight: p.weight == null || p.weight === '' ? null : Math.max(0, Number(p.weight)),
        finish: p.finish || null,
        finishes: p.finishes || null,
        collection: Array.isArray(p.collection) ? p.collection : [],
        rooms: Array.isArray(p.rooms) ? p.rooms : [],
        extraCategories,
        colors,
        sizeOptions,
        imageFocus,
        cairoOnly: p.cairoOnly === true,
        _provisional: Array.isArray(p._provisional) ? p._provisional : []
      }
    }
  };
}

module.exports = { rowToProduct, validateProduct };
