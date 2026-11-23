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

// Bayesian shrinkage helper: pulls sample toward league average
function shrink(raw, avg, n, k) {
  return (n * raw + k * avg) / (n + k);
}

// Calculate team ratings and possessions
function calculate(input) {
  const {
    home, away, league,
    homeAdvantage = 2.8, // standard NBA home court advantage in points
    k = 8,
    marginStd = 11.5,    // standard deviation of NBA point margin
    totalStd = 16.0      // standard deviation of NBA total points
  } = input;

  const nH = home.n;
  const nA = away.n;

  // Bayesian shrinkage for both teams
  const sH = {
    pts: shrink(home.pts, league.pts, nH, k),
    ptsAllowed: shrink(home.ptsAllowed, league.pts, nH, k),
    reb: shrink(home.reb, league.reb, nH, k),
    ast: shrink(home.ast, league.ast, nH, k),
    fgPct: shrink(home.fgPct, league.fgPct, nH, k),
    tov: shrink(home.tov, league.tov, nH, k)
  };

  const sA = {
    pts: shrink(away.pts, league.pts, nA, k),
    ptsAllowed: shrink(away.ptsAllowed, league.pts, nA, k),
    reb: shrink(away.reb, league.reb, nA, k),
    ast: shrink(away.ast, league.ast, nA, k),
    fgPct: shrink(away.fgPct, league.fgPct, nA, k),
    tov: shrink(away.tov, league.tov, nA, k)
  };

  // Efficiency factors relative to league average
  // Offense power = (Points / LgPoints) * 0.7 + (FG% / LgFG%) * 0.2 + (AST / LgAST) * 0.1
  const offH = (sH.pts / league.pts) * 0.70 + (sH.fgPct / league.fgPct) * 0.20 + (sH.ast / league.ast) * 0.10;
  const offA = (sA.pts / league.pts) * 0.70 + (sA.fgPct / league.fgPct) * 0.20 + (sA.ast / league.ast) * 0.10;

  // Defensive index: 1.0 is league average. Greater than 1.0 means tougher defense (restricts scoring)
  // Def index based on points allowed (lower is better defense) and turnovers forced / rebounds
  const defFactorH = league.pts / Math.max(sH.ptsAllowed, 50);
  const defFactorA = league.pts / Math.max(sA.ptsAllowed, 50);

  // Rebound & turnover differential adjustments
  const rebAdvH = (sH.reb - sA.reb) * 0.25; // each +1 net rebound is ~0.25 to 0.3 pts
  const tovAdvH = (sA.tov - sH.tov) * 0.40; // fewer turnovers gives extra possessions

  // Baseline expected points (Pythagorean / Efficiency interaction)
  let expPtsH = league.pts * offH / defFactorA + (rebAdvH + tovAdvH) / 2 + homeAdvantage / 2;
  let expPtsA = league.pts * offA / defFactorH - (rebAdvH + tovAdvH) / 2 - homeAdvantage / 2;

  // Prevent unrealistic extremes
  expPtsH = Math.max(40, Math.min(200, expPtsH));
  expPtsA = Math.max(40, Math.min(200, expPtsA));

  const spread = expPtsH - expPtsA; // positive means Home is favored
  const total = expPtsH + expPtsA;

  // Win probability (Normal distribution of score differential, home - away)
  // P(Home win) = P(diff > 0) = 1 - CDF(0)
  const homeWinProb = 1 - normCdf(0, spread, marginStd);
  const awayWinProb = 1 - homeWinProb;

  // Function to calculate spread cover probability:
  // e.g. Home -4.5 means Home wins by > 4.5 points
  function probCoverHomeSpread(line) {
    return 1 - normCdf(line, spread, marginStd);
  }

  // Function to calculate Total Over probability
  function probOverTotal(line) {
    return 1 - normCdf(line, total, totalStd);
  }

  return {
    shrunk: { home: sH, away: sA },
    expScoreHome: expPtsH,
    expScoreAway: expPtsA,
    spread,
    total,
    homeWinProb,
    awayWinProb,
    probCoverHomeSpread,
    probOverTotal
  };
}

// Convert probability to fair decimal odds
function fairOdds(prob) {
  return prob > 0.001 ? 1 / prob : null;
}

const BasketballPredictor = {
  normCdf,
  shrink,
  calculate,
  fairOdds
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BasketballPredictor;
} else {
  root.BasketballPredictor = BasketballPredictor;
}

})(typeof globalThis !== 'undefined' ? globalThis : this);
