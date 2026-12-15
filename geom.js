// Geometry for placing a flat door image into a 4-corner quad of the photo.
// Works in the browser (window.DoorGeom) and in Node (require) for the tests.
(function (root) {
  // Solve the 3×3 homography H that maps src[i] → dst[i] (4 points each, [x, y]).
  function homography(src, dst) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i];
      const [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = solve(A, b);
    if (!h) return null;
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  // Gaussian elimination with partial pivoting (8×8). Returns null for a degenerate quad.
  function solve(A, b) {
    const n = b.length;
    const M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((r, i) => r[n] / r[i]);
  }

  function apply(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }

  function invert(H) {
    const [a, b, c, d, e, f, g, h, i] = H;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-12) return null;
    const D = -(b * i - c * h), E = a * i - c * g, F = -(a * h - b * g);
    const G = b * f - c * e, Hh = -(a * f - c * d), I = a * e - b * d;
    return [A / det, D / det, G / det, B / det, E / det, Hh / det, C / det, F / det, I / det];
  }

  // A quad is usable when it is convex and its corners go TL, TR, BR, BL (clockwise on screen).
  function isConvexClockwise(q) {
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], [cx, cy] = q[(i + 2) % 4];
      if ((bx - ax) * (cy - by) - (by - ay) * (cx - bx) <= 0) return false;
    }
    return true;
  }

  // x of the quad's left / right edge at height y (straight lines TL–BL and TR–BR).
  function edgeX(q, y, side) {
    const [p, r] = side === 'left' ? [q[0], q[3]] : [q[1], q[2]];
    if (Math.abs(r[1] - p[1]) < 1e-9) return p[0];
    return p[0] + (r[0] - p[0]) * (y - p[1]) / (r[1] - p[1]);
  }

  const api = { homography, apply, invert, isConvexClockwise, edgeX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DoorGeom = api;
})(typeof window !== 'undefined' ? window : globalThis);
