const { test } = require('node:test');
const assert = require('node:assert/strict');
const endpoint = require('../api/footystats.js');

const { normaliseName, sameTeam, findMatch, pickXg, pickSample } = endpoint.helpers;

// A tiny req/res pair, so the handler can be exercised without a server.
async function call(url, options) {
  const opts = options || {};
  const req = { method: opts.method || 'GET', url, env: opts.env || {}, fetchImpl: opts.fetchImpl };
  let status = 0, body = '';
  const res = {
    setHeader() {},
    end(chunk) { body += chunk === undefined ? '' : chunk; },
    set statusCode(value) { status = value; },
    get statusCode() { return status; }
  };
  await endpoint(req, res);
  return { status, json: JSON.parse(body) };
}

// FootyStats' shapes, as documented: the day's fixtures, then last-5/6/10 per team.
function fixtureList() {
  return {
    success: true,
    data: [
      { homeID: 1, awayID: 2, home_name: 'Palermo', away_name: 'Mantova', status: 'incomplete' },
      { homeID: 59, awayID: 108, home_name: 'Mantova', away_name: 'Palermo', competition_name: 'Serie B', status: 'incomplete' }
    ]
  };
}

function lastX(teamId) {
  return {
    success: true,
    data: [
      { last_x_match_num: 10, stats: { xg_for_avg_overall: 1.01, xg_for_avg_home: 1.05 } },
      { last_x_match_num: 5, stats: { xg_for_avg_overall: 1.55, xg_for_avg_home: 1.60 } },
      { last_x_match_num: 6, stats: { xg_for_avg_overall: Number(teamId) === 59 ? 1.42 : 1.18, xg_for_avg_home: 1.61, xg_for_avg_away: 1.09 } }
    ]
  };
}

test('team names from a fixture list and from the page are matched despite accents and suffixes', () => {
  assert.equal(normaliseName('Mantova'), 'mantova');
  assert.equal(normaliseName('Atlético Madrid'), 'atletico madrid');
  assert.equal(normaliseName('H.Be\'er Sheva FC'), 'h be er sheva');
  assert.equal(sameTeam('Brighton & Hove Albion', 'Brighton and Hove Albion'), true);
  assert.equal(sameTeam('Levante', 'Levante UD'), true, 'the short name sits inside the long one');
  assert.equal(sameTeam('H.Be\'er Sheva', 'Hapoel Be\'er Sheva'), true);
  // Sharing a city is not sharing a club: a wrong fixture would fill the card with someone
  // else's xG, so these must stay apart.
  assert.equal(sameTeam('Manchester United', 'Manchester City'), false);
  assert.equal(sameTeam('Real Madrid', 'Atletico Madrid'), false);
  assert.equal(sameTeam('Borussia Monchengladbach', 'Borussia Dortmund'), false);
  assert.equal(sameTeam('', 'Palermo'), false);

  const list = fixtureList().data;
  assert.equal(findMatch(list, 'Mantova', 'Palermo').homeID, 59, 'the right way round');
  assert.equal(findMatch(list, 'Manchester United', 'Chelsea'), null);
  // The first fixture is the reverse pair; asking for it the wrong way round still finds it.
  assert.equal(findMatch(list, 'Palermo', 'Mantova').homeID, 1);
});

test('xG is read from the per-match average, venue split first, and never from a season total', () => {
  const stats = { xg_for_overall: 21, xg_for_avg_overall: 1.42, xg_for_avg_home: 1.61, xg_for_avg_away: 1.09 };
  assert.deepEqual(pickXg(stats, 'home'), { xg: 1.61, field: 'xg_for_avg_home' });
  assert.deepEqual(pickXg(stats, 'away'), { xg: 1.09, field: 'xg_for_avg_away' });
  assert.deepEqual(pickXg(stats, null), { xg: 1.42, field: 'xg_for_avg_overall' });
  // No home split yet: fall back to the overall average rather than leaving the box empty.
  assert.deepEqual(pickXg({ xg_for_avg_overall: 1.2 }, 'home'), { xg: 1.2, field: 'xg_for_avg_overall' });
  // A renamed average field is still recognised.
  assert.equal(pickXg({ xg_for_avg: 0.9 }, null).xg, 0.9);
  assert.equal(pickXg({ xg_for_avg_overall: 0 }, null), null, 'zero is not a usable xG');
  assert.equal(pickXg({}, null), null);
  assert.equal(pickXg(null, null), null);
});

test('the last-6 row is chosen, and the nearest sample stands in when there is no 6', () => {
  assert.equal(pickSample(lastX(59).data, 6).last_x_match_num, 6);
  assert.equal(pickSample([{ last_x_match_num: 10, stats: {} }, { last_x_match_num: 5, stats: {} }], 6).last_x_match_num, 5);
  assert.equal(pickSample([], 6), null);
  assert.equal(pickSample(null, 6), null);
});

test('with no key the endpoint says what to do instead of failing obscurely', async () => {
  const result = await call('/api/footystats?home=Mantova&away=Palermo', { env: {} });
  assert.equal(result.status, 503);
  assert.equal(result.json.error, 'no_key');
  assert.match(result.json.message, /FOOTYSTATS_API_KEY/);
});

test('the endpoint rejects a request with no teams or an impossible date', async () => {
  const env = { FOOTYSTATS_API_KEY: 'test-key' };
  const noTeams = await call('/api/footystats', { env });
  assert.equal(noTeams.status, 400);
  assert.equal(noTeams.json.error, 'missing_teams');

  const badDate = await call('/api/footystats?home=Mantova&away=Palermo&date=13-12-2025', { env });
  assert.equal(badDate.status, 400);
  assert.equal(badDate.json.error, 'bad_date');
});

