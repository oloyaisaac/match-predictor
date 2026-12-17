const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../scripts/dev-server.js');
test('local server serves the page and same-origin API without leaking repository files', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<html/i);
  const api = await fetch(base + '/api/predictions');
  assert.equal(api.status, 200);
  assert.equal(typeof (await api.json()).configured, 'boolean');
  assert.equal((await fetch(base + '/.env')).status, 404);
  assert.equal((await fetch(base + '/package.json')).status, 404);
});
