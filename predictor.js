(function (root) {
'use strict';
// The home-page football model, in one place.
//
// index.html uses this to draw the prediction and api/predictions.js uses it to recompute
// the same numbers before a prediction is stored, so a saved row can never disagree with
// what the visitor saw on screen. No DOM access here: inputs in, numbers out.
//
// The model is explained in README.md and in the "How the model thinks" panel on the page.

const HOME_BOOST = 1.12;   // home teams score ~12% more (historical average)
const AWAY_DROP = 0.95;    // away teams score ~5% less
const SHRINK_K = 8;        // Bayesian prior weight, in "matches" (~xG stabilisation horizon)
const DEF_RANGE = 0.4;     // smooth bounds: 0.60–1.40 around league average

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
function defensiveIndex(gpS, dwS, avgGp, avgDw) {
  const gpDeviation = Math.asinh((gpS - avgGp) / Math.max(avgGp, 1));
  const duelDeviation = Math.asinh((dwS - avgDw) / avgDw);
  return 1 + DEF_RANGE * Math.tanh((gpDeviation + duelDeviation) / 2);
}

// Expected goals from SHRUNK attacking stats and the OPPONENT's defensive index.
function lambda(xg, xgot, xa, leagueXA, oppDef, isHome) {
  // 1) attack base: mostly xG, some xGOT (finishing), a touch of xA (creativity)
  let atk = 0.5 * xg + 0.3 * xgot + 0.2 * (xa / leagueXA) * xg;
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
  const lh = lambda(S.h.xg, S.h.xgot, S.h.xa, avg.xa, defA, true);
  const la = lambda(S.a.xg, S.a.xgot, S.a.xa, avg.xa, defH, false);

  if (!Number.isFinite(lh) || !Number.isFinite(la) || lh > 20 || la > 20) return { error: LIMIT_MESSAGE };

  // Include enough of both Poisson tails for accurate win/draw/loss and top scores.
  const maxLambda = Math.max(lh, la);
  const maxGoals = Math.ceil(maxLambda + 12 * Math.sqrt(maxLambda) + 20);
  let pH = 0, pD = 0, pA = 0;
  const grid = [];
  const homePoisson = Array.from({ length: maxGoals + 1 }, (_, i) => poisson(i, lh));
  const awayPoisson = Array.from({ length: maxGoals + 1 }, (_, i) => poisson(i, la));
  for (let i = 0; i <= maxGoals; i++) {
    grid[i] = [];
    for (let j = 0; j <= maxGoals; j++) {
      const p = homePoisson[i] * awayPoisson[j];
      grid[i][j] = p;
      if (i > j) pH += p; else if (i === j) pD += p; else pA += p;
    }
  }
  const tot = pH + pD + pA; pH /= tot; pD /= tot; pA /= tot;

  const sum = lh + la;
  const pO25 = 1 - Math.exp(-sum) * (1 + sum + sum * sum / 2);
  const pBTTS = (1 - Math.exp(-lh)) * (1 - Math.exp(-la));

  return {
    error: '',
    lambdaHome: lh,
    lambdaAway: la,
    maxGoals,
    grid,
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
  HOME_BOOST, AWAY_DROP, SHRINK_K, DEF_RANGE, FIELDS, LIMIT_MESSAGE,
  validate, compute, topScorelines, poisson, shrink, defensiveIndex, lambda
};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Predictor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
