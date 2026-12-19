const test = require('node:test');
const assert = require('node:assert');

test('store dashboard key: only the right key for a known store opens it', () => {
  process.env.ADMIN_TOKEN = 'a'.repeat(20); delete process.env.STORE_LINK_SECRET;
  delete require.cache[require.resolve('../lib/stores')];
  const { storeKey, checkKey } = require('../lib/stores');
  const k = storeKey('floordecor');
  assert.strictEqual(k.length, 24);
  assert.ok(checkKey('floordecor', k));
  assert.ok(!checkKey('floordecor', k.slice(0, -1) + (k.endsWith('A') ? 'B' : 'A')));
  assert.ok(!checkKey('floordecor', ''));
  assert.ok(!checkKey('nostore', k));
  process.env.STORE_LINK_SECRET = 'b'.repeat(20);
  assert.ok(!checkKey('floordecor', k), 'a new STORE_LINK_SECRET takes the old links back');
});

test('no secret, no dashboard', () => {
  process.env.ADMIN_TOKEN = ''; process.env.STORE_LINK_SECRET = '';
  const { storeKey, checkKey } = require('../lib/stores');
  assert.strictEqual(storeKey('floordecor'), '');
  assert.ok(!checkKey('floordecor', ''));
});
