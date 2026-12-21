/* REVIEWS WALL — fetches approved "order experience" reviews and builds the
   homepage section. Only real, approved reviews are ever shown. Until the
   first one is approved the section shows an invitation instead of reviews.
   (Design preview for the owner: open the homepage with ?reviewsPreview=1 —
   it shows clearly labelled SAMPLE cards locally in that browser only.) */
(function () {
  'use strict';
  var host = document.getElementById('rvw');
  if (!host) return;
  var doc = document.documentElement;
  var AR = (doc.lang || '').toLowerCase() === 'ar';
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine = window.matchMedia && matchMedia('(hover:hover) and (pointer:fine)').matches;
  var L = AR ? {
    eyebrow: 'آراء عميلاتنا', l1: 'كلام', l2: 'من <em>الغرفة</em>', out: 'من 5', based: 'تقييم', one: 'تقييم',
    drag: 'اسحبي', sample: 'نموذج', emptyP: 'لسه مفيش آراء هنا. كل رأي حقيقي من عميلة اشترت بيظهر في المكان ده. كوني أول واحدة.',
    shop: 'تسوّقي الآن', m: ['كلام حقيقي', 'من عميلات حقيقيات', 'The Pink Room'], prev: 'السابق', next: 'التالي'
  } : {
    eyebrow: 'CLIENT WORDS', l1: 'Words from', l2: 'the <em>room</em>', out: 'out of 5', based: 'REVIEWS', one: 'REVIEW',
    drag: 'DRAG', sample: 'SAMPLE', emptyP: 'No words here yet. Every real review from a customer who ordered lands on this wall. Be the first.',
    shop: 'SHOP THE COLLECTION', m: ['Real words', 'From real customers', 'The Pink Room'], prev: 'Previous', next: 'Next'
  };
  var STAR_D = 'M12 2.4l2.95 6.3 6.9.85-5.05 4.75 1.3 6.85L12 17.8l-6.1 3.35 1.3-6.85L2.15 9.55l6.9-.85z';
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function stars(n, size, s) {
    var h = '<span class="rvw-st" style="display:flex;gap:4px;direction:ltr">';
    for (var i = 0; i < 5; i++) h += '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '"><path class="f' + (i < n ? ' on' : '') + '" style="--i:' + i + ';--s:' + (s || 0) + '" d="' + STAR_D + '"/><path class="o" d="' + STAR_D + '"/></svg>';
    return h + '</span>';
  }
  function roll(t) { return '<span class="rvw-roll"><span>' + t + '</span><span>' + t + '</span></span>'; }
  function fmt(ts) { try { return new Date(ts).toLocaleDateString(AR ? 'ar-EG' : 'en-US', { month: 'short', year: 'numeric' }); } catch (e) { return ''; } }

  function build(data, preview) {
    var n = data.reviews.length, has = n > 0;
    var head = '<div class="rvw-bgword" id="rvwBg" aria-hidden="true">REVIEWS</div>' +
      '<div class="rvw-head"><div>' +
      '<p class="rvw-eyebrow"><i></i>' + L.eyebrow + '</p>' +
      '<h2 class="rvw-title"><span class="ln"><span style="--d:0">' + L.l1 + '</span></span><span class="ln"><span style="--d:140">' + L.l2 + '</span></span></h2></div>' +
      (has ? '<div class="rvw-agg"><div class="rvw-avg"><span id="rvwAvg">0.0</span><small>/ 5</small></div><div class="rvw-aggstars">' + stars(Math.round(data.average), 18, 500) + '</div><p class="rvw-count">' + data.count + ' ' + (data.count === 1 ? L.one : L.based) + '</p></div>' : '') +
      '</div>';
    var body;
    if (has) {
      var cards = data.reviews.map(function (r, k) {
        return '<article class="rvw-card" style="--k:' + k + ';--rdir:' + (/[\u0600-\u06FF]/.test(r.comment || r.name) ? 'rtl' : 'ltr') + '">' +
          (preview ? '<span class="rvw-badge">' + L.sample + '</span>' : '') +
          '<div><div class="rvw-q" aria-hidden="true">&ldquo;</div>' + stars(r.rating, 16, k * 110 + 500) +
          '<p class="rvw-text' + (r.comment ? '' : ' plain') + '">' + (r.comment ? esc(r.comment) : '&nbsp;') + '</p></div>' +
          '<div class="rvw-foot"><span class="rvw-name">' + esc(r.name || '').toUpperCase() + '</span><span class="rvw-date">' + fmt(r.createdAt) + '</span></div></article>';
      }).join('');
      body = '<div class="rvw-rail" id="rvwRail"><div class="rvw-track" id="rvwTrack">' + cards + '</div></div>' +
        '<div class="rvw-ctrl"><div class="rvw-bar"><i id="rvwProg"></i></div><div class="rvw-arrows">' +
        '<button class="rvw-arrow" id="rvwPrev" aria-label="' + L.prev + '"><svg viewBox="0 0 24 24"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg></button>' +
        '<button class="rvw-arrow" id="rvwNext" aria-label="' + L.next + '"><svg viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg></button></div></div>' +
        '<div class="rvw-cur" id="rvwCur">' + L.drag + '</div>';
    } else {
      var m = L.m.map(function (t) { return '<span>' + t + '</span><span><b>&#10070;</b></span>'; }).join('');
      body = '<div class="rvw-empty"><p>' + L.emptyP + '</p><a class="rvw-btn" href="category.html?cat=all">' + roll(L.shop) + '</a></div>' +
        '<div class="rvw-marq" aria-hidden="true"><div>' + m + m + m + m + '</div></div>';
    }
    host.innerHTML = head + body;
    host.hidden = false;
    motion(has, data);
  }

  function motion(has, data) {
    // reveal when ~25% of the section is on screen
    var shown = false;
    function show() {
      if (shown) return; shown = true; host.classList.add('in');
      if (has) {
        var el = document.getElementById('rvwAvg'), end = data.average, t0 = performance.now();
        if (reduce) el.textContent = end.toFixed(1);
        else (function tick(now) { var k = Math.min(1, (now - t0) / 1600); el.textContent = (end * (1 - Math.pow(1 - k, 4))).toFixed(1); if (k < 1) requestAnimationFrame(tick); })(t0);
      }
    }
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es, io) { if (es[0].isIntersecting) { show(); io.disconnect(); } }, { threshold: 0.2 }).observe(host);
    else show();

    // giant outlined word drifts sideways with scroll
    var bg = document.getElementById('rvwBg');
    if (bg && !reduce) {
      var ticking = false;
      addEventListener('scroll', function () {
        if (ticking) return; ticking = true;
        requestAnimationFrame(function () {
          var r = host.getBoundingClientRect(), p = (innerHeight - r.top) / (innerHeight + r.height);
          bg.style.setProperty('--bx', (-p * 38 + 8).toFixed(1) + '%'); ticking = false;
        });
      }, { passive: true });
    }
    if (!has) return;

    var track = document.getElementById('rvwTrack'), rail = document.getElementById('rvwRail'),
        prog = document.getElementById('rvwProg'), prev = document.getElementById('rvwPrev'), next = document.getElementById('rvwNext'),
        cur = document.getElementById('rvwCur');
    function max() { return Math.max(0, track.scrollWidth - track.clientWidth); }
    function upd() {
      var m = max(), p = m ? track.scrollLeft / m : 1;
      prog.style.setProperty('--p', Math.max(.08, Math.min(1, track.clientWidth / track.scrollWidth + p * (1 - track.clientWidth / track.scrollWidth))).toFixed(3));
      prev.disabled = track.scrollLeft <= 2; next.disabled = track.scrollLeft >= m - 2;
    }
    track.addEventListener('scroll', upd, { passive: true }); addEventListener('resize', upd); upd();
    function step(dir) { var c = track.querySelector('.rvw-card'); track.scrollBy({ left: dir * (c.offsetWidth + 20), behavior: 'smooth' }); }
    prev.addEventListener('click', function () { step(-1); }); next.addEventListener('click', function () { step(1); });

    // inertial mouse drag (touch uses native scrolling)
    var down = false, sx = 0, sl = 0, vx = 0, lx = 0, raf = 0, moved = false;
    rail.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse') return;
      down = true; moved = false; sx = lx = e.clientX; sl = track.scrollLeft; vx = 0; cancelAnimationFrame(raf);
      rail.classList.add('drag'); if (cur) cur.classList.add('down');
    });
    addEventListener('pointermove', function (e) {
      if (!down) return;
      var dx = e.clientX - sx; if (Math.abs(dx) > 4) moved = true;
      track.scrollLeft = sl - dx; vx = e.clientX - lx; lx = e.clientX;
    });
    function up() {
      if (!down) return; down = false; rail.classList.remove('drag'); if (cur) cur.classList.remove('down');
      (function glide() { if (Math.abs(vx) < .3) return; track.scrollLeft -= vx; vx *= .94; raf = requestAnimationFrame(glide); })();
    }
    addEventListener('pointerup', up); addEventListener('pointercancel', up);
    rail.addEventListener('click', function (e) { if (moved) e.preventDefault(); }, true);

    // cursor bubble follows with easing, only over the rail on desktop
    if (fine && cur) {
      var tx = 0, ty = 0, x = 0, y = 0, on = false, run = false; // loop runs only while the bubble moves
      rail.addEventListener('mouseenter', function () { on = true; cur.classList.add('show'); if (!run) { run = true; requestAnimationFrame(loop); } });
      rail.addEventListener('mouseleave', function () { on = false; cur.classList.remove('show'); });
      rail.addEventListener('mousemove', function (e) { tx = e.clientX; ty = e.clientY; });
      function loop() { x += (tx - x) * .18; y += (ty - y) * .18; cur.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + (on ? 1 : .3) + ')'; if (on || Math.abs(tx - x) > .5 || Math.abs(ty - y) > .5) requestAnimationFrame(loop); else run = false; }
      [prev, next].forEach(function (b) {
        b.addEventListener('mousemove', function (e) { var r = b.getBoundingClientRect(); b.style.transform = 'translate(' + ((e.clientX - r.left - r.width / 2) * .25) + 'px,' + ((e.clientY - r.top - r.height / 2) * .25) + 'px)'; });
        b.addEventListener('mouseleave', function () { b.style.transform = ''; });
      });
    }
  }

  var SAMPLE_TXT = AR ? [
    ['نموذج أ.', 5, 'نص تجريبي فقط، بيوضح شكل الرأي الحقيقي على الحائط لما عميلة تكتب رأيها.'],
    ['نموذج ب.', 5, 'الكروت دي بتتشال تلقائياً أول ما أول رأي حقيقي يتوافق عليه من الداشبورد.'],
    ['نموذج ج.', 4, 'كارت تجريبي لمعاينة التصميم، وما بيظهرش للزوار أبداً.'],
    ['نموذج د.', 5, 'جرّبي تسحبي الشريط وتقفي على الكروت وتستخدمي الأسهم.']
  ] : [
    ['Sample A.', 5, 'Preview text only — this card shows how a real review will look on the wall.'],
    ['Sample B.', 5, 'Replaced automatically once the first real review is approved in the dashboard.'],
    ['Sample C.', 4, 'Sample card for design preview. Never shown to customers.'],
    ['Sample D.', 5, 'Drag the rail, hover the cards, use the arrows.']
  ];
  var SAMPLE = SAMPLE_TXT.map(function (s, i) { return { name: s[0], rating: s[1], comment: s[2], createdAt: Date.now() - i * 864e5 * 9 }; });

  var preview = /[?&]reviewsPreview=1/.test(location.search);
  fetch('/api/products?action=experience-reviews').then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.ok && d.reviews && d.reviews.length) return build(d, false);
    if (preview) return build({ reviews: SAMPLE, count: SAMPLE.length, average: 4.8 }, true);
    build({ reviews: [], count: 0, average: 0 }, false);
  }).catch(function () {
    if (preview) build({ reviews: SAMPLE, count: SAMPLE.length, average: 4.8 }, true);
    else build({ reviews: [], count: 0, average: 0 }, false);
  });
})();
