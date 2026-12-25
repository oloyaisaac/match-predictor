const { test } = require('node:test');
const assert = require('node:assert/strict');
const Predictor = require('../predictor.js');
const Predictions = require('../predictions.js');
const api = require('../api/predictions.js');

const ENV = { SUPABASE_URL: 'https://test-project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k'.repeat(40) };
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const OTHER_TOKEN = 'ffffffffffffffffffffffffffffffff';
const INPUTS = { h_xg: 1.48, h_xgot: 1.46, h_xa: 1.03, h_gp: 0.85, h_dw: 51, a_xg: 2.16, a_xgot: 2.16, a_xa: 1.53, a_gp: 2.17, a_dw: 45.2, lg_xg: 1.35, lg_xgot: 1.3, lg_xa: 1.1, lg_gp: 1, lg_dw: 50, lg_n: 6 };
const NOW = Date.UTC(2026, 10, 26, 12, 0, 0);

function response() {
  return {
    headers: {}, code: 200, body: null,
    setHeader(key, value) { this.headers[key] = value; return this; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

// A small in-memory stand-in for the Supabase REST API: filters, ordering, insert, patch,
// delete and the representation of each row.
function fakeDatabase() {
  const rows = [];
  let nextId = 1;
  let clock = 0;
  const fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    const method = (options.method || 'GET').toUpperCase();
    const filters = {};
    for (const [key, value] of parsed.searchParams) {
      if (['select', 'order', 'limit'].includes(key)) continue;
      if (value.startsWith('eq.')) filters[key] = value.slice(3);
    }
    const matches = row => Object.entries(filters).every(([key, value]) => String(row[key]) === value);
    const body = options.body ? JSON.parse(options.body) : null;
    const sorted = () => rows.filter(matches).slice().sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
    let data;
    if (method === 'GET') data = sorted().map(row => ({ ...row }));
    else if (method === 'POST') {
      const row = { id: nextId++, created_at: new Date(NOW + clock++).toISOString(), home_score: null, away_score: null, settled_at: null, ...body };
      rows.push(row);
      data = [{ ...row }];
    } else if (method === 'PATCH') {
      data = sorted().map(row => Object.assign(row, body));
    } else if (method === 'DELETE') {
      data = sorted();
      for (const row of data) rows.splice(rows.indexOf(row), 1);
    }
    const limit = Number(parsed.searchParams.get('limit') || 0);
    if (limit > 0 && Array.isArray(data)) data = data.slice(0, limit);
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  };
  return { rows, fetch };
}

function setup(options = {}) {
  api._reset();
  const db = fakeDatabase();
  const handler = api.createHandler({ env: options.env || ENV, fetcher: db.fetch, now: () => NOW });
  return { db, handler };
}

async function send(handler, request) {
  const res = response();
  await handler({ headers: {}, query: {}, ...request }, res);
  return res;
}

const saveBody = (overrides = {}) => ({ deviceToken: TOKEN, homeTeam: 'Mantova', awayTeam: 'Palermo', matchDate: '2026-11-26', league: 'Serie B', inputs: INPUTS, ...overrides });

test('without Supabase configuration reads say so and writes refuse', async () => {
  const { handler } = setup({ env: {} });
  const read = await send(handler, { method: 'GET' });
  assert.equal(read.code, 200);
  assert.equal(read.body.configured, false);
  assert.match(read.body.message, /SUPABASE_URL/);
  const write = await send(handler, { method: 'POST', body: saveBody() });
  assert.equal(write.code, 503);
  assert.equal(write.body.code, 'not_configured');
});

test('a save recomputes the model instead of trusting the browser', async () => {
  const { db, handler } = setup();
  const model = Predictor.compute(INPUTS);
  const res = await send(handler, {
    method: 'POST',
    // A hostile client also sends percentages of its own; they must be ignored.
    body: saveBody({ probabilities: { home: 99, draw: 1, away: 0 }, expectedHome: 9 }),
    headers: { origin: 'https://example.com', host: 'example.com' }
  });
  assert.equal(res.code, 201);
  assert.equal(res.body.created, true);
  assert.equal(db.rows.length, 1);
  const stored = db.rows[0];
  for (const market of Predictions.MARKETS) {
    assert.equal(stored[market.column], Predictions.percent1(model.probabilities[market.key]), market.column);
  }
  assert.deepEqual(stored.raw_probabilities, model.probabilities, 'raw model fractions are stored separately');
  assert.equal(stored.expected_home, Number(model.lambdaHome.toFixed(2)));
  assert.equal(stored.p_home, res.body.prediction.probabilities.home);
  assert.equal(res.body.prediction.mine, true);
  assert.equal(res.body.prediction.owner_hash, undefined, 'hashes never leave the server');
  assert.equal(stored.home_score, null);
});

test('saving the same match twice updates that row instead of duplicating it', async () => {
  const { db, handler } = setup();
  const first = await send(handler, { method: 'POST', body: saveBody() });
  const second = await send(handler, { method: 'POST', body: saveBody() });
  assert.equal(first.code, 201);
  assert.equal(second.code, 200);
  assert.equal(second.body.created, false);
  assert.equal(db.rows.length, 1);

  const changed = await send(handler, { method: 'POST', body: saveBody({ inputs: { ...INPUTS, h_xg: 2.5 } }) });
  assert.equal(changed.code, 201);
  assert.equal(db.rows.length, 2, 'different inputs are a different prediction');
});

test('input, name and token mistakes are rejected with a readable message', async () => {
  const { handler } = setup();
  const cases = [
    [{ deviceToken: 'short' }, /save token/i],
    [{ homeTeam: '' }, /Home team is required/i],
    [{ homeTeam: '<script>' }, /characters that are not allowed/i],
    [{ inputs: { ...INPUTS, h_xg: 44 } }, /h xg must be between 0 and 10/i],
    [{ inputs: { ...INPUTS, lg_n: 2.5 } }, /lg n must be a whole number/i],
    [{ inputs: undefined }, /inputs are missing/i],
    [{ matchDate: '26/11/2026' }, /Match date must look like/i],
    [{ matchDate: '2026-02-31' }, /does not exist/i]
  ];
  for (const [overrides, pattern] of cases) {
    const res = await send(handler, { method: 'POST', body: saveBody(overrides) });
    assert.equal(res.code, 400, JSON.stringify(overrides));
    assert.match(res.body.error, pattern);
  }
  const tooMany = await send(handler, {
    method: 'POST',
    body: saveBody({ inputs: { ...INPUTS, lg_n: 38, h_xg: 10, h_xgot: 10, h_xa: 10, a_gp: 0, a_dw: 0 } })
  });
  assert.equal(tooMany.code, 400);
  assert.match(tooMany.body.error, /more than 20 expected goals/);
});

test('recording the result needs the token that saved the row', async () => {
  const { handler } = setup();
  const saved = await send(handler, { method: 'POST', body: saveBody() });
  const id = saved.body.prediction.id;

  for (const scores of [{ homeScore: -1, awayScore: 0 }, { homeScore: 1.5, awayScore: 0 }, { homeScore: 100, awayScore: 0 }]) {
    const bad = await send(handler, { method: 'PATCH', body: { deviceToken: TOKEN, id, ...scores } });
    assert.equal(bad.code, 400);
  }

  const foreign = await send(handler, { method: 'PATCH', body: { deviceToken: OTHER_TOKEN, id, homeScore: 2, awayScore: 1 } });
  assert.equal(foreign.code, 404, 'another device cannot settle your row');

  const ok = await send(handler, { method: 'PATCH', body: { deviceToken: TOKEN, id, homeScore: 2, awayScore: 1 } });
  assert.equal(ok.code, 200);
  assert.equal(ok.body.prediction.homeScore, 2);
  assert.equal(ok.body.prediction.awayScore, 1);
  assert.ok(ok.body.prediction.settledAt);
});

test('the list is newest first and marks which rows belong to this browser', async () => {
  const { handler } = setup();
  await send(handler, { method: 'POST', body: saveBody({ homeTeam: 'Mantova' }) });
  await send(handler, { method: 'POST', body: saveBody({ homeTeam: 'Palermo', awayTeam: 'Como' }) });
  const res = await send(handler, { method: 'GET', headers: { 'x-device-token': TOKEN } });
  assert.equal(res.code, 200);
  assert.equal(res.body.configured, true);
  assert.equal(res.body.predictions.length, 2);
  assert.equal(res.body.predictions[0].awayTeam, 'Como', 'newest first');
  assert.equal(res.body.predictions[0].mine, true);
  assert.equal(res.headers['Cache-Control'], 'no-store');

  const anonymous = await send(handler, { method: 'GET' });
  assert.equal(anonymous.body.predictions.every(row => row.mine === false), true);
});

test('deleting is limited to the browser that saved the row', async () => {
  const { db, handler } = setup();
  const saved = await send(handler, { method: 'POST', body: saveBody() });
  const id = saved.body.prediction.id;
  const foreign = await send(handler, { method: 'DELETE', query: { id: String(id) }, headers: { 'x-device-token': OTHER_TOKEN } });
  assert.equal(foreign.code, 404);
  assert.equal(db.rows.length, 1);
  const own = await send(handler, { method: 'DELETE', query: { id: String(id) }, headers: { 'x-device-token': TOKEN } });
  assert.equal(own.code, 200);
  assert.equal(db.rows.length, 0);
});

test('another website cannot write, and other methods are refused', async () => {
  const { handler } = setup();
  const crossSite = await send(handler, { method: 'POST', body: saveBody(), headers: { origin: 'https://evil.example', host: 'olo-match-predictor.vercel.app' } });
  assert.equal(crossSite.code, 403);
  const sameSite = await send(handler, { method: 'POST', body: saveBody(), headers: { origin: 'https://olo-match-predictor.vercel.app', host: 'olo-match-predictor.vercel.app' } });
  assert.equal(sameSite.code, 201);
  const wrongMethod = await send(handler, { method: 'PUT' });
  assert.equal(wrongMethod.code, 405);
  assert.equal(wrongMethod.headers.Allow, 'GET, POST, PATCH, DELETE');
});

test('writes are rate limited per address', async () => {
  const { handler } = setup();
  for (let i = 0; i < 30; i++) {
    const res = await send(handler, { method: 'POST', body: saveBody({ homeTeam: '' }), headers: { 'x-forwarded-for': '203.0.113.9' } });
    assert.equal(res.code, 400);
  }
  const blocked = await send(handler, { method: 'POST', body: saveBody(), headers: { 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(blocked.code, 429);
  const otherAddress = await send(handler, { method: 'POST', body: saveBody(), headers: { 'x-forwarded-for': '198.51.100.4' } });
  assert.equal(otherAddress.code, 201);
});

test('a database failure is reported without leaking configuration or schema', async () => {
  api._reset();
  const handler = api.createHandler({
    env: ENV,
    fetcher: async () => ({ ok: false, status: 503, text: async () => JSON.stringify({ message: 'relation "match_predictions" does not exist' }) })
  });
  const res = await send(handler, { method: 'GET' });
  assert.equal(res.code, 502);
  // PostgREST detail (tables, columns, constraints) stays server-side; the client gets a
  // generic string only.
  assert.doesNotMatch(res.body.error, /match_predictions/);
  assert.doesNotMatch(res.body.error, /relation/);
  assert.match(res.body.error, /database/i);
  assert.ok(!JSON.stringify(res.body).includes(ENV.SUPABASE_SERVICE_ROLE_KEY));

  const offline = api.createHandler({ env: ENV, fetcher: async () => { throw new Error('ECONNREFUSED'); } });
  api._reset();
  const down = await send(offline, { method: 'GET' });
  assert.equal(down.code, 502);
  assert.match(down.body.error, /could not be reached/i);
});

test('untrusted public history cannot change the published model', async () => {
  const { db, handler } = setup();
  // Forty settled rows that all said 70% Over 2.5 and all finished 1-0 — a market that has
  // been saying more than it delivers, which the model is supposed to notice by itself.
  for (let i = 0; i < 40; i++) {
    db.rows.push({
      id: 100 + i, created_at: new Date(NOW - 100000 * (i + 1)).toISOString(), updated_at: null,
      home_team: 'Same home', away_team: 'Same away', match_date: '2026-11-01', league: 'L',
      inputs: INPUTS, expected_home: 1.5, expected_away: 1.2,
      p_home: 50, p_draw: 25, p_away: 25, p_1x: 75, p_x2: 50, p_12: 75,
      p_over25: 70, p_under25: 30, p_btts: 70,
      home_score: 1, away_score: 0, settled_at: new Date(NOW).toISOString(),
      owner_hash: 'owner-' + i, fingerprint: 'fp-' + i
    });
  }

  const read = await send(handler, { method: 'GET' });
  assert.equal(read.code, 200);
  assert.equal(read.body.calibration.settled, 0, 'public results are excluded');
  assert.equal(read.body.calibration.groups.goals.delta, 0);

  const raw = Predictor.compute(INPUTS);
  const calibration = Predictions.fitCalibration([]);
  const expected = Predictions.calibrated(raw.probabilities, calibration);
  const res = await send(handler, {
    method: 'POST',
    body: saveBody({ homeTeam: 'Newly', awayTeam: 'Saved', matchDate: '2026-11-27' })
  });
  assert.equal(res.code, 201);
  const stored = db.rows.find(row => row.home_team === 'Newly');
  assert.equal(stored.p_over25, Predictions.percent1(expected.over25), 'the stored price is the corrected one');
  assert.equal(stored.p_over25, Predictions.percent1(raw.probabilities.over25));
  assert.ok(Math.abs(stored.p_over25 + stored.p_under25 - 100) <= 0.1, 'over and under still add to 100%');
  assert.equal(stored.p_btts, Predictions.percent1(expected.btts));
});

test('a broken calibration read never blocks a save', async () => {
  api._reset();
  const db = fakeDatabase();
  const handler = api.createHandler({
    env: ENV,
    now: () => NOW,
    // The database answers everything except the calibration query.
    fetcher: async (url, options) => {
      if (String(url).includes('home_score=not.is.null')) throw new Error('network down');
      return db.fetch(url, options);
    }
  });
  const raw = Predictor.compute(INPUTS);
  const res = await send(handler, { method: 'POST', body: saveBody() });
  assert.equal(res.code, 201, 'the save still goes through');
  assert.equal(db.rows[0].p_over25, Predictions.percent1(raw.probabilities.over25), 'stored uncorrected');
});

test('the venue mode travels with the numbers and is recomputed the same way', async () => {
  const { db, handler } = setup();
  const splitInputs = { ...INPUTS, venueSplit: true };
  const res = await send(handler, {
    method: 'POST',
    body: saveBody({ inputs: splitInputs, homeTeam: 'Split', awayTeam: 'Mode', matchDate: '2026-11-28' })
  });
  assert.equal(res.code, 201);
  const stored = db.rows[0];
  const expected = Predictor.compute(splitInputs);
  assert.equal(stored.expected_home, Number(expected.lambdaHome.toFixed(2)));
  assert.notEqual(stored.expected_home, Number(Predictor.compute(INPUTS).lambdaHome.toFixed(2)),
    'venue-specific numbers must not be boosted a second time');
  assert.equal(stored.inputs.venueSplit, true, 'the saved record keeps the mode it was made in');
  assert.equal(res.body.prediction.inputs.venueSplit, true);
});

test('a saved prediction remembers the scorelines it was showing', async () => {
  const { db, handler } = setup();
  const model = Predictor.compute(INPUTS);
  const res = await send(handler, { method: 'POST', body: saveBody() });
  assert.equal(res.code, 201);
  const stored = db.rows[0].scorelines;
  assert.equal(stored.length, 6, 'the six most likely scorelines');
  assert.deepEqual(stored, Predictor.topScorelines(model.grid, 6).map(spot => ({
    home: spot.home, away: spot.away, p: Number(spot.p.toFixed(4))
  })));
  for (let i = 1; i < stored.length; i++) assert.ok(stored[i - 1].p >= stored[i].p);
  assert.deepEqual(res.body.prediction.scorelines, stored, 'and the page gets them back');

  // A row saved before the column existed has no scorelines; the page derives them itself.
  const legacy = await send(handler, { method: 'GET' });
  assert.equal(legacy.code, 200);
  assert.ok(Array.isArray(legacy.body.predictions[0].scorelines));
});

test('a row saved before the scorelines column still reads cleanly', () => {
  const old = api.toPublic({
    id: 7, created_at: '2026-11-20T10:00:00.000Z', home_team: 'Old', away_team: 'Row', match_date: null,
    league: null, expected_home: 1.5, expected_away: 1.2, inputs: INPUTS,
    p_home: 40, p_draw: 27, p_away: 33, p_1x: 67, p_x2: 60, p_12: 73,
    p_over25: 55, p_under25: 45, p_btts: 52, home_score: null, away_score: null
  }, null);
  assert.equal(old.scorelines, null, 'no column, no scorelines — the page derives them');
  assert.equal(old.expectedHome, 1.5);
});

test('concurrent duplicate insert returns the winning row after a unique conflict', async () => {
  api._reset();
  const db = fakeDatabase();
  let waiting = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const fetcher = async (url, options = {}) => {
    if (options.method === 'POST') {
      if (++waiting === 2) release();
      await gate;
      if (db.rows.length) return { ok: false, status: 409, text: async () => JSON.stringify({ message: 'duplicate key' }) };
    }
    return db.fetch(url, options);
  };
  const handler = api.createHandler({ env: ENV, fetcher, now: () => NOW });
  const results = await Promise.all([send(handler, { method: 'POST', body: saveBody() }), send(handler, { method: 'POST', body: saveBody() })]);
  assert.deepEqual(results.map(r => r.code).sort(), [200, 201]);
  assert.equal(db.rows.length, 1);
  assert.equal(results[0].body.prediction.id, results[1].body.prediction.id);
});
