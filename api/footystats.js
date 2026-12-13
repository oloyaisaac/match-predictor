'use strict';
// xG from FootyStats, for the home-page calculator.
//
// GET ?home=Mantova&away=Palermo&date=2025-12-13[&venue=split]
//   -> { ok, match, sample, inputs: { h_xg, a_xg }, fields, missing, xgFieldsSeen }
//
// FootyStats is a real, licensed football API (footystats.org/api) and it covers one of the
// five inputs this model wants: xG per match, from the "last 5 / 6 / 10" endpoint. It does not
// carry xGOT, xA, goals prevented or duels won — those still come from the paste box — so the
// response names them in `missing` rather than pretending otherwise.
//
// The API key lives only in this function's environment (FOOTYSTATS_API_KEY); the browser calls
// this endpoint on the same origin and never sees the key. With no key configured the endpoint
// answers 503 with instructions instead of failing obscurely.
const BASE = 'https://api.football-data-api.com';
const KEY_ENV = 'FOOTYSTATS_API_KEY';
const TTL_MS = 5 * 60 * 1000;          // the free tier allows 180 requests/hour: cache politely
const SAMPLE = 6;                       // the model's shrinkage prior is expressed in matches
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CONFIG_HELP = 'FootyStats is not switched on yet. Add FOOTYSTATS_API_KEY to the Vercel '
  + 'project (Settings > Environment Variables) and redeploy.';

const cache = new Map();               // url -> { at, body }

// ---- Reading names ---------------------------------------------------------
// Fixture lists and the page only agree approximately: accents, "FC"/"CF" suffixes and
// punctuation all differ between the two, so names are reduced to their words before matching.
function normaliseName(value) {
  return String(value === null || value === undefined ? '' : value)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(fc|cf|sc|ac|afc|club|calcio|ss|us|as|sv|fk|bk|if)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Same club written two ways. Strict on purpose: "Mantova" v "Mantova Calcio" and
// "H.Be'er Sheva" v "Hapoel Be'er Sheva" should pair, while "Manchester United" v
// "Manchester City" and "Real Madrid" v "Atletico Madrid" must not — a wrong fixture would fill
// the card with another club's xG, which is far worse than a lookup that comes back empty.
const STOPWORDS = new Set(['de', 'of', 'the', 'and', 'do', 'da', 'del', 'los', 'las']);
function sameTeam(a, b) {
  const x = normaliseName(a), y = normaliseName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.includes(y) || y.includes(x)) return true;      // "levante" inside "levante ud"
  const words = x.split(' ').filter(word => word.length >= 2 && !STOPWORDS.has(word));
  const other = y.split(' ').filter(word => word.length >= 2 && !STOPWORDS.has(word));
  const shared = other.filter(word => words.includes(word));
  return shared.length >= 2;                             // two words of a name, not one city
}

// The fixture list for a day, in either order, and never a different pair of clubs.
function findMatch(matches, home, away) {
  const list = Array.isArray(matches) ? matches : [];
  return list.find(match => sameTeam(match.home_name, home) && sameTeam(match.away_name, away))
    || list.find(match => sameTeam(match.home_name, away) && sameTeam(match.away_name, home))
    || null;
}

// ---- Reading xG ------------------------------------------------------------
// FootyStats publishes xg_for_avg_overall / _home / _away (per-match averages) and xg_for_*
// (season totals). Venue mode asks for the venue figure first and falls back to overall, so a
// club with no home/away split yet still fills. Anything else containing both "xg_for" and an
// average is accepted last, in case a field is renamed.
function pickXg(stats, venue) {
  if (!stats || typeof stats !== 'object') return null;
  const side = venue === 'home' || venue === 'away' ? venue : null;
  const order = [];
  if (side) order.push('xg_for_avg_' + side);
  order.push('xg_for_avg_overall');
  if (side) order.push('xg_for_' + side);
  order.push('xg_for_overall');
  for (const field of order) {
    const value = Number(stats[field]);
    if (Number.isFinite(value) && value > 0) return { xg: value, field };
  }
  for (const field of Object.keys(stats)) {
    if (!/xg_for/i.test(field) || !/avg/i.test(field)) continue;
    const value = Number(stats[field]);
    if (Number.isFinite(value) && value > 0) return { xg: value, field };
  }
  return null;
}

function xgFieldsSeen(stats) {
  if (!stats || typeof stats !== 'object') return [];
  return Object.keys(stats).filter(field => /xg/i.test(field)).sort();
}

