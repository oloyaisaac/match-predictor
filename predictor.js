(function (root) {
'use strict';
// The home-page football model, in one place.
//
// index.html uses this to draw the prediction and api/predictions.js uses it to recompute
// the same numbers before a prediction is stored, so a saved row can never disagree with
// what the visitor saw on screen. No DOM access here: inputs in, numbers out.
//
// The model is explained in README.md and in the "How the model thinks" panel on the page.

// Home advantage, measured rather than guessed: across ~240,000 matches home sides average
// 1.50 goals and away sides 1.14 against a per-team average of 1.32, so ~1.14x and ~0.86x.
// The two factors average to exactly 1, so a league of average teams still scores the league
// total that was typed in — the old 1.12/0.95 pair inflated every match by 3.5%.
const HOME_BOOST = 1.14;
const AWAY_DROP = 0.86;
const SHRINK_K = 8;        // Bayesian prior weight, in "matches" (~xG stabilisation horizon)
const DEF_RANGE = 0.15;    // a defence moves the opponent's rate by at most +/-15%
const DUEL_WEIGHT = 0.15;  // duels won is a volume stat, so it barely moves the defensive index
const XG_W = 0.55;         // attack blend: mostly xG ...
const XGOT_W = 0.25;       // ... less xGOT, which is part finishing and part noise ...
const XA_W = 0.20;         // ... and a little creativity
// Dixon-Coles low-score correction. Independent Poisson under-prices 0-0 and 1-1 by 1-3
// points, which is exactly the draw market. The textbook European value is -0.10; measured
// against 101,518 priced matches (scripts/backtest-odds.js, section 6) it reads draws ~1.4 points
// too high, and -0.04 is better on both halves of the sample, in 18 of 22 divisions, and on every
// scoring rule tested: draw Brier 0.1968/0.1929 against 0.1970/0.1933, log loss 1.0514/1.0616
// against 1.0517/1.0627. The four divisions where -0.04 loses are the genuine grinds (Italy's
// Serie B, France's Ligue 2, Spain's Segunda, Serie A) — those still read draws low even at -0.10,
// and a league-aware rho would need far more evidence than this sample gives it.
const DC_RHO = -0.04;

// Every input the model reads, with the accepted range. The page and the API both use this
// list, so they accept and reject exactly the same numbers.
const FIELDS = [
  ['h_xg', 0, 10], ['h_xgot', 0, 10], ['h_xa', 0, 10], ['h_gp', -50, 50], ['h_dw', 0, 200],
  ['a_xg', 0, 10], ['a_xgot', 0, 10], ['a_xa', 0, 10], ['a_gp', -50, 50], ['a_dw', 0, 200],
  ['lg_xg', 0, 10], ['lg_xgot', 0, 10], ['lg_xa', 0.01, 10], ['lg_gp', 0.01, 10],
  ['lg_dw', 0.01, 200], ['lg_n', 1, 38]
];

function fieldMessage(id, min, max) {
  return `${id.replace(/_/g, ' ')} must be ${id === 'lg_n' ? 'a whole number ' : ''}between ${min} and ${max}.`;
}

// Returns '' when every input is usable, otherwise the first problem found.
function validate(values) {
  for (const [id, min, max] of FIELDS) {
    const value = values ? values[id] : undefined;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max
      || (id === 'lg_n' && !Number.isInteger(value))) {
      return fieldMessage(id, min, max);
    }
  }
  return '';
}

function poisson(k, lam) { let p = Math.exp(-lam); for (let i = 1; i <= k; i++) p *= lam / i; return p; }

// Bayesian shrinkage: pull a raw small-sample stat toward the league average.
function shrink(raw, avg, n, k) { return (n * raw + k * avg) / (n + k); }

// Signed deviations handle negative goals prevented without a hard cutoff.
// asinh reduces extreme inputs; tanh smoothly limits their impact on predictions.
//
// Goals prevented carries the signal; duels won is a possession/volume stat that showed no
// relationship with goals conceded in the saved history, so it only nudges the index now.
// The whole index is deliberately weak: it moves a team's conceded rate by at most DEF_RANGE.
function defensiveIndex(gpS, dwS, avgGp, avgDw) {
  const gpDeviation = Math.asinh((gpS - avgGp) / Math.max(avgGp, 1));
  const duelDeviation = Math.asinh((dwS - avgDw) / Math.max(avgDw, 1));
  return 1 + DEF_RANGE * Math.tanh((1 - DUEL_WEIGHT) * gpDeviation + DUEL_WEIGHT * duelDeviation);
}

// One blend, used for both a team and the league average it is measured against, so an
// average team scores the league average exactly instead of drifting with the blend weights.
function attackIndex(xg, xgot, xa, leagueXA) {
  return XG_W * xg + XGOT_W * xgot + XA_W * (xa / leagueXA) * xg;
}

// Expected goals from SHRUNK attacking stats and the OPPONENT's defensive index.
// `baseline` is the league average this team is being measured against: for overall stats it
// is the league average itself, and for venue-specific stats it is that average moved to the
// venue (1.14x at home, 0.86x away) — so a team whose numbers already contain its home form
// is not given the home boost a second time.
function lambda(xg, xgot, xa, baseline, oppDef) {
  const base = attackIndex(xg, xgot, xa, baseline.xa);
  const average = attackIndex(baseline.xg, baseline.xgot, baseline.xa, baseline.xa);
  // 1) attack base, scaled so an average attack reproduces its baseline
  let atk = average > 0 ? (baseline.xg * base) / average : baseline.xg;
  // 2) opponent adjustment: strong defense divides your attack, weak defense multiplies it
  atk *= 1 / oppDef;
  return Math.max(0.05, atk);
}

// The five league averages, moved to a venue. Everything except the attacking averages is
// left alone: goals prevented and duels won are goalkeeper/volume numbers, and the defensive
// index compares them with the league rather than with a venue.
function venueBaseline(league, factor) {
  return { xg: league.xg * factor, xgot: league.xgot * factor, xa: league.xa * factor };
}

// Input checks that catch the mistakes which quietly wreck a prediction. They never block a
// calculation — the model still runs — but each one names the field and what looks wrong.
function sanity(values) {
  const problems = [];
  if (validate(values)) return problems;   // unusable numbers are already reported elsewhere
  const v = id => values[id];
  const add = (field, message) => problems.push({ field, message });
  const lgXg = v('lg_xg');
  const lgXa = v('lg_xa');

  if (lgXg > 2.2) add('lg_xg', `League average xG of ${lgXg} is what a whole match produces (both teams), not one team — it is normally 1.1–1.6.`);
  if (lgXg < 0.85) add('lg_xg', `League average xG of ${lgXg} is unusually low — it is normally 1.1–1.6.`);
  if (lgXa > lgXg) add('lg_xa', `League average xA (${lgXa}) is above league average xG (${lgXg}), which almost never happens — the two columns may be swapped.`);
  if (v('lg_gp') > 3) add('lg_gp', `League average goals prevented of ${v('lg_gp')} is high — it is normally around 1.0.`);
  if (v('lg_dw') > 90 || v('lg_dw') < 25) add('lg_dw', `League average duels won of ${v('lg_dw')} is outside the usual 30–70.`);
  if (v('lg_n') < 4) add('lg_n', `Only ${v('lg_n')} matches sampled: the model will lean almost entirely on the league average, so its numbers will barely move.`);

  for (const side of ['h', 'a']) {
    const label = side === 'h' ? 'Home' : 'Away';
    const xg = v(`${side}_xg`), xgot = v(`${side}_xgot`), xa = v(`${side}_xa`);
    if (lgXg > 0 && xg > lgXg * 2.6) {
      add(`${side}_xg`, `${label} xG of ${xg} is ${(xg / lgXg).toFixed(1)}× the league average — is that a season total rather than a per-match figure?`);
    }
    if (xgot > xg * 1.35 && xgot - xg > 0.25) {
      add(`${side}_xgot`, `${label} xGOT (${xgot}) is well above its xG (${xg}). xGOT normally sits just under xG — the two boxes are easy to swap.`);
    }
    if (xg > 0.2 && xa > 0 && xg / xa > 3) {
      add(`${side}_xa`, `${label} xA of ${xa} is very small next to an xG of ${xg}. xA is normally about 70–80% of xG — check the passing view.`);
    }
    if (xa > xg * 1.4 && xa - xg > 0.3) {
      add(`${side}_xa`, `${label} xA (${xa}) is well above its xG (${xg}) — unusual, and often a sign the two were mixed up.`);
    }
    if (v(`${side}_dw`) > 80 || v(`${side}_dw`) < 20) add(`${side}_dw`, `${label} duels won of ${v(`${side}_dw`)} is outside the usual 30–70 per match.`);
    if (Math.abs(v(`${side}_gp`)) > 4) add(`${side}_gp`, `${label} goals prevented of ${v(`${side}_gp`)} is a long way from zero — it is normally between −3 and +3.`);
  }

  if (v('h_gp') === 0 && v('a_gp') === 0) {
    add('h_gp', 'Both goals prevented are 0 — that is the empty box, not a stat. If you could not find it, the model will treat both goalkeepers as exactly average.');
  }
  const stats = ['xg', 'xgot', 'xa', 'gp', 'dw'];
  if (stats.every(stat => Math.abs(v('h_' + stat) - v('a_' + stat)) < 1e-9)) {
    add('h_xg', 'Both teams have identical numbers in all five stats — check you did not copy the same team into both columns.');
  }
  return problems;
}

// Enough of both Poisson tails for accurate win/draw/loss and top scores, with the Dixon-Coles
// correction applied to the four low scorelines and the whole matrix renormalised.
function scoreMatrix(lh, la, rho) {
  const RHO = Number.isFinite(rho) ? rho : DC_RHO;
  const maxLambda = Math.max(lh, la);
  const maxGoals = Math.ceil(maxLambda + 12 * Math.sqrt(maxLambda) + 20);
  const homePoisson = Array.from({ length: maxGoals + 1 }, (_, i) => poisson(i, lh));
  const awayPoisson = Array.from({ length: maxGoals + 1 }, (_, j) => poisson(j, la));
  const tau = (i, j) => {
    if (i === 0 && j === 0) return 1 - lh * la * RHO;
    if (i === 0 && j === 1) return 1 + lh * RHO;
    if (i === 1 && j === 0) return 1 + la * RHO;
    if (i === 1 && j === 1) return 1 - RHO;
    return 1;
  };
  const grid = [];
  let mass = 0;
  for (let i = 0; i <= maxGoals; i++) {
    grid[i] = [];
    for (let j = 0; j <= maxGoals; j++) {
      // At sweep-time rhos (|rho| up to 0.16) with a large lambda a tau factor can go below
      // zero, which would put a negative probability in the matrix. The shipped -0.04 is safe
      // for every lambda the 20-goal cap allows; the clamp keeps the sweep honest anyway.
      const p = Math.max(0, homePoisson[i] * awayPoisson[j] * tau(i, j));
      grid[i][j] = p;
      mass += p;
    }
  }
  for (let i = 0; i <= maxGoals; i++) {
    for (let j = 0; j <= maxGoals; j++) grid[i][j] /= mass;
  }
  return { grid, maxGoals };
}

const LIMIT_MESSAGE = 'These inputs produce more than 20 expected goals for a team. Check the team stats and league averages.';

// The whole prediction. Returns { error } for unusable inputs, otherwise the expected goals,
// the probability of every market the page shows, and the joint score matrix.
// `options.rho` is internal: the page and the API never pass it, and nothing typed by a visitor
// can reach it. It exists so the backtest can sweep the low-score correction against real prices
// instead of guessing at it.
function compute(values, options) {
  const error = validate(values);
  if (error) return { error };
  const v = id => values[id];

  const avg = { xg: v('lg_xg'), xgot: v('lg_xgot'), xa: v('lg_xa'), gp: v('lg_gp'), dw: v('lg_dw') };
  const n = v('lg_n');

  // ---- 1) Shrink every raw input toward the league average ----
  const raw = {
    h: { xg: v('h_xg'), xgot: v('h_xgot'), xa: v('h_xa'), gp: v('h_gp'), dw: v('h_dw') },
    a: { xg: v('a_xg'), xgot: v('a_xgot'), xa: v('a_xa'), gp: v('a_gp'), dw: v('a_dw') }
  };
  // Venue-specific stats are pulled toward what an average team does at that venue, not toward
  // the overall average — otherwise the shrinkage would quietly undo the venue split.
  const split = values.venueSplit === true;
  const prior = {
    h: split ? { xg: avg.xg * HOME_BOOST, xgot: avg.xgot * HOME_BOOST, xa: avg.xa * HOME_BOOST, gp: avg.gp, dw: avg.dw } : avg,
    a: split ? { xg: avg.xg * AWAY_DROP, xgot: avg.xgot * AWAY_DROP, xa: avg.xa * AWAY_DROP, gp: avg.gp, dw: avg.dw } : avg
  };
  const S = { h: {}, a: {} };
  for (const side of ['h', 'a']) {
    for (const stat of ['xg', 'xgot', 'xa', 'gp', 'dw']) {
      S[side][stat] = shrink(raw[side][stat], prior[side][stat], n, SHRINK_K);
    }
  }

  // ---- 2) Defensive index per team (each attack is scored against the other) ----
  const defH = defensiveIndex(S.h.gp, S.h.dw, avg.gp, avg.dw);
  const defA = defensiveIndex(S.a.gp, S.a.dw, avg.gp, avg.dw);

  // ---- 3) Expected goals from corrected inputs ----
  // Two ways in. Overall stats get the measured home/away factors applied here; venue-specific
  // stats (the home team's home games, the away team's away games) already contain that
  // information, so it is folded into the baseline instead of being applied twice.
  const league = { xg: avg.xg, xgot: avg.xgot, xa: avg.xa };
  const homeLine = split ? venueBaseline(league, HOME_BOOST) : league;
  const awayLine = split ? venueBaseline(league, AWAY_DROP) : league;
  const lh = lambda(S.h.xg, S.h.xgot, S.h.xa, homeLine, defA) * (split ? 1 : HOME_BOOST);
  const la = lambda(S.a.xg, S.a.xgot, S.a.xa, awayLine, defH) * (split ? 1 : AWAY_DROP);

  if (!Number.isFinite(lh) || !Number.isFinite(la) || lh > 20 || la > 20) return { error: LIMIT_MESSAGE };

  // The scoreline matrix, and every market read off it.
  const { grid, maxGoals } = scoreMatrix(lh, la, options && options.rho);
  let pH = 0, pD = 0, pA = 0, pO25 = 0, pBTTS = 0;
  for (let i = 0; i <= maxGoals; i++) {
    for (let j = 0; j <= maxGoals; j++) {
      const p = grid[i][j];
      if (i > j) pH += p; else if (i === j) pD += p; else pA += p;
      if (i + j >= 3) pO25 += p;
      if (i > 0 && j > 0) pBTTS += p;
    }
  }
  // Renormalise the three-way split itself, so the bars always add up to exactly 100%.
  const three = pH + pD + pA; pH /= three; pD /= three; pA /= three;

  return {
    error: '',
    lambdaHome: lh,
    lambdaAway: la,
    maxGoals,
    grid,
    dixonColes: DC_RHO,
    venue: split ? 'split' : 'overall',
    probabilities: {
      home: pH, draw: pD, away: pA,
      homeOrDraw: pH + pD, awayOrDraw: pA + pD, noDraw: pH + pA,
      over25: pO25, under25: 1 - pO25, btts: pBTTS
    },
    defensiveIndex: { home: defH, away: defA },
    shrunk: S,
    raw
  };
}

// The most likely scorelines for two expected-goal numbers, using the same matrix (and the same
// low-score correction) as the page. Saved rows keep these, so an old prediction can always show
// the score it was pointing at — and rows saved before the column existed can still be derived
// from their stored expected goals.
function scorelines(lh, la, count) {
  const n = Number.isInteger(count) && count > 0 ? count : 6;
  const home = Number(lh), away = Number(la);
  if (!Number.isFinite(home) || !Number.isFinite(away) || home <= 0 || away <= 0 || home > 20 || away > 20) return [];
  return topScorelines(scoreMatrix(home, away).grid, n)
    .map(spot => ({ home: spot.home, away: spot.away, p: Number(spot.p.toFixed(4)) }));
}

// Top scorelines, most likely first.
function topScorelines(grid, count) {
  const flat = [];
  for (let i = 0; i < grid.length; i++) for (let j = 0; j < grid[i].length; j++) flat.push({ home: i, away: j, p: grid[i][j] });
  flat.sort((x, y) => y.p - x.p);
  return flat.slice(0, count || 6);
}

// ---- Reading a team's stats out of a pasted line -------------------------
// Sofascore publishes no API, so the five numbers are read off the lineups tab and typed in.
// Pasting the row instead of typing each figure is the difference between five trips to a
// dropdown and one copy: this picks the numbers out of whatever text is handed to it.
// xG must not swallow xGOT, hence the lookahead; a European decimal comma is accepted too.
const STAT_PATTERNS = {
  xg: /xG(?!OT|A)\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)/i,
  xgot: /xGOT\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)/i,
  xa: /\bxA\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)/i,
  gp: /goals?\s+prevented\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)/i,
  dw: /duels?\s+won\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)/i
};