test('a live lookup fills xG for both teams and names what it could not fill', async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    const body = url.includes('/todays-matches') ? fixtureList() : lastX(new URL(url).searchParams.get('team_id'));
    return { ok: true, status: 200, json: async () => body };
  };
  const result = await call('/api/footystats?home=Mantova&away=Palermo&date=2025-11-20', {
    env: { FOOTYSTATS_API_KEY: 'test-key' }, fetchImpl
  });
  assert.equal(result.status, 200, JSON.stringify(result.json));
  assert.equal(result.json.ok, true);
  assert.equal(result.json.match.league, 'Serie B');
  assert.deepEqual(result.json.inputs, { h_xg: 1.42, a_xg: 1.18 });
  assert.equal(result.json.sample, 6);
  assert.deepEqual(result.json.missing, ['xgot', 'xa', 'gp', 'dw'], 'the other four are never invented');
  assert.deepEqual(result.json.fields, { h_xg: 'xg_for_avg_overall', a_xg: 'xg_for_avg_overall' });
  assert.equal(seen.length, 3, 'one fixture call and one per team');
  assert.ok(result.json.xgFieldsSeen.includes('xg_for_avg_overall'), 'the raw field names are reported');
});

test('venue mode asks for the home and away splits', async () => {
  const fetchImpl = async (url) => {
    const body = url.includes('/todays-matches') ? fixtureList() : lastX(new URL(url).searchParams.get('team_id'));
    return { ok: true, status: 200, json: async () => body };
  };
  const result = await call('/api/footystats?home=Mantova&away=Palermo&date=2025-11-21&venue=split', {
    env: { FOOTYSTATS_API_KEY: 'test-key' }, fetchImpl
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.json.fields, { h_xg: 'xg_for_avg_home', a_xg: 'xg_for_avg_away' });
});

test('a fixture that is not there, and an API that is down, are different answers', async () => {
  const env = { FOOTYSTATS_API_KEY: 'test-key' };
  const missing = await call('/api/footystats?home=Arsenal&away=Chelsea&date=2025-11-22', {
    env, fetchImpl: async () => ({ ok: true, status: 200, json: async () => fixtureList() })
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error, 'match_not_found');
  assert.match(missing.json.message, /2025-11-22/);

  const down = await call('/api/footystats?home=Mantova&away=Palermo&date=2025-11-23', {
    env, fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) })
  });
  assert.equal(down.status, 502);
  assert.equal(down.json.error, 'upstream');
});

test('repeated lookups are cached, so the hourly request limit is not burned', async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    const body = url.includes('/todays-matches') ? fixtureList() : lastX(new URL(url).searchParams.get('team_id'));
    return { ok: true, status: 200, json: async () => body };
  };
  const options = { env: { FOOTYSTATS_API_KEY: 'test-key' }, fetchImpl };
  const first = await call('/api/footystats?home=Mantova&away=Palermo&date=2025-11-24', options);
  const afterFirst = calls;
  const second = await call('/api/footystats?home=Mantova&away=Palermo&date=2025-11-24', options);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(calls, afterFirst, 'the second identical lookup made no new requests');
  assert.deepEqual(second.json.inputs, first.json.inputs);
});

test('ambiguous fixture names are refused instead of filling whichever came first', async () => {
  const { findMatches } = endpoint.helpers;
  const list = [
    { homeID: 1, awayID: 2, home_name: 'Mantova', away_name: 'Palermo' },
    { homeID: 3, awayID: 4, home_name: 'Mantova Calcio', away_name: 'Palermo FC' }
  ];
  assert.equal(findMatches(list, 'Mantova', 'Palermo').length, 2, 'both fixtures claim the short names');
  const fetchImpl = async (url) => ({
    ok: true, status: 200,
    json: async () => (url.includes('/todays-matches') ? { success: true, data: list } : { success: true, data: [] })
  });
  const result = await call('/api/footystats?home=Mantova&away=Palermo&date=2025-11-25', {
    env: { FOOTYSTATS_API_KEY: 'test-key' }, fetchImpl
  });
  assert.equal(result.status, 409);
  assert.equal(result.json.error, 'ambiguous_match');
  assert.deepEqual(result.json.matches, [
    { home: 'Mantova', away: 'Palermo' }, { home: 'Mantova Calcio', away: 'Palermo FC' }
  ]);
  assert.ok(!('inputs' in result.json), 'no xG is filled when the fixture is a guess');
  // Fuller names do not disambiguate under the substring rule ("Mantova" still claims
  // "Mantova Calcio") — refusing is the only safe answer, which is the point.
  assert.equal(findMatches(list, 'Mantova Calcio', 'Palermo FC').length, 2);
  // A day with a single candidate still resolves exactly.
  assert.equal(findMatches(list.slice(0, 1), 'Mantova', 'Palermo').length, 1);
});

test('a renamed xG field cannot contradict the venue that was asked for', () => {
  assert.equal(pickXg({ xg_for_avg_away: 1.4 }, 'home'), null, 'an away average never fills the home side');
  assert.equal(pickXg({ xg_for_avg_home: 1.4 }, 'away'), null, 'a home average never fills the away side');
  assert.deepEqual(pickXg({ xg_for_avg_renamed: 1.4 }, 'home'), { xg: 1.4, field: 'xg_for_avg_renamed' },
    'a renamed average without a venue marker is still accepted');
  assert.equal(pickXg({ xg_for_avg_visited: 1.4 }, 'home'), null);
});