// The last-x endpoint returns three rows (last 5, 6, 10). Take the sample the model asks for,
// else the nearest one, so a club with a short season still resolves.
function pickSample(rows, wanted) {
  const list = Array.isArray(rows) ? rows.filter(row => row && row.stats) : [];
  if (!list.length) return null;
  const target = Number.isInteger(wanted) ? wanted : SAMPLE;
  return list.slice().sort((a, b) => Math.abs((a.last_x_match_num || 0) - target)
    - Math.abs((b.last_x_match_num || 0) - target))[0];
}

// ---- Transport -------------------------------------------------------------
async function getJson(url, fetchImpl) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.body;
  const response = await fetchImpl(url, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error('FootyStats answered ' + response.status);
  const body = await response.json();
  if (body && body.success === false) throw new Error('FootyStats refused the request');
  cache.set(url, { at: Date.now(), body });
  if (cache.size > 40) cache.delete(cache.keys().next().value);
  return body;
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(payload));
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

async function handler(req, res) {
  const fetchImpl = req.fetchImpl || globalThis.fetch;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, { ok: false, error: 'method_not_allowed', message: 'Use GET.' });
  }
  const apiKey = String((req.env && req.env[KEY_ENV]) || process.env[KEY_ENV] || '').trim();
  const url = new URL(req.url || '/api/footystats', 'http://localhost');
  const home = String(url.searchParams.get('home') || '').trim();
  const away = String(url.searchParams.get('away') || '').trim();
  const date = String(url.searchParams.get('date') || '').trim() || today();
  const venue = String(url.searchParams.get('venue') || '').trim().toLowerCase();

  if (!apiKey) return send(res, 503, { ok: false, error: 'no_key', message: CONFIG_HELP });
  if (!home || !away) {
    return send(res, 400, { ok: false, error: 'missing_teams', message: 'Give both team names: ?home=...&away=...' });
  }
  if (!DATE.test(date)) {
    return send(res, 400, { ok: false, error: 'bad_date', message: 'The date must look like 2025-12-13.' });
  }

  try {
    const day = await getJson(`${BASE}/todays-matches?key=${encodeURIComponent(apiKey)}&date=${date}`, fetchImpl);
    const list = Array.isArray(day && day.data) ? day.data : [];
    const match = findMatch(list, home, away);
    if (!match) {
      return send(res, 404, {
        ok: false, error: 'match_not_found',
        message: `FootyStats has no fixture on ${date} matching ${home} v ${away}.`,
        fixturesOnThatDate: list.length
      });
    }

    const [homeRows, awayRows] = await Promise.all([
      getJson(`${BASE}/lastx?key=${encodeURIComponent(apiKey)}&team_id=${encodeURIComponent(match.homeID)}`, fetchImpl),
      getJson(`${BASE}/lastx?key=${encodeURIComponent(apiKey)}&team_id=${encodeURIComponent(match.awayID)}`, fetchImpl)
    ]);
    const homePick = pickSample(homeRows && homeRows.data, SAMPLE);
    const awayPick = pickSample(awayRows && awayRows.data, SAMPLE);
    const homeXg = pickXg(homePick && homePick.stats, venue === 'split' ? 'home' : null);
    const awayXg = pickXg(awayPick && awayPick.stats, venue === 'split' ? 'away' : null);

    const inputs = {};
    const fields = {};
    if (homeXg) { inputs.h_xg = Number(homeXg.xg.toFixed(2)); fields.h_xg = homeXg.field; }
    if (awayXg) { inputs.a_xg = Number(awayXg.xg.toFixed(2)); fields.a_xg = awayXg.field; }

    return send(res, 200, {
      ok: true,
      match: {
        home: match.home_name, away: match.away_name, date,
        league: match.competition_name || match.league_name || null,
        status: match.status || null
      },
      sample: (homePick && homePick.last_x_match_num) || (awayPick && awayPick.last_x_match_num) || null,
      inputs,
      fields,
      missing: ['xgot', 'xa', 'gp', 'dw'],
      xgFieldsSeen: xgFieldsSeen(homePick && homePick.stats)
    });
  } catch (error) {
    return send(res, 502, { ok: false, error: 'upstream', message: String((error && error.message) || error) });
  }
}

module.exports = handler;
module.exports.helpers = { normaliseName, sameTeam, findMatch, pickXg, pickSample, xgFieldsSeen, CONFIG_HELP, BASE };