// Only the stats the text actually contains are returned, in the model's own key names, so a
// partial paste fills what it can and leaves every other box untouched. First match wins:
// one team at a time, otherwise the first number on the line is the one that counts.
function parseStats(text) {
  const source = text === null || text === undefined ? '' : String(text);
  const found = {};
  for (const key of Object.keys(STAT_PATTERNS)) {
    const match = source.match(STAT_PATTERNS[key]);
    if (!match) continue;
    const value = Number(match[1].replace(',', '.'));
    if (Number.isFinite(value)) found[key] = value;
  }
  return found;
}

// A whole lineups panel pasted at once contains both teams. When the two team names appear in
// the text, cut the block at them and parse each half on its own, so one copy fills both cards.
// Names come from the page itself, so they are escaped before they are used as a pattern, and a
// name that does not appear simply gets nothing back.
function escapePattern(text) { return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function parseStatsForTeams(text, homeName, awayName) {
  const source = text === null || text === undefined ? '' : String(text);
  const blank = { home: {}, away: {} };
  const spots = name => {
    const clean = String(name === null || name === undefined ? '' : name).trim();
    if (!clean) return [];
    const found = [];
    for (const match of source.matchAll(new RegExp(escapePattern(clean), 'gi'))) {
      found.push({ at: match.index, end: match.index + match[0].length });
    }
    return found;
  };
  const home = spots(homeName), away = spots(awayName);
  if (!home.length && !away.length) return blank;      // no names: the caller decides the side
  if (!away.length) return { ...blank, home: parseStats(source.slice(home[0].at)) };
  if (!home.length) return { ...blank, away: parseStats(source.slice(away[0].at)) };
  // Both names appear. The cut between the halves is only safe when the two occurrences do not
  // overlap: a team whose name contains the other's ("Manchester United" pasted with "United"
  // typed as the away name) would otherwise put the second cut inside the first and fill the
  // cards with each other's numbers. Sides follow the names, not the positions.
  const pairs = [];
  for (const h of home) for (const a of away) {
    if (h.at < a.end && a.at < h.end) continue;        // overlapping occurrences
    pairs.push(h.at <= a.at
      ? { first: { side: 'home', spot: h }, second: { side: 'away', spot: a } }
      : { first: { side: 'away', spot: a }, second: { side: 'home', spot: h } });
  }
  if (pairs.length) {
    pairs.sort((x, y) => Math.min(x.first.spot.at, x.second.spot.at) - Math.min(y.first.spot.at, y.second.spot.at));
    const { first, second } = pairs[0];
    return {
      ...blank,
      [first.side]: parseStats(source.slice(first.spot.at, second.spot.at)),
      [second.side]: parseStats(source.slice(second.spot.at))
    };
  }
  // Every occurrence of one name sits inside the other's, so only the longer name is really
  // present. The whole text is parsed for that side alone and the other card stays empty,
  // rather than being filled with the wrong team's numbers.
  const homeLonger = String(homeName).trim().length >= String(awayName).trim().length;
  return homeLonger
    ? { ...blank, home: parseStats(source.slice(home[0].at)) }
    : { ...blank, away: parseStats(source.slice(away[0].at)) };
}

// ---- Saying the draw out loud ---------------------------------------------
// The draw is almost never the single most likely result: over 101,518 backtested matches a
// single result was a draw 26.8% of the time, but it was the *top* pick for the model in 0.26%
// of them (and for the market in 0.39%). So the page says where the draw stands instead of
// leaving the visitor to notice it never gets picked — and it flags the draw-heavy reads, which
// are the only ones where the number has ever moved in the right direction.
function drawNote(probs, names) {
  const p = Number(probs && probs.draw) || 0;
  const home = Number(probs && probs.home) || 0;
  const away = Number(probs && probs.away) || 0;
  const pct = value => (value * 100).toFixed(1) + '%';
  const fair = p > 0 ? (1 / p).toFixed(2) : '—';
  const homeName = (names && names.home) || 'the home side';
  const awayName = (names && names.away) || 'the away side';
  if (p > home && p > away) {
    return `Draw is the top pick here at ${pct(p)} — fair price ${fair}. Below that the price is on the book's side. `
      + 'This model tabs a draw about once in 400 matches; the closing line about once in 250.';
  }
  const top = home >= away ? { p: home, name: homeName } : { p: away, name: awayName };
  const heavy = p >= 0.30
    ? ' Draw-heavy read: at 30% or more, draws came in 29.6% of the time over 12,272 matches.'
    : '';
  return `Draw ${pct(p)} — ${((top.p - p) * 100).toFixed(1)} points behind ${top.name}, fair price ${fair}. `
    + `A draw is this model's top pick about once in 400 matches, so read it as a price to check, not a prediction.${heavy}`;
}

// ---- Matching club names, and reading a list of scores --------------------
// Two things need to decide "is this the same club?": pairing a pasted scoreline with a saved row,
// and pairing a FootyStats fixture with the names typed on the page. One rule set, used by both.
// Strict on purpose — "Levante" pairs with "Levante UD" and "H.Be'er Sheva" with "Hapoel Be'er
// Sheva", but "Manchester United" never pairs with "Manchester City". A wrong pairing writes the
// wrong data into a row, which is worse than no pairing at all.
const NAME_STOPWORDS = new Set(['de', 'of', 'the', 'and', 'do', 'da', 'del', 'los', 'las']);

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

function teamsMatch(a, b) {
  const x = normaliseName(a), y = normaliseName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.includes(y) || y.includes(x)) return true;       // "levante" inside "levante ud"
  const words = x.split(' ').filter(word => word.length >= 2 && !NAME_STOPWORDS.has(word));
  const other = y.split(' ').filter(word => word.length >= 2 && !NAME_STOPWORDS.has(word));
  return other.filter(word => words.includes(word)).length >= 2;
}

