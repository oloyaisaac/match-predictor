const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const BasketballPredictor = require('../basketball.js');

test('normCdf calculates standard cumulative normal distribution accurately', () => {
  assert.ok(Math.abs(BasketballPredictor.normCdf(0, 0, 1) - 0.5) < 0.001);
  assert.ok(BasketballPredictor.normCdf(1, 0, 1) > 0.84);
  assert.ok(BasketballPredictor.normCdf(-1, 0, 1) < 0.16);
});

test('Bayesian shrinkage pulls values toward league average depending on sample n', () => {
  const avg = 114;
  const raw = 130;
  const k = 8;
  const shrunkSmall = BasketballPredictor.shrink(raw, avg, 4, k);
  const shrunkLarge = BasketballPredictor.shrink(raw, avg, 24, k);
  assert.ok(shrunkSmall < shrunkLarge);
  assert.ok(shrunkSmall > avg && shrunkSmall < raw);
});

test('Basketball calculation gives expected scores and probabilities that sum to 100%', () => {
  const input = {
    home: { pts: 108.5, ptsAllowed: 114.2, reb: 43.5, ast: 23.8, fgPct: 45.1, tov: 15.2, n: 15 },
    away: { pts: 118.2, ptsAllowed: 111.0, reb: 47.6, ast: 28.4, fgPct: 48.2, tov: 13.8, n: 17 },
    league: { pts: 114.0, reb: 44.0, ast: 26.0, fgPct: 47.0, tov: 14.0 },
    homeAdvantage: 2.8
  };

  const res = BasketballPredictor.calculate(input);
  assert.ok(Number.isFinite(res.expScoreHome));
  assert.ok(Number.isFinite(res.expScoreAway));
  assert.ok(res.expScoreHome > 80 && res.expScoreHome < 150);
  assert.ok(res.expScoreAway > 80 && res.expScoreAway < 150);

  // Grizzlies (Away) are stronger than Hornets (Home), so away should have higher win probability
  assert.ok(res.awayWinProb > res.homeWinProb);
  assert.ok(Math.abs((res.homeWinProb + res.awayWinProb) - 1.0) < 0.0001);

  // Spread and total checks
  assert.equal(res.spread, res.expScoreHome - res.expScoreAway);
  assert.equal(res.total, res.expScoreHome + res.expScoreAway);

  // Spread cover probability
  const coverProb = res.probCoverHomeSpread(0);
  assert.ok(Math.abs(coverProb - res.homeWinProb) < 0.001);

  // Totals probability
  const overProb = res.probOverTotal(res.total);
  assert.ok(Math.abs(overProb - 0.5) < 0.02);
});

test('HTML file contains the hamburger menu link and loads basketball.js', () => {
  const html = fs.readFileSync('basketball.html', 'utf8');
  assert.ok(html.includes('basketball.js'));
  assert.ok(html.includes('index.html'));
  assert.ok(html.includes('Charlotte Hornets'));
  assert.ok(html.includes('Memphis Grizzlies'));
});
