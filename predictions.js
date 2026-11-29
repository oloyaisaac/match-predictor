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

function isSettled(row) {
  return !!row && Number.isInteger(Number(row.homeScore)) && row.homeScore !== null
    && Number.isInteger(Number(row.awayScore)) && row.awayScore !== null;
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

function probabilityOf(row, key) {
  const value = row?.probabilities?.[key];
  return Number.isFinite(Number(value)) ? Number(value) : null;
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

const api = { MARKETS, percent1, isSettled, settles, hits, groupHistory, history, picks, summary };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Predictions = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