// "Mantova 2-1 Palermo", "Mantova v Palermo 2-1", "13/12 Levante 1 - 1 Racing (FT)" — one per
// line or separated by semicolons. Anything without a recognisable score is skipped, so a pasted
// block that also contains a header or blank lines still works.
function parseResults(text) {
  const source = String(text === null || text === undefined ? '' : text)
    .replace(/[\u2013\u2014]/g, '-').replace(/:/g, '-');
  const found = [];
  for (const raw of source.split(/\r?\n|;/)) {
    let line = raw.trim()
      .replace(/^\d{4}-\d{2}-\d{2}\s+/, '')
      .replace(/^\d{1,2}[./]\d{1,2}([./]\d{2,4})?\s+/, '')
      .replace(/\s*\((?:ft|ht|aet|pens?)[^)]*\)\s*$/i, '')
      .trim();
    if (!line) continue;
    let match = line.match(/^(.+?)\s+(?:v|vs|versus|against)\s+(.+?)\s+(\d{1,2})\s*-\s*(\d{1,2})$/i);
    if (match) {
      found.push({ home: match[1].trim(), away: match[2].trim(), homeScore: Number(match[3]), awayScore: Number(match[4]) });
      continue;
    }
    match = line.match(/^(.+?)\s+(\d{1,2})\s*-\s*(\d{1,2})\s+(.+)$/);
    if (match) {
      found.push({ home: match[1].trim(), away: match[4].trim(), homeScore: Number(match[2]), awayScore: Number(match[3]) });
    }
  }
  return found;
}

