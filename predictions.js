(function (root) {
'use strict';
// Market definitions and result maths shared by the page and the API.
//
// A saved prediction only becomes useful once the real score is known: each market then
// resolves to a hit or a miss. The page groups settled predictions by their percentage, so
// "Over 2.5 was 80.5% last time and lost" can be read straight off the numbers in front of you.

// The row key on the API, the database column, the label the page shows, and the group used
// in the accuracy summary.
const MARKETS = [
  { key: 'home',       column: 'p_home',    label: 'Home win',              group: '1X2' },
  { key: 'draw',       column: 'p_draw',    label: 'Draw',                  group: '1X2' },
  { key: 'away',       column: 'p_away',    label: 'Away win',              group: '1X2' },
  { key: 'homeOrDraw', column: 'p_1x',      label: '1X (home or draw)',     group: 'Double chance' },
  { key: 'awayOrDraw', column: 'p_x2',      label: 'X2 (away or draw)',     group: 'Double chance' },
  { key: 'noDraw',     column: 'p_12',      label: '12 (no draw)',          group: 'Double chance' },
  { key: 'over25',     column: 'p_over25',  label: 'Over 2.5 goals',        group: 'Goals' },
  { key: 'under25',    column: 'p_under25', label: 'Under 2.5 goals',       group: 'Goals' },
  { key: 'btts',       column: 'p_btts',    label: 'Both teams to score',   group: 'Goals' }
];

// The percentage exactly as the page prints it, so "the same percentage" always means the
// number the visitor read on screen.
function percent1(probability) { return Number((Number(probability) * 100).toFixed(1)); }

// The real score, from a public row (homeScore) or a raw database row (home_score).
function scoreOf(row) {
  const home = row?.homeScore ?? row?.home_score;
  const away = row?.awayScore ?? row?.away_score;
  return {
    home: home === null || home === undefined || home === '' ? null : Number(home),
    away: away === null || away === undefined || away === '' ? null : Number(away)
  };
}

function isSettled(row) {
  const { home, away } = scoreOf(row);
  return home !== null && Number.isInteger(home) && away !== null && Number.isInteger(away);
}

// Did this market come in, given the final score?
function settles(key, homeScore, awayScore) {
  const home = Number(homeScore), away = Number(awayScore);
  if (!Number.isFinite(home) || !Number.isFinite(away)) return false;
  switch (key) {
    case 'home': return home > away;
    case 'draw': return home === away;
    case 'away': return away > home;
    case 'homeOrDraw': return home >= away;
    case 'awayOrDraw': return away >= home;
    case 'noDraw': return home !== away;
    case 'over25': return home + away >= 3;
    case 'under25': return home + away <= 2;
    case 'btts': return home > 0 && away > 0;
    default: return false;
  }
}

// Every market's outcome for one settled row, keyed like MARKETS.
function hits(row) {
  const result = {};
  for (const market of MARKETS) result[market.key] = settles(market.key, row.homeScore, row.awayScore);
  return result;
}

// The stored percentage for a market. Public rows carry `probabilities`, raw database rows
// carry one column per market, and both are in percent — so the value is returned untouched
// and the unit is settled later, by fractionOf().
function probabilityOf(row, key) {
  if (!row) return null;
  const market = MARKETS.find(m => m.key === key);
  const raw = row.probabilities?.[key] !== undefined && row.probabilities?.[key] !== null
    ? row.probabilities[key]
    : market ? row[market.column] : undefined;
  if (raw === undefined || raw === null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

// For every market: the settled predictions whose stored percentage equals the given
// percentage. `percentages` is already in percent (80.5), as stored for a saved match.
function groupHistory(rows, percentages, minimum) {
  const min = Number.isInteger(minimum) && minimum > 0 ? minimum : 3;
  const settled = (rows || []).filter(isSettled);
  return MARKETS.map(market => {
    const value = Number(percentages ? percentages[market.key] : NaN);
    const matches = settled
      .filter(row => probabilityOf(row, market.key) === value)
      .map(row => ({
        id: row.id,
        createdAt: row.createdAt || null,
        homeTeam: row.homeTeam,
        awayTeam: row.awayTeam,
        matchDate: row.matchDate,
        homeScore: Number(row.homeScore),
        awayScore: Number(row.awayScore),
        hit: settles(market.key, row.homeScore, row.awayScore)
      }))
      // Newest first, so the page can name the most recent match that had this percentage,
      // whatever order the list arrived in.
      .sort((a, b) => Number(b.id) - Number(a.id));
    const hitCount = matches.filter(m => m.hit).length;
    return {
      key: market.key,
      label: market.label,
      group: market.group,
      value,
      matches,
      total: matches.length,
      hits: hitCount,
      misses: matches.length - hitCount,
      enough: matches.length >= min,
      minimum: min,
      rate: matches.length ? hitCount / matches.length : null
    };
  });
}

// Same thing for a prediction being calculated right now, whose probabilities are fractions.
function history(rows, current, minimum) {
  const percentages = {};
  for (const market of MARKETS) percentages[market.key] = percent1(current ? current[market.key] : NaN);
  return groupHistory(rows, percentages, minimum);
}

// ---- Calibration: the model's own saved results, turned into a correction ---------------
//
// The saved history is the only honest scorecard the model has. Ninety-odd settled matches
// already showed one clear bias: both-teams-to-score was quoted about six points too high.
// Each free-standing market gets a single logit intercept, fitted to the settled rows and
// shrunk toward zero, so a small sample cannot swing the model around and the correction
// fades in as the history grows.
//
// The 1X2 group is deliberately not calibrated: home, draw and away must add to 100%, and
// exactly one of them happens, so the three cannot be biased as a set — only tilted, which
// is what the home/away factors in the model handle.
const CALIBRATION_GROUPS = [
  { key: 'goals', label: 'Over / under 2.5 goals', markets: ['over25'] },
  { key: 'btts', label: 'Both teams to score', markets: ['btts'] }
];
const CALIBRATION_MIN = 30;    // settled markets needed before a market is touched at all
const CALIBRATION_PRIOR = 200; // pseudo-matches pulling a correction back toward zero
const CALIBRATION_MAX = 0.6;   // never move a price by more than ~10 points at 50%

const logit = p => Math.log(p / (1 - p));
const expit = x => 1 / (1 + Math.exp(-x));
const squash = (p, lo, hi) => Math.min(hi, Math.max(lo, p));

// Rows passed to history and calibration always store percentages, including values <= 1.
// Fresh model probabilities are fractions and must not be passed as saved rows.
function fractionOf(row, key) {
  const value = probabilityOf(row, key);
  if (value === null) return null;
  return value / 100;
}

// Fit one correction per free-standing market from settled rows.
// Accepts public rows ({ probabilities, homeScore }) and raw database rows ({ p_btts, home_score }).
function fitCalibration(rows) {
  const settled = (rows || []).filter(isSettled);
  const groups = {};
  for (const group of CALIBRATION_GROUPS) {
    const pairs = [];
    for (const row of settled) {
      for (const key of group.markets) {
        const p = fractionOf(row, key);
        if (p === null) continue;
        const score = scoreOf(row);
        pairs.push({ p, hit: settles(key, score.home, score.away) ? 1 : 0 });
      }
    }
    const n = pairs.length;
    const said = n ? pairs.reduce((sum, pair) => sum + pair.p, 0) / n : null;
    const did = n ? pairs.reduce((sum, pair) => sum + pair.hit, 0) / n : null;
    let delta = 0;
    if (n >= CALIBRATION_MIN && said !== null) {
      // The logit shift that makes the average stated probability equal the share of them
      // that actually happened. Monotone in delta, so a bisection is exact enough.
      let lo = -4, hi = 4;
      for (let step = 0; step < 60; step++) {
        const mid = (lo + hi) / 2;
        const mean = pairs.reduce((sum, pair) => sum + expit(logit(squash(pair.p, 0.002, 0.998)) + mid), 0) / n;
        if (mean < did) lo = mid; else hi = mid;
      }
      const fitted = (lo + hi) / 2;
      delta = squash(fitted * (n / (n + CALIBRATION_PRIOR)), -CALIBRATION_MAX, CALIBRATION_MAX);
    }
    groups[group.key] = { key: group.key, label: group.label, markets: group.markets, n, said, did, delta };
  }
  return { settled: settled.length, minimum: CALIBRATION_MIN, groups };
}

// How many percentage points a fitted correction is worth at a 50/50 price.
function deltaPoints(delta) {
  return (expit(Number(delta) || 0) - 0.5) * 100;
}

// Apply the fitted corrections to a live prediction. Identities are preserved: 1X + X2 + 12
// still add to 2 and over + under still add to 1, so the page never contradicts itself.
function calibrated(probabilities, calibration) {
  const given = probabilities || {};
  const delta = key => Number(calibration?.groups?.[key]?.delta) || 0;
  // A zero delta must not touch the number at all: the squash/logit/expit round-trip would
  // otherwise pull anything outside [0.2%, 99.8%] slightly inward even with no correction.
  const move = (value, shift) => {
    const v = Number(value);
    if (!Number.isFinite(v)) return 0;
    if (!shift) return v;
    return expit(logit(squash(v, 0.002, 0.998)) + shift);
  };

  const over25 = move(given.over25, delta('goals'));
  const btts = move(given.btts, delta('btts'));
  return {
    ...given,
    over25,
    under25: 1 - over25,
    btts
  };
}

// The report card the page shows: every market, what the model said, what actually happened.
function reportCard(rows) {
  const settled = (rows || []).filter(isSettled);
  return MARKETS.map(market => {
    let n = 0, said = 0, did = 0;
    for (const row of settled) {
      const p = fractionOf(row, market.key);
      if (p === null) continue;
      const score = scoreOf(row);
      n += 1;
      said += p;
      if (settles(market.key, score.home, score.away)) did += 1;
    }
    return {
      key: market.key,
      label: market.label,
      group: market.group,
      n,
      said: n ? said / n : null,
      did: n ? did / n : null,
      gap: n ? (did - said) / n : null
    };
  }).filter(row => row.n > 0);
}

// Every settled match, bucketed by the percentage it was quoted at, for one market. The page
// uses this to answer "what has a price like today's actually been worth?" — a 55% that has
// come in 43% of the time is worth knowing before you act on it.
function bands(rows, key, width, minimum) {
  const size = Number.isFinite(width) && width > 0 ? width : 5;
  const need = Number.isInteger(minimum) && minimum > 0 ? minimum : 3;
  const settled = (rows || []).filter(isSettled);
  const buckets = new Map();
  for (const row of settled) {
    const probability = fractionOf(row, key);
    if (probability === null) continue;
    const score = scoreOf(row);
    const low = Math.floor((probability * 100) / size) * size;
    const bucket = buckets.get(low) || { low, high: low + size, n: 0, hits: 0, said: 0 };
    bucket.n += 1;
    bucket.said += probability;
    if (settles(key, score.home, score.away)) bucket.hits += 1;
    buckets.set(low, bucket);
  }
  return [...buckets.values()]
    .map(bucket => ({
      low: bucket.low,
      high: bucket.high,
      n: bucket.n,
      said: bucket.said / bucket.n,
      did: bucket.hits / bucket.n,
      enough: bucket.n >= need,
      minimum: need
    }))
    .sort((a, b) => a.low - b.low);
}

// The band a live percentage falls into.
function bandFor(rows, key, probability, width, minimum) {
  const percent = Number(probability) * 100;
  if (!Number.isFinite(percent)) return null;
  return bands(rows, key, width, minimum).find(band => percent >= band.low && percent < band.high) || null;
}

// The model's own pick in each market group, as the page presents them.
function picks(row) {
  const p = key => probabilityOf(row, key);
  const best = ['home', 'draw', 'away'].reduce((a, k) => (p(k) > p(a) ? k : a), 'home');
  return {
    '1X2': best,
    goals: p('over25') >= p('under25') ? 'over25' : 'under25',
    btts: p('btts') >= 50
  };
}

// "What went right and what went wrong": the model's pick in each group, scored against the
// real score, over every settled prediction.
function summary(rows) {
  const settled = (rows || []).filter(isSettled);
  const groups = [
    { label: '1X2 winner', correct: 0, total: 0 },
    { label: 'Over/Under 2.5', correct: 0, total: 0 },
    { label: 'Both teams to score', correct: 0, total: 0 }
  ];
  for (const row of settled) {
    const pick = picks(row);
    groups[0].total += 1; if (settles(pick['1X2'], row.homeScore, row.awayScore)) groups[0].correct += 1;
    groups[1].total += 1; if (settles(pick.goals, row.homeScore, row.awayScore)) groups[1].correct += 1;
    groups[2].total += 1; if (settles('btts', row.homeScore, row.awayScore) === pick.btts) groups[2].correct += 1;
  }
  return {
    settled: settled.length,
    total: (rows || []).length,
    groups: groups.map(g => ({ ...g, rate: g.total ? g.correct / g.total : null }))
  };
}

const api = {
  MARKETS, CALIBRATION_GROUPS, CALIBRATION_MIN, CALIBRATION_PRIOR, CALIBRATION_MAX,
  percent1, isSettled, scoreOf, settles, hits, groupHistory, history, picks, summary,
  fractionOf, fitCalibration, calibrated, deltaPoints, reportCard, bands, bandFor
};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Predictions = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
