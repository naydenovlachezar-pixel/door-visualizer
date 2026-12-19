// The page, in two modes:
//  edit – the customer drags the four corners; the exact door is composed live (compose.js, free, in the browser);
//  view – the result without markers, a before/after slider, the optional AI finishing pass (/api/render, paid),
//         download and a link to the product.
// After the AI pass only the band around the door is taken from the AI picture: the room comes from the original
// photo and the door from the composed one, so neither can change.
(() => {
  const $ = (id) => document.getElementById(id);
  const MAX_SIDE = 1600; // working size of the photo
  const AI_SIDE = 1536;  // what goes to the AI pass

  const st = {
    catalog: null, doorId: null, doorImg: {}, flip: false, photo: null, original: null,
    quad: null, composed: null, mode: 'edit', ai: false, busy: false, split: 50
  };
  const view = $('view'), ctx = view.getContext('2d', { willReadFrequently: true });
  const before = $('before'), bctx = before.getContext('2d');
  const overlay = $('overlay');

  // ---------- stats (no photos, no personal data) ----------
  const urlRef = new URLSearchParams(location.search).get('ref');
  if (urlRef) localStorage.setItem('dv-ref', urlRef.slice(0, 40));
  const REF = localStorage.getItem('dv-ref') || null;
  let VISITOR = localStorage.getItem('dv-visitor');
  if (!VISITOR) { VISITOR = Math.random().toString(36).slice(2, 12); localStorage.setItem('dv-visitor', VISITOR); }
  function track(kind, extra = {}) {
    try {
      const body = JSON.stringify({ kind, ref: REF, visitor: VISITOR, door: st.doorId, room: st.room, ...extra });
      if (!navigator.sendBeacon || !navigator.sendBeacon('/api/event', new Blob([body], { type: 'application/json' }))) {
        fetch('/api/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
      }
    } catch { /* stats never break the page */ }
  }
  track('open');

  // ---------- catalog ----------
  // catalog.json: the sample rooms; doors.json: every interior door of the store with each colour
  // (scripts/import_floordecor.py), the photo cut out by the store's own CDN.
  const SIZES = [60, 70, 80, 90];          // leaf width, cm
  const FRAME_EXTRA = 46;                  // outer frame width = leaf + 46 mm (ERKADO)
  const PAGE = 24;
  st.size = 80; st.sizeAuto = true; st.shown = PAGE;
  const params = new URLSearchParams(location.search);
  // ?embed=1: inside the store's own page (widget.js), no header, a close button for the window
  const EMBED = params.get('embed') === '1';
  document.body.classList.toggle('embed', EMBED);
  // ?demo=1: the demo for invited stores (/vrati): no Floor Decor logo, prices or link to their shop
  const DEMO = params.get('demo') === '1';
  document.body.classList.toggle('demo', DEMO);
  const eur = (x, d = 2) => (DEMO ? '' : `€${x.toFixed(d)}`);
  if (EMBED) { $('close').hidden = false; $('close').onclick = () => parent.postMessage({ type: 'tiletry-doors-close' }, '*'); }
  // the AI finishing pass is ours only: ?ai=1 turns it on in this browser, ?ai=0 off
  if (params.has('ai')) localStorage.setItem('dv-ai', params.get('ai') === '1' ? '1' : '0');
  const AI_ON = localStorage.getItem('dv-ai') === '1';
  document.body.classList.toggle('no-ai', !AI_ON);

  Promise.all([fetch('/catalog.json').then((r) => r.json()), fetch('/doors.json').then((r) => r.json())]).then(([cat, inv]) => {
    st.catalog = cat; st.shop = inv.shop;
    if (cat.brand && !DEMO) {
      document.documentElement.style.setProperty('--accent', cat.brand.accent);
      $('brand-logo').src = '/' + cat.brand.logo; $('brand-logo').alt = cat.brand.name;
      $('brand').href = cat.brand.site; $('brand').hidden = false;
    }
    st.models = inv.models;
    st.byId = new Map();
    inv.models.forEach((m) => m.v.forEach((v) => st.byId.set('fd-' + v.id, { m, v })));
    (cat.rooms || []).forEach((r) => ['rooms', 'rooms2'].forEach((box) => {
      const b = document.createElement('button');
      b.className = 'room'; b.type = 'button'; b.dataset.id = r.id;
      b.innerHTML = `<img alt="" loading="lazy" src="/${r.thumb}"><span></span>`;
      b.querySelector('span').textContent = r.name;
      b.onclick = () => { markRoom(r.id); st.room = r.id; track('sample'); loadPhoto('/' + r.image, r.quad); };
      $(box).appendChild(b);
    }));
    // ?door=<variant id> or ?door=<product handle> (links from the store's product pages)
    const want = params.get('door');
    let first = want && (st.byId.get('fd-' + want) || (() => { const m = inv.models.find((x) => x.h === want); return m && { m, v: m.v[0] }; })());
    if (!first) first = { m: inv.models.find((x) => /baldur 6/i.test(x.name)) || inv.models[0] };
    if (!first.v) first.v = first.m.v[0];
    renderModels();
    pickDoor('fd-' + first.v.id);
  });

  // the door's photo with DOOR_MARGIN px (of the 1200 px original) of wall and floor around it, for trimDoor
  const DOOR_MARGIN = 20;
  function doorSrc(v, width) {
    const [cx, cy, cw, ch] = v.crop;
    const x0 = Math.max(0, cx - DOOR_MARGIN), y0 = Math.max(0, cy - DOOR_MARGIN);
    const w = Math.min(1200, cx + cw + DOOR_MARGIN) - x0, h = Math.min(1200, cy + ch + DOOR_MARGIN) - y0;
    return { w, url: `${st.shop}/cdn/shop/files/${encodeURIComponent(v.img)}?crop=region&crop_left=${x0}&crop_top=${y0}&crop_width=${w}&crop_height=${h}&width=${width}` };
  }
  const imgUrl = (v, width) => `${st.shop}/cdn/shop/files/${encodeURIComponent(v.img)}?crop=region&crop_left=${v.crop[0]}&crop_top=${v.crop[1]}&crop_width=${v.crop[2]}&crop_height=${v.crop[3] - 3}&width=${width}`;
  const norm = (t) => t.toLowerCase().replace(/ерkado|erkado|врата|интериорн\S*|фурнирован\S*|лакирана|[-–]/g, ' ').replace(/\s+/g, ' ').trim();
  const shortName = (m) => m.name.replace(/^(Фурнирован\S* интериорн\S* врат\S*|Лакирана врата ERKADO|Врата ERKADO|Лакирана врата)\s*[-–]?\s*/i, '');
  const priceFrom = (m) => Math.min(...m.v.map((v) => v.price));

  function filtered() {
    const q = norm($('q').value || '');
    if (!q) return st.models;
    return st.models.filter((m) => norm(m.name + ' ' + m.v.map((v) => v.finish).join(' ')).includes(q));
  }
  function renderModels() {
    const list = filtered(), box = $('doors');
    box.innerHTML = '';
    list.slice(0, st.shown).forEach((m) => {
      const b = document.createElement('button');
      b.className = 'door'; b.type = 'button'; b.dataset.h = m.h;
      b.innerHTML = `<img alt="" loading="lazy" src="${imgUrl(m.v[0], 160)}"><b></b><span></span>`;
      b.querySelector('b').textContent = shortName(m);
      b.querySelector('span').textContent = `${m.v.length} цвята` + (DEMO ? '' : ` · от €${priceFrom(m).toFixed(0)}`);
      b.onclick = () => { pickDoor('fd-' + m.v[0].id); track('model'); };
      box.appendChild(b);
    });
    $('more').hidden = list.length <= st.shown;
    $('count').textContent = list.length ? `${list.length} модела` : 'Няма такава врата.';
    markDoor();
  }
  $('q').addEventListener('input', () => { st.shown = PAGE; renderModels(); });
  $('more').onclick = () => { st.shown += PAGE; renderModels(); };

  function markDoor() {
    const cur = st.byId && st.byId.get(st.doorId);
    document.querySelectorAll('.door').forEach((b) => b.classList.toggle('on', !!cur && b.dataset.h === cur.m.h));
  }

  const door = () => st.byId.get(st.doorId);
  const markRoom = (id) => document.querySelectorAll('.room').forEach((b) => b.classList.toggle('on', b.dataset.id === id));

  // the photo is of the 80 cm door; other widths keep the frame and stretch only the leaf between them
  function resized(im, sizeCm) {
    const W0 = im.naturalWidth, H0 = im.naturalHeight;
    const mm80 = 800 + FRAME_EXTRA, mmS = sizeCm * 10 + FRAME_EXTRA;
    const W = Math.round(W0 * mmS / mm80);
    const c = document.createElement('canvas'); c.width = W; c.height = H0;
    const x = c.getContext('2d');
    const f = Math.round(W0 * 0.075); // frame band (left and right)
    if (sizeCm === 80) x.drawImage(im, 0, 0);
    else {
      x.drawImage(im, 0, 0, f, H0, 0, 0, f, H0);
      x.drawImage(im, f, 0, W0 - 2 * f, H0, f, 0, W - 2 * f, H0);
      x.drawImage(im, W0 - f, 0, f, H0, W - f, 0, f, H0);
    }
    return c;
  }

  function loadDoor(id) {
    const key = id + '@' + st.size;
    if (st.doorImg[key]) return Promise.resolve(st.doorImg[key]);
    const d = st.byId.get(id);
    return new Promise((ok, fail) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => {
        // cut the door out of the photo with its margin (see doorSrc), then size it
        const t = document.createElement('canvas'); t.width = im.naturalWidth; t.height = im.naturalHeight;
        const tx = t.getContext('2d', { willReadFrequently: true }); tx.drawImage(im, 0, 0);
        const mpx = Math.round(DOOR_MARGIN * im.naturalWidth / (src.w || im.naturalWidth));
        const [l, tp, r, b] = DoorCompose.trimDoor(tx.getImageData(0, 0, t.width, t.height), mpx);
        const cut = document.createElement('canvas'); cut.width = r - l; cut.height = b - tp;
        cut.getContext('2d').drawImage(t, l, tp, r - l, b - tp, 0, 0, r - l, b - tp);
        cut.naturalWidth = cut.width; cut.naturalHeight = cut.height;
        const c = resized(cut, st.size);
        const x = c.getContext('2d', { willReadFrequently: true });
        const plain = x.getImageData(0, 0, c.width, c.height);
        const m = document.createElement('canvas'); m.width = c.width; m.height = c.height;
        const mx = m.getContext('2d', { willReadFrequently: true });
        mx.setTransform(-1, 0, 0, 1, c.width, 0); mx.drawImage(c, 0, 0);
        const mirrored = mx.getImageData(0, 0, c.width, c.height);
        st.doorImg[key] = { plain, mirrored, mm: [st.size * 10 + FRAME_EXTRA, d.v.mm[1]] };
        ok(st.doorImg[key]);
      };
      const src = doorSrc(d.v, 640);
      im.onerror = fail; im.src = src.url;
    });
  }
  const curImg = () => st.doorImg[st.doorId + '@' + st.size];

  async function pickDoor(id) {
    st.doorId = id;
    const d = door();
    markDoor();
    // colours of this model
    renderFinishes(d);
    livePrices(d.m);
    $('picked').textContent = shortName(d.m);
    $('p-finish').textContent = d.v.finish;
    $('p-price').textContent = eur(d.v.price);
    $('p-img').src = imgUrl(d.v, 120);
    $('shop').href = `${st.shop}/products/${d.m.h}?variant=${d.v.id}`;
    status('Зареждам вратата…');
    try { await loadDoor(id); } catch { status('Снимката на вратата не се зареди.', true); return; }
    if (st.doorId !== id) return;
    status('');
    recompose();
    if (st.mode === 'view') status(hintView());
  }
  // prices straight from the store when a model is picked (doors.json may be days old)
  const priced = new Set();
  function livePrices(m) {
    if (DEMO || priced.has(m.h)) return;
    priced.add(m.h);
    fetch(`${st.shop}/products/${encodeURIComponent(m.h)}.js`).then((r) => (r.ok ? r.json() : null)).then((p) => {
      if (!p || !p.variants) return;
      const by = new Map(p.variants.map((v) => [v.id, v.price / 100]));
      m.v.forEach((v) => { if (by.has(v.id)) v.price = by.get(v.id); });
      const cur = door();
      if (cur && cur.m === m) { $('p-price').textContent = eur(cur.v.price); renderFinishes(cur); }
    }).catch(() => priced.delete(m.h));
  }

  // colour picker: a list with a small picture of each colour, grouped by surface (GREKO, PREMIUM, CPL…)
  function renderFinishes(d) {
    $('fb-img').src = imgUrl(d.v, 80);
    $('fb-name').textContent = d.v.finish;
    $('fb-price').textContent = (DEMO ? '' : `${eur(d.v.price)} · `) + `${d.m.v.length} цвята`;
    const list = $('finish-list');
    list.innerHTML = '';
    const groups = new Map();
    d.m.v.forEach((v) => {
      const m = /^(.*?)(?:\s*-\s*|\s+)(\S.*)$/.exec(v.finish);
      const g = d.m.v.length > 8 && m && /^[A-ZА-Я0-9 .\/]+$/.test(m[1]) ? m[1] : '';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(v);
    });
    groups.forEach((vs, g) => {
      if (g) { const h = document.createElement('div'); h.className = 'picker-group'; h.textContent = g; list.appendChild(h); }
      vs.forEach((v) => {
        const b = document.createElement('button');
        b.type = 'button'; b.role = 'option'; b.className = 'picker-opt' + (v.id === d.v.id ? ' on' : '');
        b.innerHTML = `<img alt="" loading="lazy" src="${imgUrl(v, 80)}"><span></span><em></em>`;
        b.querySelector('span').textContent = g ? v.finish.slice(g.length).replace(/^\s*-?\s*/, '') : v.finish;
        b.querySelector('em').textContent = eur(v.price, 0);
        b.onclick = () => { openPicker(false); pickDoor('fd-' + v.id); track('finish'); };
        list.appendChild(b);
      });
    });
  }
  function openPicker(on) {
    $('finish-list').hidden = !on;
    $('finish-btn').setAttribute('aria-expanded', on ? 'true' : 'false');
    $('picker').classList.toggle('open', on);
    if (on) { const cur = $('finish-list').querySelector('.on'); if (cur) cur.scrollIntoView({ block: 'nearest' }); }
  }
  $('finish-btn').onclick = () => openPicker($('finish-list').hidden);
  document.addEventListener('click', (e) => { if (!e.target.closest('#picker')) openPicker(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openPicker(false); });

  // ---------- size ----------
  SIZES.forEach((cm) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'size'; b.dataset.cm = cm; b.textContent = cm;
    b.onclick = () => { st.sizeAuto = false; fitQuadTo(cm); setSize(cm); track('size', { cm }); };
    $('sizes').appendChild(b);
  });
  async function setSize(cm) {
    st.size = cm;
    document.querySelectorAll('.size').forEach((b) => b.classList.toggle('on', +b.dataset.cm === cm));
    if (!st.doorId) return;
    await loadDoor(st.doorId);
    recompose();
  }
  // the size that fits the marked opening best (its width over its height, the frame being 2089 mm tall)
  function fitSize() {
    if (!st.quad) return null;
    const q = st.quad, d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const ratio = (d(q[0], q[1]) + d(q[3], q[2])) / (d(q[0], q[3]) + d(q[1], q[2]));
    const mm = ratio * 2089 - FRAME_EXTRA;
    return SIZES.reduce((a, b) => (Math.abs(b * 10 - mm) < Math.abs(a * 10 - mm) ? b : a));
  }
  // a chosen size other than the opening's: the door gets that width, standing in the middle of the opening
  function fitQuadTo(cm) {
    if (!st.quad) return;
    const ratio = (cm * 10 + FRAME_EXTRA) / 2089;
    const q = st.quad, d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const hgt = (d(q[0], q[3]) + d(q[1], q[2])) / 2, wid = (d(q[0], q[1]) + d(q[3], q[2])) / 2;
    const k = (ratio * hgt) / wid;
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const scale = (p, m) => [m[0] + (p[0] - m[0]) * k, m[1] + (p[1] - m[1]) * k];
    const mt = mid(q[0], q[1]), mb = mid(q[3], q[2]);
    st.quad = [scale(q[0], mt), scale(q[1], mt), scale(q[2], mb), scale(q[3], mb)];
    if (st.mode === 'edit') drawOverlay();
    $('size-hint').textContent = `Вратата е ${cm} см, в средата на отвора. Преместете точките, ако трябва.`;
  }
  function autoSize() {
    const s = fitSize();
    $('size-hint').textContent = s ? `Отворът изглежда за врата ${s} см.` : '';
    if (s && st.sizeAuto && s !== st.size) setSize(s);
  }
  setSize(80);

  document.querySelectorAll('#hinges button').forEach((b) => b.onclick = () => {
    st.flip = b.dataset.flip === '1';
    document.querySelectorAll('#hinges button').forEach((x) => x.classList.toggle('on', x === b));
    track('flip'); recompose();
  });

  // ---------- photo ----------
  [$('file'), $('file2')].forEach((inp) => inp.addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) { markRoom(null); st.room = 'own'; track('photo'); loadPhoto(f); }
    e.target.value = '';
  }));

  // src: a File (the customer's photo) or a URL (a sample room); quad: optional corners as fractions of the photo
  function loadPhoto(src, quad) {
    const url = typeof src === 'string' ? src : URL.createObjectURL(src);
    const im = new Image();
    im.onload = () => {
      if (typeof src !== 'string') URL.revokeObjectURL(url);
      const s = Math.min(1, MAX_SIDE / Math.max(im.naturalWidth, im.naturalHeight));
      const w = Math.round(im.naturalWidth * s), h = Math.round(im.naturalHeight * s);
      view.width = before.width = w; view.height = before.height = h;
      bctx.drawImage(im, 0, 0, w, h);
      st.original = bctx.getImageData(0, 0, w, h);
      st.photo = { data: st.original.data, width: w, height: h };
      let found = null;
      if (!quad) { try { found = DoorDetect.detect(st.original); } catch { found = null; } }
      const q = quad || found;
      st.quad = q ? q.map(([x, y]) => [x * w, y * h]) : defaultQuad(w, h);
      $('empty').hidden = true; $('wrap').hidden = false; $('toolbar').hidden = false;
      setMode('edit');
      if (q) { st.sizeAuto = true; autoSize(); }
      recompose();
      if (!quad) status(found ? 'Намерих отвора. Проверете точките и ги поправете, ако трябва.' : 'Не открих отвора сам. Плъзнете четирите точки до ъглите му.');
    };
    im.onerror = () => status('Снимката не може да се отвори.', true);
    im.src = url;
  }

  // a door-shaped quad in the middle, standing on the lower part of the photo
  function defaultQuad(w, h) {
    const mm = (curImg() && curImg().mm) || [846, 2089];
    const dh = h * 0.55, dw = dh * mm[0] / mm[1];
    const x0 = (w - dw) / 2, y1 = h * 0.86, y0 = y1 - dh;
    return [[x0, y0], [x0 + dw, y0], [x0 + dw, y1], [x0, y1]];
  }

  // ---------- compose (free, in the browser) ----------
  function recompose() {
    if (!st.photo || !curImg()) return;
    st.ai = false;
    const di = curImg()[st.flip ? 'mirrored' : 'plain'];
    try {
      const r = DoorCompose.compose(st.photo, { data: di.data, width: di.width, height: di.height }, st.quad);
      st.composed = new ImageData(r.image.data, r.image.width, r.image.height);
      ctx.putImageData(st.composed, 0, 0);
      if (st.mode === 'edit' && $('status').classList.contains('err')) status('');
    } catch (e) {
      st.composed = null;
      ctx.putImageData(st.original, 0, 0);
      status('Ъглите се пресичат – подредете ги като правоъгълник.', true);
    }
  }

  // ---------- modes ----------
  function setMode(m) {
    st.mode = m;
    document.body.dataset.mode = m;
    overlay.classList.toggle('hide', m !== 'edit');
    $('compare-ui').hidden = m !== 'view';
    if (m === 'edit') { drawOverlay(); status(''); }
    if (m === 'view') { setSplit(50); status(hintView()); }
  }
  const hintView = () => (st.ai
    ? 'Довършено с AI. Плъзнете чертата за „преди / след“.'
    : AI_ON ? 'Плъзнете чертата за „преди / след“. „Довърши с AI“ добавя сенките и дълбочината на отвора.' : 'Плъзнете чертата за „преди / след“.');
  $('done').onclick = () => { if (st.composed) { setMode('view'); track('view'); } };
  $('shop').addEventListener('click', () => track('shop'));
  $('edit').onclick = () => { if (st.ai) recompose(); setMode('edit'); };

  // ---------- handles (edit mode) ----------
  // Sizes are in screen pixels, so the points stay big enough for a finger on any photo.
  // A touch anywhere near a corner grabs it (nearest within 48 px), the corner keeps its offset from the
  // finger (it does not jump under it), and a magnifier above the finger shows exactly where it is.
  const pxScale = () => { const r = view.getBoundingClientRect(); return view.width / (r.width || 1); };
  function drawOverlay() {
    const { width: w, height: h } = view;
    overlay.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const k = pxScale(), r = 11 * k, hit = 26 * k;
    overlay.innerHTML = `<polygon points="${st.quad.map((p) => p.join(',')).join(' ')}"></polygon>` +
      st.quad.map((p, i) => `<g data-i="${i}" class="h${drag === i ? ' on' : ''}"><circle class="hit" cx="${p[0]}" cy="${p[1]}" r="${hit}"></circle>` +
        `<circle class="dot" cx="${p[0]}" cy="${p[1]}" r="${r}"></circle></g>`).join('');
  }
  window.addEventListener('resize', () => { if (st.mode === 'edit' && st.quad) drawOverlay(); });
  let drag = null, grabOff = [0, 0];
  const toImg = (e) => { const rect = view.getBoundingClientRect(); return [(e.clientX - rect.left) * view.width / rect.width, (e.clientY - rect.top) * view.height / rect.height]; };
  overlay.addEventListener('pointerdown', (e) => {
    if (st.mode !== 'edit' || !st.quad) return;
    const [x, y] = toImg(e), k = pxScale();
    let best = -1, bd = 48 * k;
    st.quad.forEach(([qx, qy], i) => { const d = Math.hypot(qx - x, qy - y); if (d < bd) { bd = d; best = i; } });
    if (best < 0) return;
    drag = best; grabOff = [st.quad[best][0] - x, st.quad[best][1] - y];
    overlay.setPointerCapture(e.pointerId); e.preventDefault();
    drawOverlay(); loupe(e);
  });
  overlay.addEventListener('pointermove', (e) => {
    if (drag == null) return;
    const [x, y] = toImg(e);
    st.quad[drag] = [Math.max(0, Math.min(view.width, x + grabOff[0])), Math.max(0, Math.min(view.height, y + grabOff[1]))];
    drawOverlay(); loupe(e);
  });
  const end = () => { if (drag == null) return; drag = null; $('loupe').hidden = true; drawOverlay(); autoSize(); recompose(); };
  overlay.addEventListener('pointerup', end); overlay.addEventListener('pointercancel', end);

  // magnifier: the original photo around the corner being moved, 3x. Fixed to the window (never cut by the
  // picture's box): above the finger on a phone, beside the cursor with a mouse, always inside the screen.
  function loupe(e) {
    const L = $('loupe'), size = e.pointerType === 'mouse' ? 150 : 120, zoom = 3;
    const k = pxScale();
    const [qx, qy] = st.quad[drag];
    L.hidden = false;
    L.style.width = L.style.height = size + 'px';
    // anchored to the corner being moved, diagonally outwards (away from the door), so it never covers the
    // door, the finger or the cursor: top-left corner → up and left of it, bottom-right → down and right…
    const r = view.getBoundingClientRect();
    const cx = r.left + qx / k, cy = r.top + qy / k;
    const sx = drag === 0 || drag === 3 ? -1 : 1;
    const sy = e.pointerType === 'mouse' && drag >= 2 ? 1 : -1; // a finger comes from below: always above it
    const gap = 28;
    let left = sx < 0 ? cx - gap - size : cx + gap;
    let top = sy < 0 ? cy - gap - size : cy + gap;
    // no room on that side of the screen: the other side
    if (left < 8 || left + size > innerWidth - 8) left = sx < 0 ? cx + gap : cx - gap - size;
    if (top < 8 || top + size > innerHeight - 8) top = sy < 0 ? cy + gap : cy - gap - size;
    L.style.left = Math.max(8, Math.min(innerWidth - size - 8, left)) + 'px';
    L.style.top = Math.max(8, Math.min(innerHeight - size - 8, top)) + 'px';
    const c = L.getContext('2d'), dpr = window.devicePixelRatio || 1;
    if (L.width !== size * dpr) { L.width = L.height = size * dpr; }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#fff'; c.fillRect(0, 0, size, size);
    const src = size / zoom * k; // source square in photo px
    c.drawImage(before, qx - src / 2, qy - src / 2, src, src, 0, 0, size, size);
    // the two edges from this corner, then the crosshair
    c.strokeStyle = '#ffcc33'; c.lineWidth = 2; c.setLineDash([6, 4]);
    const pt = (p) => [size / 2 + (p[0] - qx) / k * zoom, size / 2 + (p[1] - qy) / k * zoom];
    [st.quad[(drag + 1) % 4], st.quad[(drag + 3) % 4]].forEach((p) => { const [x, y] = pt(p); c.beginPath(); c.moveTo(size / 2, size / 2); c.lineTo(x, y); c.stroke(); });
    c.setLineDash([]); c.strokeStyle = '#1f1d1a'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(size / 2 - 12, size / 2); c.lineTo(size / 2 + 12, size / 2); c.moveTo(size / 2, size / 2 - 12); c.lineTo(size / 2, size / 2 + 12); c.stroke();
  }

  // ---------- before / after slider (view mode) ----------
  function setSplit(p) {
    st.split = Math.max(0, Math.min(100, p));
    before.style.clipPath = `inset(0 ${100 - st.split}% 0 0)`;
    $('split').style.left = st.split + '%';
  }
  const ui = $('compare-ui');
  let sliding = false;
  const slideTo = (e) => { const r = view.getBoundingClientRect(); setSplit((e.clientX - r.left) / r.width * 100); };
  ui.addEventListener('pointerdown', (e) => { sliding = true; ui.setPointerCapture(e.pointerId); slideTo(e); });
  ui.addEventListener('pointermove', (e) => { if (sliding) slideTo(e); });
  ['pointerup', 'pointercancel'].forEach((k) => ui.addEventListener(k, () => { sliding = false; }));

  $('download').onclick = () => {
    const a = document.createElement('a');
    a.download = 'vrata-v-stayata.jpg'; a.href = view.toDataURL('image/jpeg', 0.92); a.click();
    track('download');
  };

  // ---------- AI finishing pass (the only paid step) ----------
  $('ai').onclick = async () => {
    if (st.busy || !st.composed) return;
    let code = localStorage.getItem('dv-code');
    if (!code) { code = prompt('Код за достъп до демото:'); if (!code) return; code = code.trim(); localStorage.setItem('dv-code', code); }
    st.busy = true; $('ai').disabled = true; $('edit').disabled = true;
    status('Довършвам кадъра… около 20 секунди.');
    try {
      const s = Math.min(1, AI_SIDE / Math.max(view.width, view.height));
      const w = Math.round(view.width * s), h = Math.round(view.height * s);
      const q = st.quad.map(([x, y]) => [x * s, y * s]);
      const src = document.createElement('canvas'); src.width = view.width; src.height = view.height;
      src.getContext('2d').putImageData(st.composed, 0, 0);
      const img = scaled(src, w, h).toDataURL('image/jpeg', 0.92);
      const mask = ringMask(w, h, q).toDataURL('image/png');
      const r = await fetch('/api/render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: img, mask, door: st.doorId, size: st.size, code, ref: REF, visitor: VISITOR, room: st.room }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { localStorage.removeItem('dv-code'); throw new Error('Грешен код.'); }
      if (!r.ok) throw new Error(j.error === 'daily_limit' ? 'Дневният лимит е изчерпан.' : j.error === 'too_many' ? 'Твърде много опити, опитайте след малко.' : 'AI не отговори. Опитайте пак.');
      await blendAi(j.image);
      st.ai = true;
      setMode('view');
    } catch (e) {
      status(e.message || 'Грешка.', true);
    } finally {
      st.busy = false; $('ai').disabled = false; $('edit').disabled = false;
    }
  };

  function scaled(src, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(src, 0, 0, w, h); return c; }

  // Mask for the image model: transparent = may be repainted. A band around the door's outline
  // (frame edges, the reveal, the wall right next to it) and the floor under it. The door itself stays opaque.
  function ringMask(w, h, q) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
    const band = bandOf(q);
    x.globalCompositeOperation = 'destination-out';
    x.lineJoin = 'round'; x.lineWidth = band * 2; poly(x, q); x.stroke();
    const dh = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) * 0.06;
    x.beginPath(); x.moveTo(q[3][0] - band, q[3][1]); x.lineTo(q[2][0] + band, q[2][1]); x.lineTo(q[2][0] + band, q[2][1] + dh); x.lineTo(q[3][0] - band, q[3][1] + dh); x.closePath(); x.fill();
    x.globalCompositeOperation = 'source-over';
    poly(x, shrink(q, band * 0.6)); x.fill();
    return c;
  }
  const bandOf = (q) => Math.max(14, Math.round(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) * 0.08));

  function poly(x, q) { x.beginPath(); q.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); }
  function shrink(q, d) {
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    return q.map(([x, y]) => { const l = Math.hypot(x - cx, y - cy) || 1; return [x + (cx - x) * d / l, y + (cy - y) * d / l]; });
  }

  // Result = the composed picture (original room + exact door), with the AI picture only inside the band
  // the model was allowed to repaint (soft edges), so the rest of the room and the door stay untouched.
  function blendAi(dataUrl) {
    return new Promise((ok, fail) => {
      const im = new Image();
      im.onload = () => {
        const W = view.width, H = view.height;
        const keep = ringMask(W, H, st.quad);           // opaque = keep, transparent = AI band
        const band = document.createElement('canvas'); band.width = W; band.height = H;
        const bx = band.getContext('2d');
        bx.fillStyle = '#000'; bx.fillRect(0, 0, W, H);
        bx.globalCompositeOperation = 'destination-out'; bx.drawImage(keep, 0, 0); // now opaque = AI band
        const soft = document.createElement('canvas'); soft.width = W; soft.height = H;
        const sx = soft.getContext('2d'); sx.filter = `blur(${Math.max(2, bandOf(st.quad) / 6)}px)`; sx.drawImage(band, 0, 0);
        const ai = document.createElement('canvas'); ai.width = W; ai.height = H;
        const ax = ai.getContext('2d'); ax.drawImage(im, 0, 0, W, H);
        ax.globalCompositeOperation = 'destination-in'; ax.drawImage(soft, 0, 0);
        ctx.putImageData(st.composed, 0, 0);
        ctx.drawImage(ai, 0, 0);
        ok();
      };
      im.onerror = fail; im.src = dataUrl;
    });
  }

  function status(t, err) { const s = $('status'); s.textContent = t; s.classList.toggle('err', !!err); }
})();
