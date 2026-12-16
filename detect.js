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
      gx[i] = L[i + 1] - L[i - 1] + 0.5 * (L[i + 1 - w] - L[i - 1 - w] + L[i + 1 + w] - L[i - 1 + w]);
      gy[i] = L[i + w] - L[i - w] + 0.5 * (L[i + w - 1] - L[i - w - 1] + L[i + w + 1] - L[i - w + 1]);
    }
    const mag = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) mag[i] = Math.hypot(gx[i], gy[i]);
    const t = Math.min(40, Math.max(10, percentile(mag.filter((v, i) => i % 7 === 0), 0.85)));
    const vEdge = (x, y) => { if (x < 1 || x >= w - 1 || y < 1 || y >= h - 1) return false; const i = y * w + x; return mag[i] > t && Math.abs(gx[i]) > 1.2 * Math.abs(gy[i]); };
    const hEdge = (x, y) => { if (x < 1 || x >= w - 1 || y < 1 || y >= h - 1) return false; const i = y * w + x; return mag[i] > t && Math.abs(gy[i]) > 0.8 * Math.abs(gx[i]); };

    // near-vertical lines, up to ±12°: x = xm + (y - h/2)·tan(a). Hough votes, then the longest run along each.
    const ANG = []; for (let d = -12; d <= 12; d += 1) ANG.push(Math.tan(d * Math.PI / 180));
    const off = Math.round(w * 0.5), nb = w * 2;
    const acc = new Uint16Array(ANG.length * nb);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      if (!vEdge(x, y)) continue;
      for (let a = 0; a < ANG.length; a++) {
        const xm = Math.round(x - (y - h / 2) * ANG[a]) + off;
        if (xm >= 0 && xm < nb) acc[a * nb + xm]++;
      }
    }
    let lines = [];
    for (let a = 0; a < ANG.length; a++) for (let b = 0; b < nb; b++) {
      const v = acc[a * nb + b];
      if (v < h * 0.22) continue;
      let peak = true;
      for (let da = -2; da <= 2 && peak; da++) for (let db = -3; db <= 3; db++) {
        const aa = a + da, bb = b + db;
        if ((da || db) && aa >= 0 && aa < ANG.length && bb >= 0 && bb < nb && acc[aa * nb + bb] > v) { peak = false; break; }
      }
      if (!peak) continue;
      const tn = ANG[a], xm = b - off;
      const xAt = (y) => xm + (y - h / 2) * tn;
      const on = (y) => { const x = Math.round(xAt(y)); return vEdge(x, y) || vEdge(x - 1, y) || vEdge(x + 1, y); };
      const [len, y0, y1] = longestRun(on, h, Math.max(2, Math.round(h * 0.015)));
      if (len >= h * 0.25) lines.push({ tn, xm, xAt, len, y0, y1 });
    }
    // one line per edge: drop weaker lines that run within 3 px of a stronger one
    lines.sort((p, q) => q.len - p.len);
    const kept = [];
    for (const l of lines) if (!kept.some((k) => Math.abs(k.xAt(h / 2) - l.xAt(h / 2)) <= 3 && Math.abs(k.xAt(0) - l.xAt(0)) <= 4)) kept.push(l);
    lines = kept.slice(0, 40).sort((p, q) => p.xAt(h / 2) - q.xAt(h / 2));

    // share of edge pixels along a segment (for the lintel)
    const support = (p, q) => {
      const n = Math.max(2, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1])));
      let c = 0;
      for (let k = 0; k <= n; k++) {
        const x = Math.round(p[0] + (q[0] - p[0]) * k / n), y = Math.round(p[1] + (q[1] - p[1]) * k / n);
        if (hEdge(x, y) || hEdge(x, y - 1) || hEdge(x, y + 1) || hEdge(x, y - 2) || hEdge(x, y + 2)) c++;
      }
      return c / (n + 1);
    };

    const cands = [];
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const A = lines[i], B = lines[j];
      const ov = Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0);
      if (ov < 0.7 * Math.min(A.len, B.len)) continue;
      if (Math.abs(A.y0 - B.y0) > h * 0.12 || Math.abs(A.y1 - B.y1) > h * 0.14) continue;
      const tl = [A.xAt(A.y0), A.y0], tr = [B.xAt(B.y0), B.y0], br = [B.xAt(B.y1), B.y1], bl = [A.xAt(A.y1), A.y1];
      const hh = ((bl[1] - tl[1]) + (br[1] - tr[1])) / 2, ww = ((tr[0] - tl[0]) + (br[0] - bl[0])) / 2;
      if (hh < h * 0.3 || ww < 4) continue;
      const r = ww / hh;
      if (r < 0.22 || r > 0.7) continue;
      const lt = support(tl, tr);
      if (lt < 0.45) continue;
      const centre = 1 - Math.abs((tl[0] + tr[0] + bl[0] + br[0]) / 4 - w / 2) / w;
      cands.push({ q: [tl, tr, br, bl], ww, top: Math.min(tl[1], tr[1]), score: (Math.min(A.len, B.len) / h) * (0.6 + 0.4 * lt) * centre });
    }
    if (globalThis.DOOR_DEBUG) console.log('t', t.toFixed(1), 'lines', lines.map((l) => Math.round(l.xAt(h / 2)) + '/' + Math.round(Math.atan(l.tn) * 180 / Math.PI) + '°:' + l.len).join(' '), 'cands', cands.length);
    if (!cands.length) return null;
    cands.sort((p, q) => q.score - p.score);
    let best = cands[0];
    // prefer the outer edge of the frame: an enclosing, slightly larger door-shaped frame
    for (let k = 0; k < 4; k++) {
      const inside = (c) => c.q[0][0] <= best.q[0][0] + 1 && c.q[3][0] <= best.q[3][0] + 1 && c.q[1][0] >= best.q[1][0] - 1 && c.q[2][0] >= best.q[2][0] - 1;
      const outer = cands.filter((c) => c !== best && inside(c) && c.top <= best.top + 2 && c.top >= best.top - h * 0.04 &&
        c.ww <= best.ww * 1.2 && c.score >= best.score * 0.6);
      if (!outer.length) break;
      best = outer.sort((p, q) => q.ww - p.ww)[0];
    }
    return best.q.map(([x, y]) => [Math.max(0, Math.min(1, (x + 0.5) / w)), Math.max(0, Math.min(1, y / h))]).map((p, i) => (i >= 2 ? [p[0], Math.min(1, p[1] + 1 / h)] : p));
  }

  const api = { detect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DoorDetect = api;
})(this);
