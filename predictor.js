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
// points, which is exactly the draw market; -0.10 is the usual European league value.
const DC_RHO = -0.10;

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
// league is { xg, xgot, xa } — the five league averages the visitor typed.
function lambda(xg, xgot, xa, league, oppDef, isHome) {
  const base = attackIndex(xg, xgot, xa, league.xa);
  const average = attackIndex(league.xg, league.xgot, league.xa, league.xa);
  // 1) attack base, scaled so an average attack reproduces the league average
  let atk = average > 0 ? (league.xg * base) / average : league.xg;
  // 2) opponent adjustment: strong defense divides your attack, weak defense multiplies it
  atk *= 1 / oppDef;
  // 3) automatic home advantage
  atk *= isHome ? HOME_BOOST : AWAY_DROP;
  return Math.max(0.05, atk);
}

const LIMIT_MESSAGE = 'These inputs produce more than 20 expected goals for a team. Check the team stats and league averages.';

// The whole prediction. Returns { error } for unusable inputs, otherwise the expected goals,
// the probability of every market the page shows, and the joint score matrix.
function compute(values) {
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
  const S = { h: {}, a: {} };
  for (const side of ['h', 'a']) {
    for (const stat of ['xg', 'xgot', 'xa', 'gp', 'dw']) {
      S[side][stat] = shrink(raw[side][stat], avg[stat], n, SHRINK_K);
    }
  }

  // ---- 2) Defensive index per team (each attack is scored against the other) ----
  const defH = defensiveIndex(S.h.gp, S.h.dw, avg.gp, avg.dw);
  const defA = defensiveIndex(S.a.gp, S.a.dw, avg.gp, avg.dw);

  // ---- 3) Expected goals from corrected inputs ----
  const league = { xg: avg.xg, xgot: avg.xgot, xa: avg.xa };
  const lh = lambda(S.h.xg, S.h.xgot, S.h.xa, league, defA, true);
  const la = lambda(S.a.xg, S.a.xgot, S.a.xa, league, defH, false);

  if (!Number.isFinite(lh) || !Number.isFinite(la) || lh > 20 || la > 20) return { error: LIMIT_MESSAGE };

  // Include enough of both Poisson tails for accurate win/draw/loss and top scores.
  const maxLambda = Math.max(lh, la);
  const maxGoals = Math.ceil(maxLambda + 12 * Math.sqrt(maxLambda) + 20);
  const homePoisson = Array.from({ length: maxGoals + 1 }, (_, i) => poisson(i, lh));
  const awayPoisson = Array.from({ length: maxGoals + 1 }, (_, j) => poisson(j, la));

  // Dixon-Coles: nudge the four low scorelines, then renormalise so the matrix still sums to 1.
  // tau > 1 makes 0-0 and 1-1 more likely than independent Poisson says, which is what real
  // scorelines do (and what the draw market needs).
  const tau = (i, j) => {
    if (i === 0 && j === 0) return 1 - lh * la * DC_RHO;
    if (i === 0 && j === 1) return 1 + lh * DC_RHO;
    if (i === 1 && j === 0) return 1 + la * DC_RHO;
    if (i === 1 && j === 1) return 1 - DC_RHO;
    return 1;
  };

  const grid = [];
  let mass = 0;
  for (let i = 0; i <= maxGoals; i++) {
    grid[i] = [];
    for (let j = 0; j <= maxGoals; j++) {
      const p = homePoisson[i] * awayPoisson[j] * tau(i, j);
      grid[i][j] = p;
      mass += p;
    }
  }
  let pH = 0, pD = 0, pA = 0, pO25 = 0, pBTTS = 0;
  for (let i = 0; i <= maxGoals; i++) {
    for (let j = 0; j <= maxGoals; j++) {
      const p = grid[i][j] / mass;
      grid[i][j] = p;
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

// Top scorelines, most likely first.
function topScorelines(grid, count) {
  const flat = [];
  for (let i = 0; i < grid.length; i++) for (let j = 0; j < grid[i].length; j++) flat.push({ home: i, away: j, p: grid[i][j] });
  flat.sort((x, y) => y.p - x.p);
  return flat.slice(0, count || 6);
}

const api = {
  HOME_BOOST, AWAY_DROP, SHRINK_K, DEF_RANGE, DUEL_WEIGHT, DC_RHO, XG_W, XGOT_W, XA_W,
  FIELDS, LIMIT_MESSAGE,
  validate, compute, topScorelines, poisson, shrink, defensiveIndex, attackIndex, lambda
};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Predictor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
