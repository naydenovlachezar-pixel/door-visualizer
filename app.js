// The page: upload → four corner handles → the exact door composed into the quad (compose.js) →
// optional AI finishing pass (/api/render), after which the door's own pixels are pasted back.
(() => {
  const $ = (id) => document.getElementById(id);
  const MAX_SIDE = 1600; // working size of the photo
  const AI_SIDE = 1536;  // what goes to the AI pass

  const st = { catalog: null, doorId: null, doorImg: {}, photo: null, quad: null, result: null, original: null, busy: false };
  const view = $('view'), ctx = view.getContext('2d', { willReadFrequently: true });
  const overlay = $('overlay');

  // ---------- catalog ----------
  fetch('/catalog.json').then((r) => r.json()).then((cat) => {
    st.catalog = cat;
    const box = $('doors');
    cat.doors.forEach((d) => {
      const b = document.createElement('button');
      b.className = 'door'; b.type = 'button'; b.dataset.id = d.id;
      b.innerHTML = `<img alt="" src="/${d.image}"><b></b><span></span>`;
      b.querySelector('b').textContent = d.name;
      b.querySelector('span').textContent = `${d.finish} · €${d.price_eur.toFixed(2)}`;
      b.onclick = () => pickDoor(d.id);
      box.appendChild(b);
    });
    (cat.rooms || []).forEach((r) => ['rooms', 'rooms2'].forEach((box) => {
      const b = document.createElement('button');
      b.className = 'room'; b.type = 'button'; b.dataset.id = r.id;
      b.innerHTML = `<img alt="" loading="lazy" src="/${r.thumb}"><span></span>`;
      b.querySelector('span').textContent = r.name;
      b.onclick = () => loadSample(r);
      $(box).appendChild(b);
    }));
    pickDoor(cat.doors[0].id);
  });

  // a sample room with its doorway already marked
  function loadSample(r) {
    document.querySelectorAll('.room').forEach((b) => b.classList.toggle('on', b.dataset.id === r.id));
    loadPhoto('/' + r.image, r.quad);
  }

  function loadDoor(id) {
    if (st.doorImg[id]) return Promise.resolve(st.doorImg[id]);
    const d = st.catalog.doors.find((x) => x.id === id);
    return new Promise((ok, fail) => {
      const im = new Image();
      im.onload = () => {
        const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
        const x = c.getContext('2d'); x.drawImage(im, 0, 0);
        st.doorImg[id] = { data: x.getImageData(0, 0, c.width, c.height).data, width: c.width, height: c.height, mm: d.size_mm };
        ok(st.doorImg[id]);
      };
      im.onerror = fail; im.src = '/' + d.image;
    });
  }

  async function pickDoor(id) {
    st.doorId = id;
    document.querySelectorAll('.door').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    await loadDoor(id);
    render();
  }

  // ---------- photo ----------
  [$('file'), $('file2')].forEach((inp) => inp.addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) { document.querySelectorAll('.room').forEach((b) => b.classList.remove('on')); loadPhoto(f); }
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
      view.width = w; view.height = h;
      ctx.drawImage(im, 0, 0, w, h);
      const id = ctx.getImageData(0, 0, w, h);
      st.photo = { data: id.data, width: w, height: h };
      st.original = id;
      st.quad = quad ? quad.map(([x, y]) => [x * w, y * h]) : defaultQuad(w, h);
      $('empty').hidden = true; $('wrap').hidden = false; $('hint').hidden = false;
      ['compare', 'ai', 'download'].forEach((k) => { $(k).disabled = false; });
      status('');
      drawOverlay(); render();
    };
    im.onerror = () => status('Снимката не може да се отвори.', true);
    im.src = url;
  }

  // a door-shaped quad in the middle, standing on the lower part of the photo
  function defaultQuad(w, h) {
    const mm = (st.doorImg[st.doorId] && st.doorImg[st.doorId].mm) || [846, 2089];
    const dh = h * 0.55, dw = dh * mm[0] / mm[1];
    const x0 = (w - dw) / 2, y1 = h * 0.86, y0 = y1 - dh;
    return [[x0, y0], [x0 + dw, y0], [x0 + dw, y1], [x0, y1]];
  }

  // ---------- compose ----------
  function render() {
    if (!st.photo || !st.doorImg[st.doorId]) return;
    try {
      const r = DoorCompose.compose(st.photo, st.doorImg[st.doorId], st.quad);
      st.result = r;
      ctx.putImageData(new ImageData(r.image.data, r.image.width, r.image.height), 0, 0);
      status('');
    } catch (e) {
      ctx.putImageData(st.original, 0, 0);
      status('Ъглите се пресичат – подредете ги като правоъгълник.', true);
    }
  }

  // ---------- handles ----------
  function drawOverlay() {
    const { width: w, height: h } = view;
    overlay.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const r = Math.max(10, Math.round(Math.max(w, h) / 80));
    overlay.innerHTML = `<polygon points="${st.quad.map((p) => p.join(',')).join(' ')}"></polygon>` +
      st.quad.map((p, i) => `<circle data-i="${i}" cx="${p[0]}" cy="${p[1]}" r="${r}"></circle>`).join('');
  }

  let drag = null;
  overlay.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('circle'); if (!c) return;
    drag = +c.dataset.i; overlay.setPointerCapture(e.pointerId); e.preventDefault();
  });
  overlay.addEventListener('pointermove', (e) => {
    if (drag == null) return;
    const rect = view.getBoundingClientRect();
    const x = (e.clientX - rect.left) * view.width / rect.width, y = (e.clientY - rect.top) * view.height / rect.height;
    st.quad[drag] = [Math.max(0, Math.min(view.width, x)), Math.max(0, Math.min(view.height, y))];
    drawOverlay();
  });
  const end = () => { if (drag == null) return; drag = null; render(); };
  overlay.addEventListener('pointerup', end); overlay.addEventListener('pointercancel', end);

  // ---------- compare / download ----------
  const showOriginal = (on) => {
    if (!st.original) return;
    if (on) ctx.putImageData(st.original, 0, 0); else if (st.result) ctx.putImageData(new ImageData(st.result.image.data, st.result.image.width, st.result.image.height), 0, 0);
    overlay.classList.toggle('hide', on);
  };
  const cmp = $('compare');
  cmp.addEventListener('pointerdown', () => showOriginal(true));
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((k) => cmp.addEventListener(k, () => showOriginal(false)));

  $('download').onclick = () => {
    const a = document.createElement('a');
    a.download = 'vrata-v-stayata.jpg'; a.href = view.toDataURL('image/jpeg', 0.92); a.click();
  };

  // ---------- AI finishing pass ----------
  $('ai').onclick = async () => {
    if (st.busy || !st.result) return;
    let code = localStorage.getItem('dv-code');
    if (!code) { code = prompt('Код за достъп до демото:'); if (!code) return; localStorage.setItem('dv-code', code.trim()); code = code.trim(); }
    st.busy = true; $('ai').disabled = true; status('Довършвам кадъра… около 30 секунди.');
    try {
      const s = Math.min(1, AI_SIDE / Math.max(view.width, view.height));
      const w = Math.round(view.width * s), h = Math.round(view.height * s);
      const q = st.quad.map(([x, y]) => [x * s, y * s]);
      const img = scaled(view, w, h).toDataURL('image/jpeg', 0.92);
      const mask = ringMask(w, h, q).toDataURL('image/png');
      const r = await fetch('/api/render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: img, mask, door: st.doorId, code }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { localStorage.removeItem('dv-code'); throw new Error('Грешен код.'); }
      if (!r.ok) throw new Error(j.error === 'daily_limit' ? 'Дневният лимит е изчерпан.' : j.error === 'too_many' ? 'Твърде много опити, опитайте след малко.' : 'AI не отговори. Опитайте пак.');
      await pasteAi(j.image);
      status('Готово. Вратата е запазена точно – AI е добавил само светлината и сенките около нея.');
    } catch (e) {
      status(e.message || 'Грешка.', true);
    } finally {
      st.busy = false; $('ai').disabled = false;
    }
  };

  function scaled(src, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(src, 0, 0, w, h); return c; }

  // Mask for the image model: transparent = may be repainted. A band around the door's outline
  // (frame edges, the reveal, the wall right next to it) and the floor under it. The door itself stays opaque.
  function ringMask(w, h, q) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
    const band = Math.max(14, Math.round(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) * 0.08));
    x.globalCompositeOperation = 'destination-out';
    x.lineJoin = 'round'; x.lineWidth = band * 2; poly(x, q); x.stroke();
    // floor band under the door
    const dh = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) * 0.06;
    x.beginPath(); x.moveTo(q[3][0] - band, q[3][1]); x.lineTo(q[2][0] + band, q[2][1]); x.lineTo(q[2][0] + band, q[2][1] + dh); x.lineTo(q[3][0] - band, q[3][1] + dh); x.closePath(); x.fill();
    x.globalCompositeOperation = 'source-over';
    poly(x, shrink(q, band * 0.6)); x.fill();
    return c;
  }

  function poly(x, q) { x.beginPath(); q.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); }
  function shrink(q, d) {
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    return q.map(([x, y]) => { const l = Math.hypot(x - cx, y - cy) || 1; return [x + (cx - x) * d / l, y + (cy - y) * d / l]; });
  }

  // Draw the AI image, then paste the composed door back inside its outline (a few px inside the edge),
  // so the product stays exactly as in the catalogue.
  function pasteAi(dataUrl) {
    return new Promise((ok, fail) => {
      const im = new Image();
      im.onload = () => {
        const composed = scaled(view, view.width, view.height);
        ctx.drawImage(im, 0, 0, view.width, view.height);
        ctx.save(); poly(ctx, shrink(st.quad, 5)); ctx.clip(); ctx.drawImage(composed, 0, 0); ctx.restore();
        const id = ctx.getImageData(0, 0, view.width, view.height);
        st.result = { image: { data: id.data, width: id.width, height: id.height } };
        ok();
      };
      im.onerror = fail; im.src = dataUrl;
    });
  }

  function status(t, err) { const s = $('status'); s.textContent = t; s.classList.toggle('err', !!err); }
})();