// Line the parsed scores up with the saved rows: straight round, or reversed (the pasted line may
// list the fixture the other way round, in which case the goals swap with it). Rows that are
// already settled, or that belong to another browser, are reported instead of written to.
function pairResults(rows, parsed) {
  const plan = { pairs: [], already: [], blocked: [], unmatched: [], ambiguous: [] };
  const used = new Set();
  const list = Array.isArray(rows) ? rows : [];
  for (const entry of Array.isArray(parsed) ? parsed : []) {
    // Every candidate row, not just the first: two saved rows can both claim a pasted line
    // ("Arsenal v Bayern" and "Arsenal v FC Bayern" both match "Arsenal 2-1 Bayern"), and
    // writing to the first would be a guess. Ambiguous lines are reported instead of settled.
    const straight = list.filter(row => !used.has(row.id)
      && teamsMatch(row.homeTeam, entry.home) && teamsMatch(row.awayTeam, entry.away));
    const flipped = straight.length ? [] : list.filter(row => !used.has(row.id)
      && teamsMatch(row.homeTeam, entry.away) && teamsMatch(row.awayTeam, entry.home));
    const candidates = straight.length ? straight : flipped;
    if (!candidates.length) { plan.unmatched.push(entry); continue; }
    if (candidates.length > 1) { plan.ambiguous.push({ entry, rows: candidates }); continue; }
    const row = candidates[0];
    used.add(row.id);
    if (row.homeScore !== null && row.homeScore !== undefined) { plan.already.push({ row, entry }); continue; }
    if (row.mine === false) { plan.blocked.push({ row, entry }); continue; }
    plan.pairs.push({
      id: row.id, homeTeam: row.homeTeam, awayTeam: row.awayTeam,
      homeScore: straight.length ? entry.homeScore : entry.awayScore,
      awayScore: straight.length ? entry.awayScore : entry.homeScore
    });
  }
  return plan;
}

