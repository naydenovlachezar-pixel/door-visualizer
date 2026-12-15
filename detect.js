// Finds the doorway in a room photo taken straight at it: two long vertical edges (the frame's sides)
// joined by a horizontal one at the top (the lintel), door-shaped, the outermost such frame wins.
// Pure function over {data, width, height} RGBA, so it runs in the browser and in the Node tests.
// Returns four corners as fractions of the photo [[x,y] top-left, top-right, bottom-right, bottom-left] or null.
(function (root) {
  const WORK = 320;

  function gray(img) {
    const s = Math.min(1, WORK / img.width);
    const w = Math.max(8, Math.round(img.width * s)), h = Math.max(8, Math.round(img.height * s));
    const L = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      // box-average the source pixels that fall into this cell
      const sx0 = Math.floor(x / s), sx1 = Math.max(sx0 + 1, Math.floor((x + 1) / s));
      const sy0 = Math.floor(y / s), sy1 = Math.max(sy0 + 1, Math.floor((y + 1) / s));
      let a = 0, n = 0;
      for (let yy = sy0; yy < Math.min(sy1, img.height); yy += 1) for (let xx = sx0; xx < Math.min(sx1, img.width); xx += 1) {
        const i = (yy * img.width + xx) * 4; a += 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]; n++;
      }
      L[y * w + x] = n ? a / n : 0;
    }
    return { L, w, h };
  }

  function percentile(arr, p) { const a = Array.from(arr).sort((x, y) => x - y); return a[Math.floor(a.length * p)] || 0; }

  // longest run of true in on[0..n) allowing gaps up to `gap`
  function longestRun(on, n, gap) {
    let best = [0, 0, 0], start = -1, last = -1;
    for (let i = 0; i < n; i++) {
      if (!on(i)) continue;
      if (start < 0 || i - last > gap + 1) start = i;
      last = i;
      if (last - start + 1 > best[0]) best = [last - start + 1, start, last];
    }
    return best; // [length, from, to]
  }

  function detect(img) {
    const { L, w, h } = gray(img);
    const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      gx[i] = Math.abs(L[i + 1] - L[i - 1] + 0.5 * (L[i + 1 - w] - L[i - 1 - w] + L[i + 1 + w] - L[i - 1 + w]));
      gy[i] = Math.abs(L[i + w] - L[i - w] + 0.5 * (L[i + w - 1] - L[i - w - 1] + L[i + w + 1] - L[i - w + 1]));
    }
    const t = Math.min(40, Math.max(10, percentile(gx.filter((v, i) => i % 7 === 0), 0.85)));

    // vertical edge candidates
    let cols = [];
    for (let x = Math.round(w * 0.04); x < w * 0.96; x++) {
      const on = (y) => gx[y * w + x] > t || gx[y * w + x - 1] > t || gx[y * w + x + 1] > t;
      const [len, y0, y1] = longestRun(on, h, Math.max(2, Math.round(h * 0.012)));
      if (len >= h * 0.25) cols.push({ x, len, y0, y1 });
    }
    // keep the strongest within ±2 px
    cols = cols.filter((c) => !cols.some((d) => d !== c && Math.abs(d.x - c.x) <= 2 && (d.len > c.len || (d.len === c.len && d.x < c.x))));

    const lintel = (a, b, y) => {
      let best = 0;
      for (let yy = Math.max(1, y - 3); yy <= Math.min(h - 2, y + 3); yy++) {
        let n = 0; for (let x = a; x <= b; x++) if (gy[yy * w + x] > t) n++;
        best = Math.max(best, n / (b - a + 1));
      }
      return best;
    };

    const cands = [];
    for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) {
      const a = cols[i], b = cols[j];
      const top = Math.min(a.y0, b.y0), bot = Math.max(a.y1, b.y1);
      const ov = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (ov < 0.75 * Math.min(a.len, b.len)) continue;
      if (Math.abs(a.y0 - b.y0) > h * 0.06 || Math.abs(a.y1 - b.y1) > h * 0.1) continue;
      const hh = bot - top, ww = b.x - a.x, r = ww / hh;
      if (hh < h * 0.3 || r < 0.28 || r > 0.62) continue;
      const lt = lintel(a.x, b.x, top);
      if (lt < 0.5) continue;
      const centre = 1 - Math.abs((a.x + b.x) / 2 - w / 2) / w;
      cands.push({ a, b, top, bot, score: (Math.min(a.len, b.len) / h) * (0.6 + 0.4 * lt) * centre });
    }
    if (globalThis.DOOR_DEBUG) console.log("t", t.toFixed(1), "cols", cols.map((c) => c.x + ":" + c.len + "@" + c.y0 + "-" + c.y1).join(" "), "cands", cands.length);
    if (!cands.length) return null;
    cands.sort((p, q) => q.score - p.score);
    let best = cands[0];
    // prefer the outer edge of the frame: an enclosing, slightly larger door-shaped frame
    for (let k = 0; k < 4; k++) {
      const ww = best.b.x - best.a.x;
      const outer = cands.filter((c) => c !== best && c.a.x <= best.a.x && c.b.x >= best.b.x && c.top <= best.top + 2 && c.top >= best.top - h * 0.04 &&
        (c.b.x - c.a.x) <= ww * 1.2 && c.score >= best.score * 0.6);
      if (!outer.length) break;
      best = outer.sort((p, q) => (q.b.x - q.a.x) - (p.b.x - p.a.x))[0];
    }
    const x0 = (best.a.x + 0.5) / w, x1 = (best.b.x + 0.5) / w, y0 = best.top / h, y1 = (best.bot + 1) / h;
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  }

  const api = { detect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DoorDetect = api;
})(this);
