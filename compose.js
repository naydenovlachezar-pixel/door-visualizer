// Puts the exact product photo of the door into the quad of the room photo and matches it to the room:
// white balance and exposure, the light falling across the wall beside the opening, the photo's grain,
// and a contact shadow on the floor. Pure functions over {data, width, height} RGBA buffers, so the same
// code runs in the browser (canvas ImageData) and in the Node tests.
(function (root) {
  const G = typeof module !== 'undefined' && module.exports ? require('./geom.js') : root.DoorGeom;

  const lumAt = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

  // The room's "white": the mean colour of its brightest 1% of pixels (lamps clipped at 255 are skipped).
  function whitePoint(img) {
    const { data, width, height } = img;
    const hist = new Uint32Array(256);
    const step = Math.max(1, Math.floor((width * height) / 200000));
    for (let p = 0; p < width * height; p += step) hist[Math.min(255, Math.round(lumAt(data, p * 4)))]++;
    let total = 0; for (let v = 0; v < 256; v++) total += hist[v];
    let acc = 0, thr = 255;
    for (let v = 254; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.01) { thr = v; break; } }
    let r = 0, g = 0, b = 0, n = 0;
    for (let p = 0; p < width * height; p += step) {
      const i = p * 4, l = lumAt(data, i);
      if (l >= thr && l < 254.5) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
    }
    if (!n) return [1, 1, 1];
    const m = Math.max(r, g, b) / n;
    // only the tint: the brightest channel is 1 (the brightness comes from localWhite)
    return [r / n / m, g / n / m, b / n / m];
  }

  // Grain of the photo: the median absolute difference between neighbouring pixels in flat areas.
  function grainSigma(img) {
    const { data, width, height } = img;
    const diffs = [];
    for (let y = 2; y < height - 2; y += 3) {
      for (let x = 2; x < width - 2; x += 3) {
        const i = (y * width + x) * 4;
        const c = lumAt(data, i);
        const n = [lumAt(data, i - 4), lumAt(data, i + 4), lumAt(data, i - width * 4), lumAt(data, i + width * 4)];
        const mean = (n[0] + n[1] + n[2] + n[3]) / 4;
        const spread = Math.max(...n) - Math.min(...n);
        if (spread < 12) diffs.push(Math.abs(c - mean));
      }
    }
    if (diffs.length < 50) return 0;
    diffs.sort((a, b) => a - b);
    return Math.min(8, diffs[diffs.length >> 1] * 1.25);
  }

  // Relative brightness of the wall beside the quad, per row (left and right strips 12–40 px outside).
  // Only the smooth fall-off of the light is kept: a quadratic fitted to the per-row medians, with rows
  // that stand out (a light switch, furniture, the skirting board) left out of the fit, so nothing
  // on the wall can print a band across the door.
  function wallShading(img, quad, y0, y1) {
    const { data, width } = img;
    const n = y1 - y0;
    const pts = [];
    const lr = [];
    const strip = [];
    for (let y = y0; y < y1; y++) {
      strip.length = 0;
      let sl = 0, nl = 0, sr = 0, nr = 0;
      const xl = G.edgeX(quad, y, 'left'), xr = G.edgeX(quad, y, 'right');
      for (let x = Math.round(xl - 40); x < xl - 12; x++) {
        if (x < 0 || x >= width) continue; const l = lumAt(data, (y * width + x) * 4); strip.push(l); sl += l; nl++;
      }
      for (let x = Math.round(xr + 12); x < xr + 40; x++) {
        if (x < 0 || x >= width) continue; const l = lumAt(data, (y * width + x) * 4); strip.push(l); sr += l; nr++;
      }
      lr.push([nl ? sl / nl : NaN, nr ? sr / nr : NaN]);
      // the skirting board and the floor line: the bottom 10% of the door take no part in the fit
      if (strip.length && y - y0 < n * 0.9) { strip.sort((p, q) => p - q); pts.push([(y - y0) / n, strip[strip.length >> 1]]); }
    }
    let coef = null, use = pts;
    for (let it = 0; it < 3 && use.length >= 10; it++) {
      coef = fitQuadratic(use);
      const res = pts.map(([t, v]) => Math.abs(v - (coef[0] + coef[1] * t + coef[2] * t * t)));
      const mad = res.slice().sort((p, q) => p - q)[res.length >> 1] || 1;
      use = pts.filter((p, k) => res[k] <= 2.5 * mad + 1);
    }
    const sm = new Float32Array(n);
    if (!coef) sm.fill(1);
    else {
      for (let i = 0; i < n; i++) { const t = Math.min(1, i / n); sm[i] = coef[0] + coef[1] * t + coef[2] * t * t; }
      const sorted = Array.from(sm).sort((p, q) => p - q);
      const med = sorted[sorted.length >> 1] || 1;
      for (let i = 0; i < n; i++) sm[i] = Math.max(0.88, Math.min(1.06, sm[i] / med));
    }
    // left-right balance: how much brighter one side of the wall is than the other
    const L = lr.map((p) => p[0]).filter((v) => !isNaN(v)).sort((a, b) => a - b);
    const R = lr.map((p) => p[1]).filter((v) => !isNaN(v)).sort((a, b) => a - b);
    const lm = L.length ? L[L.length >> 1] : 1, rm = R.length ? R[R.length >> 1] : 1;
    const tilt = lm && rm ? Math.max(-0.08, Math.min(0.08, (rm - lm) / ((lm + rm) / 2) / 2)) : 0;
    return { rows: sm, tilt };
  }

  // least squares v = a + b t + c t^2
  function fitQuadratic(pts) {
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, v0 = 0, v1 = 0, v2 = 0;
    for (const [t, v] of pts) { const t2 = t * t; s0++; s1 += t; s2 += t2; s3 += t2 * t; s4 += t2 * t2; v0 += v; v1 += v * t; v2 += v * t2; }
    const M = [[s0, s1, s2, v0], [s1, s2, s3, v1], [s2, s3, s4, v2]];
    for (let c = 0; c < 3; c++) {
      let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      if (Math.abs(M[c][c]) < 1e-9) return [v0 / s0, 0, 0];
      for (let r = 0; r < 3; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k]; }
    }
    return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
  }

  // How bright a white surface is around the opening: the 95th percentile of the band around the quad
  // (the quad itself left out). The studio white of the door is mapped to it, so a door in a dim room
  // is as dim as the white trim next to it, and never brighter than the brightest wall beside it.
  function localWhite(img, quad) {
    const { data, width, height } = img;
    const xs = quad.map((p) => p[0]), ys = quad.map((p) => p[1]);
    const qw = Math.max(...xs) - Math.min(...xs);
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - 0.6 * qw)), x1 = Math.min(width, Math.ceil(Math.max(...xs) + 0.6 * qw));
    const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(height, Math.ceil(Math.max(...ys)));
    const hist = new Uint32Array(256); let n = 0;
    for (let y = y0; y < y1; y += 2) {
      const xl = G.edgeX(quad, y, 'left'), xr = G.edgeX(quad, y, 'right');
      for (let x = x0; x < x1; x += 2) {
        if (x > xl - 3 && x < xr + 3) continue;
        hist[Math.min(255, Math.round(lumAt(data, (y * width + x) * 4)))]++; n++;
      }
    }
    if (!n) return 235;
    let acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.05) return v; }
    return 235;
  }

  function sampleBilinear(door, x, y, out) {
    const { data, width, height } = door;
    x = Math.max(0, Math.min(width - 1.001, x)); y = Math.max(0, Math.min(height - 1.001, y));
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const i00 = (y0 * width + x0) * 4, i10 = i00 + 4, i01 = i00 + width * 4, i11 = i01 + 4;
    for (let c = 0; c < 3; c++) {
      out[c] = (data[i00 + c] * (1 - fx) + data[i10 + c] * fx) * (1 - fy) + (data[i01 + c] * (1 - fx) + data[i11 + c] * fx) * fy;
    }
  }

  // Deterministic noise, so the same input always gives the same picture.
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
  }

  /**
   * compose(photo, door, quad) → { image, mask, bbox }
   *  photo, door: {data: Uint8ClampedArray RGBA, width, height}
   *  quad: [[x,y] TL, TR, BR, BL] in photo pixels
   *  image: a new RGBA buffer the size of the photo; mask: Float32Array coverage of the door (0..1)
   */
  function compose(photo, door, quad, opts = {}) {
    if (!G.isConvexClockwise(quad)) throw new Error('quad');
    const { width: W, height: Hh } = photo;
    const H = G.homography([[0, 0], [door.width, 0], [door.width, door.height], [0, door.height]], quad);
    const Hi = H && G.invert(H);
    if (!Hi) throw new Error('quad');
    const out = new Uint8ClampedArray(photo.data);
    const mask = new Float32Array(W * Hh);
    const xs = quad.map((p) => p[0]), ys = quad.map((p) => p[1]);
    const bx0 = Math.max(0, Math.floor(Math.min(...xs)) - 1), bx1 = Math.min(W, Math.ceil(Math.max(...xs)) + 1);
    const by0 = Math.max(0, Math.floor(Math.min(...ys)) - 1), by1 = Math.min(Hh, Math.ceil(Math.max(...ys)) + 1);
    const wb = opts.whiteBalance || whitePoint(photo);
    const sh = wallShading(photo, quad, by0, by1);
    const sigma = opts.grain != null ? opts.grain : grainSigma(photo);
    const rand = rng(opts.seed || 12345);
    const gauss = () => { const u = rand() || 1e-9, v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const studio = opts.studioWhite || 240; // the product photos are shot with the door at about 240
    const white = Math.max(0.62, Math.min(1, (opts.localWhite || localWhite(photo, quad)) / 255));
    const col = [0, 0, 0], acc = [0, 0, 0];
    const SUB = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
    for (let y = by0; y < by1; y++) {
      const rowShade = sh.rows[y - by0];
      for (let x = bx0; x < bx1; x++) {
        let cover = 0; acc[0] = acc[1] = acc[2] = 0;
        let u = 0;
        for (const [ox, oy] of SUB) {
          const [dx, dy] = G.apply(Hi, x + ox, y + oy);
          if (dx < 0 || dy < 0 || dx > door.width || dy > door.height) continue;
          sampleBilinear(door, dx, dy, col);
          acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2]; cover++; u += dx / door.width;
        }
        if (!cover) continue;
        const a = cover / 4;
        u /= cover;
        const shade = rowShade * (1 + sh.tilt * (2 * u - 1)) * (255 / studio) * white * (opts.exposure || 1);
        const noise = sigma ? gauss() * sigma : 0;
        const i = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) {
          const v = (acc[c] / cover) * wb[c] * shade + noise;
          out[i + c] = Math.round(photo.data[i + c] * (1 - a) + Math.max(0, Math.min(255, v)) * a);
        }
        mask[y * W + x] = a;
      }
    }
    contactShadow(out, photo, quad);
    return { image: { data: out, width: W, height: Hh }, mask, bbox: [bx0, by0, bx1, by1] };
  }

  // A soft dark band on the floor along the door's bottom edge (BL → BR), fading over 10 px.
  function contactShadow(out, photo, quad) {
    const { width: W, height: H } = photo;
    const [bl, br] = [quad[3], quad[2]];
    const x0 = Math.max(0, Math.floor(bl[0]) - 2), x1 = Math.min(W, Math.ceil(br[0]) + 2);
    for (let x = x0; x < x1; x++) {
      const t = (x - bl[0]) / ((br[0] - bl[0]) || 1);
      const yb = bl[1] + (br[1] - bl[1]) * Math.max(0, Math.min(1, t));
      for (let k = 0; k < 10; k++) {
        const y = Math.round(yb) + k;
        if (y < 0 || y >= H) continue;
        const a = 0.22 * Math.pow(1 - k / 10, 2);
        const i = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) out[i + c] = Math.round(out[i + c] * (1 - a));
      }
    }
  }

  // The product photo is fetched with a margin of wall/floor around the door; this finds the door in it:
  // from each side inwards, the first line where more than half the pixels differ from the outermost line
  // (pure background). Returns [x0, y0, x1, y1] (x1/y1 exclusive). Fixes a sliver of floor or wall left by
  // the stored box, which differs a little from photo to photo.
  function trimDoor(img, margin) {
    const { data, width: W, height: H } = img;
    const lim = Math.max(2, margin * 3);
    const px = (x, y) => (y * W + x) * 4;
    const differs = (i, j) => Math.max(Math.abs(data[i] - data[j]), Math.abs(data[i + 1] - data[j + 1]), Math.abs(data[i + 2] - data[j + 2])) > 14;
    const scan = (n, frac) => { for (let k = 0; k < Math.min(lim, n); k++) if (frac(k) > 0.5) return k; return margin; };
    const r0 = Math.floor(H * 0.1), r1 = Math.floor(H * 0.9);
    const col = (x, ref) => { let c = 0; for (let y = r0; y < r1; y++) if (differs(px(x, y), px(ref, y))) c++; return c / (r1 - r0); };
    const left = scan(W, (k) => col(k, 0));
    const right = W - scan(W, (k) => col(W - 1 - k, W - 1));
    const row = (y, ref) => { let c = 0; for (let x = left; x < right; x++) if (differs(px(x, y), px(x, ref))) c++; return c / Math.max(1, right - left); };
    const top = scan(H, (k) => row(k, 0));
    let bottom = H - scan(H, (k) => row(H - 1 - k, H - 1));
    // the renders put a soft light shadow under the door: a band that brightens towards the floor.
    // Cut at the sharpest brightening step just above the found bottom.
    const lum = (y) => { let s = 0; for (let x = left; x < right; x++) { const i = px(x, y); s += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11; } return s / Math.max(1, right - left); };
    const zone = Math.max(3, Math.round(margin * 1.5));
    let best = 0, cut = bottom;
    for (let y = Math.max(1, bottom - zone); y < bottom; y++) { const d = lum(y) - lum(y - 1); if (d > best) { best = d; cut = y; } }
    if (best > 18 && lum(bottom - 1) - lum(cut - 1) > 30) bottom = cut;
    return right - left > W * 0.5 && bottom - top > H * 0.6 ? [left, top, right, bottom] : [margin, margin, W - margin, H - margin];
  }

  const api = { compose, trimDoor, whitePoint, grainSigma, wallShading, localWhite };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DoorCompose = api;
})(typeof window !== 'undefined' ? window : globalThis);