// ---- The price gate ------------------------------------------------------
// A bet only pays in the long run when the price beats the probability: at 11.2% you need
// 1 / 0.112 = 8.93 or better. Below that number the same bet loses even when it wins tonight,
// which is why correct scores — the widest-margin market in football — almost never pass.
// Keeping the arithmetic here means the page, the tests and any later caller agree on it.
function fairPrice(p) {
  const prob = Number(p);
  return Number.isFinite(prob) && prob > 0 ? 1 / prob : Infinity;
}

// Broad input sanity limits, not a live-odds validator. They catch obvious typos such as a
// 1.01 correct score or a 1.01 extreme 1X2 favourite without pretending to know the true
// market price. The upper cap is deliberately wide so valid long prices are not rejected.
const PRICE_LIMITS = {
  '1x2': { min: 1.05, max: 1000 },
  doubleChance: { min: 1.01, max: 1000 },
  goals: { min: 1.01, max: 1000 },
  btts: { min: 1.01, max: 1000 },
  correctScore: { min: 2, max: 1000 }
};

// Research guardrails for the price panel. They do not change the model or the arithmetic;
// they stop a conditional positive edge from being read as a low-risk pick.
function riskFlags({probability, market, odds, eligible}) {
  const notes = [];
  if (eligible === false) notes.push('small sample');
  if (probability < 0.5) notes.push('less likely than not');
  if (typeof market === 'number' && probability - market >= 0.15) notes.push('estimate far above market');
  if (typeof odds === 'number' && odds >= 4) notes.push('long price');
  return notes;
}

