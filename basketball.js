(function(root){
'use strict';

// Standard normal cumulative distribution function approximation (erf-based)
function normCdf(x, mean, std) {
  const z = (x - mean) / (std * Math.SQRT2);
  const t = 1 / (1 + 0.3275911 * Math.abs(z));
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429;
  const erf = 1 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-z * z);
  const sign = z >= 0 ? 1 : -1;
  return 0.5 * (1 + sign * erf);
}

// Bayesian shrinkage helper: pulls sample toward league baseline
function shrink(raw, avg, n = 15, k = 8) {
  return (n * raw + k * avg) / (n + k);
}

// In NBA/basketball, top 5 leaders in each category account for a characteristic percentage of team totals:
// - Top 5 scorers ≈ 65% - 70% of total team points (bench accounts for remaining 30-35%)
// - Top rebounders ≈ 60% of total team rebounds
// - Top assist leaders ≈ 75% of total team assists
// - Top 3-pt shooters ≈ 65% of team 3-pointers
const EXPANSION_FACTORS = {
  nba: {
    ptsMultiplier: 1.45,   // top scorers to full team projected scoring
    rebMultiplier: 1.65,   // top rebounders to full team rebounds
    astMultiplier: 1.35,   // top playmakers to full team assists
    benchPtsShare: 32.0,   // estimated baseline bench contribution
    leaguePts: 114.0,
    leagueReb: 44.0,
    leagueAst: 26.0,
    homeAdvantage: 2.8,
    marginStd: 11.5,
    totalStd: 16.0
  },
  euroleague: {
    ptsMultiplier: 1.42,
    rebMultiplier: 1.60,
    astMultiplier: 1.30,
    benchPtsShare: 24.0,
    leaguePts: 82.0,
    leagueReb: 34.0,
    leagueAst: 18.5,
    homeAdvantage: 3.2,
    marginStd: 10.0,
    totalStd: 13.5
  }
};

/**
 * Calculate team projection directly from the Sofascore Lineups "Top Players" tab
 * @param {Object} input 
 *   home: { topPtsSum, topRebSum, topAstSum, topFgmSum, top3pmSum, topStlSum, topBlkSum, topTovSum }
 *   away: { topPtsSum, topRebSum, topAstSum, topFgmSum, top3pmSum, topStlSum, topBlkSum, topTovSum }
 *   league: 'nba' | 'euroleague' | custom object
 */
function calculateFromLineupLeaders(input) {
  const cfg = typeof input.league === 'string' && EXPANSION_FACTORS[input.league]
    ? EXPANSION_FACTORS[input.league]
    : Object.assign({}, EXPANSION_FACTORS.nba, input.league || {});

  const home = input.home;
  const away = input.away;

  // 1. Raw leader offensive output
  const rawHomeOffense = home.topPtsSum * 0.70 + (home.topFgmSum * 2.0) * 0.20 + (home.top3pmSum * 3.0) * 0.10;
  const rawAwayOffense = away.topPtsSum * 0.70 + (away.topFgmSum * 2.0) * 0.20 + (away.top3pmSum * 3.0) * 0.10;

  // Expected top-5 leader total points baseline (top 5 average ~75-80 pts in NBA)
  const baselineTopPts = cfg.leaguePts / cfg.ptsMultiplier;

  // Bayesian shrinkage on leader offensive and defensive production
  const shrunkHomeOff = shrink(rawHomeOffense, baselineTopPts, 15, 6);
  const shrunkAwayOff = shrink(rawAwayOffense, baselineTopPts, 15, 6);

  // 2. Defensive Disruptions (Steals, Blocks, Rebounds, Opponent Turnovers)
  // Steals & Blocks disrupt the opponent's shooting efficiency
  const homeDefPower = (home.topStlSum * 1.5) + (home.topBlkSum * 1.2) + (home.topRebSum * 0.4);
  const awayDefPower = (away.topStlSum * 1.5) + (away.topBlkSum * 1.2) + (away.topRebSum * 0.4);
  const avgDefPower = (4.0 * 1.5) + (3.0 * 1.2) + (26.0 * 0.4); // ~20.0 baseline

  // Defensive adjustment factor (1.0 = avg, >1.0 reduces opponent scoring)
  const homeDefFactor = Math.max(0.85, Math.min(1.15, 1.0 + (homeDefPower - avgDefPower) / 100));
  const awayDefFactor = Math.max(0.85, Math.min(1.15, 1.0 + (awayDefPower - avgDefPower) / 100));

  // 3. Playmaking / Assist & Turnover Flow
  const homeAstFlow = (home.topAstSum - (home.topTovSum || 0) * 0.6);
  const awayAstFlow = (away.topAstSum - (away.topTovSum || 0) * 0.6);
  const flowDiff = (homeAstFlow - awayAstFlow) * 0.35; // net points impact

  // 4. Project Full Team Points
  let expPtsH = (shrunkHomeOff * cfg.ptsMultiplier) / awayDefFactor + flowDiff / 2 + (cfg.homeAdvantage / 2);
  let expPtsA = (shrunkAwayOff * cfg.ptsMultiplier) / homeDefFactor - flowDiff / 2 - (cfg.homeAdvantage / 2);

  // Bounds sanity
  expPtsH = Math.max(50, Math.min(180, expPtsH));
  expPtsA = Math.max(50, Math.min(180, expPtsA));

  const spread = expPtsH - expPtsA; // positive means home favored
  const total = expPtsH + expPtsA;

  // Win probability using Normal CDF
  const homeWinProb = 1 - normCdf(0, spread, cfg.marginStd);
  const awayWinProb = 1 - homeWinProb;

  function probCoverHomeSpread(line) {
    return 1 - normCdf(line, spread, cfg.marginStd);
  }

  function probOverTotal(line) {
    return 1 - normCdf(line, total, cfg.totalStd);
  }

  return {
    expScoreHome: expPtsH,
    expScoreAway: expPtsA,
    spread,
    total,
    homeWinProb,
    awayWinProb,
    homeDefFactor,
    awayDefFactor,
    probCoverHomeSpread,
    probOverTotal
  };
}

const BasketballPredictor = {
  normCdf,
  shrink,
  EXPANSION_FACTORS,
  calculateFromLineupLeaders
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BasketballPredictor;
} else {
  root.BasketballPredictor = BasketballPredictor;
}

})(typeof globalThis !== 'undefined' ? globalThis : this);
