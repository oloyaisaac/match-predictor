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
const RATE = { max: 30, windowMs: 10 * 60 * 1000 };   // one lookup can cost 3 upstream requests

const cache = new Map();               // url -> { at, body }

// ---- Rate limiting ---------------------------------------------------------
// On Vercel with Supabase configured, the shared database limiter is used and failures are
// closed (503), like the other endpoints. Otherwise a per-process fixed window slows abuse —
// it is a development-grade boundary, not a production one.
const hits = new Map();
function localLimit(req, now = Date.now()) {
  const ip = String(req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || 'unknown').split(',')[0].trim().slice(0, 64);
  const recent = (hits.get(ip) || []).filter(t => now - t < RATE.windowMs);
  if (recent.length >= RATE.max) { hits.set(ip, recent); return Math.ceil((RATE.windowMs - (now - recent[0])) / 1000); }
  recent.push(now); hits.set(ip, recent);
  if (hits.size > 1000) for (const [k, v] of hits) if (!v.some(t => now - t < RATE.windowMs)) hits.delete(k);
  return 0;
}
async function limitRequest(req, env, fetchImpl) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const hasDb = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) && key.length >= 20;
  if (env.VERCEL && hasDb) {
    try { return { wait: await sharedLimit('footystats', req, env, fetchImpl) }; }
    catch { return { unavailable: true }; }
  }
  return { wait: localLimit(req) };
}

// ---- Reading names ---------------------------------------------------------
// Fixture lists and the page only agree approximately: accents, "FC"/"CF" suffixes and
// punctuation all differ between the two, so names are reduced to their words before matching.
const Predictor = require('../predictor.js');
const { sharedLimit } = require('../lib/rate-limit.js');
const { normaliseName, teamsMatch: sameTeam } = Predictor;



// The fixture list for a day, in either order, and never a different pair of clubs.
// findMatches returns every fixture that could match — the exact orientation first, the
// reversed one only when no exact match exists — so the handler can refuse when the names
// are ambiguous ("Mantova" matching "Mantova" and "Mantova Calcio" on the same day would
// otherwise fill the card with whichever came first). findMatch keeps the old first-match
// semantics for callers that have already narrowed the list.
function findMatches(matches, home, away) {
  const list = Array.isArray(matches) ? matches : [];
  const straight = list.filter(match => sameTeam(match.home_name, home) && sameTeam(match.away_name, away));
  if (straight.length) return straight;
  return list.filter(match => sameTeam(match.home_name, away) && sameTeam(match.away_name, home));
}

function findMatch(matches, home, away) {
  return findMatches(matches, home, away)[0] || null;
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
  // Last resort: a renamed average field is accepted, but never one that contradicts the
  // venue that was asked for — an "away" average must not fill the home side's box.
  const forbidden = side === 'home' ? /away|visited/i : side === 'away' ? /home|visited/i : null;
  for (const field of Object.keys(stats)) {
    if (!/xg_for/i.test(field) || !/avg/i.test(field)) continue;
    if (forbidden && forbidden.test(field)) continue;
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
  const env = Object.assign({}, process.env, req.env || {});
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, { ok: false, error: 'method_not_allowed', message: 'Use GET.' });
  }
  const apiKey = String(env[KEY_ENV] || '').trim();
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
  const limit = await limitRequest(req, env, fetchImpl);
  if (limit.unavailable) {
    return send(res, 503, { ok: false, error: 'rate_limit_unavailable', message: 'Rate limiting is unavailable. Please try again later.' });
  }
  if (limit.wait) {
    res.setHeader?.('Retry-After', String(limit.wait));
    return send(res, 429, { ok: false, error: 'rate_limited', message: 'Too many lookups. Please wait a minute.' });
  }

  try {
    const day = await getJson(`${BASE}/todays-matches?key=${encodeURIComponent(apiKey)}&date=${date}`, fetchImpl);
    const list = Array.isArray(day && day.data) ? day.data : [];
    const candidates = findMatches(list, home, away);
    if (!candidates.length) {
      return send(res, 404, {
        ok: false, error: 'match_not_found',
        message: `FootyStats has no fixture on ${date} matching ${home} v ${away}.`,
        fixturesOnThatDate: list.length
      });
    }
    if (candidates.length > 1) {
      // Ambiguous names: filling the card with whichever fixture came first would be a guess,
      // and a wrong fixture is worse than no answer. Both candidates are reported so the
      // visitor can pick a date (or fixture) that only matches one.
      return send(res, 409, {
        ok: false, error: 'ambiguous_match',
        message: `More than one fixture on ${date} matches ${home} v ${away}, so nothing was filled. Check the fixture list and try a date (or exact fixture) that matches only one.`,
        matches: candidates.map(m => ({ home: m.home_name, away: m.away_name }))
      });
    }
    const match = candidates[0];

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
module.exports.helpers = { normaliseName, sameTeam, findMatch, findMatches, pickXg, pickSample, xgFieldsSeen, CONFIG_HELP, BASE };
module.exports._reset = () => hits.clear();