// Returns null when the price is usable, or a short error message for the page to show.
function validatePrice(market, price) {
  const limits = PRICE_LIMITS[market];
  if (!limits) return 'Unknown market type.';
  const raw = String(price === null || price === undefined ? '' : price).trim();
  if (raw === '') return 'Type a decimal price.';
  const value = Number(raw);
  if (!Number.isFinite(value)) return 'Enter a numeric decimal price.';
  if (value < limits.min || value > limits.max) {
    return `Enter a decimal price from ${limits.min} to ${limits.max}.`;
  }
  return null;
}

// Judge one price against one modelled probability. Returns null when there is nothing to judge.
function gate(p, price) {
  const prob = Number(p), offered = Number(price);
  if (!Number.isFinite(prob) || prob <= 0 || prob > 1) return null;
  if (!Number.isFinite(offered) || offered <= 1) return null;
  const needs = 1 / prob;
  return { needs, ev: prob * offered - 1, pass: offered >= needs };
}

const api = {
  HOME_BOOST, AWAY_DROP, SHRINK_K, DEF_RANGE, DUEL_WEIGHT, DC_RHO, XG_W, XGOT_W, XA_W,
  FIELDS, LIMIT_MESSAGE,
  validate, sanity, compute, scoreMatrix, scorelines, topScorelines, fairPrice, gate, validatePrice, PRICE_LIMITS, riskFlags, parseStats, parseStatsForTeams,
  normaliseName, teamsMatch, parseResults, pairResults, drawNote,
  poisson, shrink, defensiveIndex, attackIndex, lambda, venueBaseline
};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Predictor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
