const test = require('node:test');
const assert = require('node:assert');
const G = require('../geom.js');
const { compose } = require('../compose.js');

test('homography maps the four corners exactly', () => {
  const src = [[0, 0], [100, 0], [100, 200], [0, 200]];
  const dst = [[427, 546], [763, 545], [763, 1379], [438, 1368]];
  const H = G.homography(src, dst);
  src.forEach((p, i) => {
    const [x, y] = G.apply(H, ...p);
    assert.ok(Math.abs(x - dst[i][0]) < 1e-6 && Math.abs(y - dst[i][1]) < 1e-6);
  });
  const Hi = G.invert(H);
  const [u, v] = G.apply(Hi, 600, 900);
  const [x, y] = G.apply(H, u, v);
  assert.ok(Math.abs(x - 600) < 1e-6 && Math.abs(y - 900) < 1e-6);
});

test('a crossed or counter-clockwise quad is refused', () => {
  assert.equal(G.isConvexClockwise([[0, 0], [10, 0], [10, 10], [0, 10]]), true);
  assert.equal(G.isConvexClockwise([[0, 0], [10, 10], [10, 0], [0, 10]]), false);
  assert.equal(G.isConvexClockwise([[0, 0], [0, 10], [10, 10], [10, 0]]), false);
});

test('compose covers the quad and leaves the rest of the photo untouched', () => {
  const W = 120, H = 160;
  const photo = { data: new Uint8ClampedArray(W * H * 4).fill(90), width: W, height: H };
  const door = { data: new Uint8ClampedArray(20 * 40 * 4).fill(240), width: 20, height: 40 };
  const quad = [[40, 30], [80, 30], [80, 130], [40, 130]];
  const r = compose(photo, door, quad, { grain: 0 });
  assert.equal(r.mask[(80 * W + 60)], 1);            // inside
  assert.equal(r.mask[(10 * W + 10)], 0);            // outside
  assert.equal(r.image.data[(10 * W + 10) * 4], 90); // outside pixel unchanged
  assert.ok(r.image.data[(80 * W + 60) * 4] > 90);   // door is brighter than the grey photo
  assert.ok(r.image.data[(132 * W + 60) * 4] < 90);  // contact shadow on the floor
});
