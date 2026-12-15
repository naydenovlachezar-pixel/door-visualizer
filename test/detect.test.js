const test = require('node:test');
const assert = require('node:assert');
const { detect } = require('../detect.js');

// a wall with a door-shaped frame: darker frame band, lighter leaf, floor below
function room(w, h, box) {
  const data = new Uint8ClampedArray(w * h * 4);
  const [x0, y0, x1, y1] = box.map((v, i) => Math.round(v * (i % 2 ? h : w)));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = y > h * 0.88 ? 150 : 205 + ((x * 7 + y * 13) % 5);  // wall with a little noise, floor
    if (x >= x0 && x < x1 && y >= y0 && y < y1) v = (x < x0 + 10 || x >= x1 - 10 || y < y0 + 10) ? 120 : 235;
    const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}

test('finds a door-shaped frame', () => {
  const q = detect(room(400, 500, [0.35, 0.12, 0.65, 0.88]));
  assert.ok(q, 'found');
  const near = (a, b) => Math.abs(a - b) < 0.02;
  assert.ok(near(q[0][0], 0.35) && near(q[1][0], 0.65), 'sides ' + q[0][0] + ' ' + q[1][0]);
  assert.ok(near(q[0][1], 0.12) && near(q[2][1], 0.88), 'top/bottom ' + q[0][1] + ' ' + q[2][1]);
});

test('an empty wall has no door', () => {
  assert.strictEqual(detect(room(400, 500, [0, 0, 0, 0])), null);
});
