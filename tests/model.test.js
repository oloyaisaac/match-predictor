const { test } = require('node:test');
const assert = require('node:assert/strict');
const Predictor = require('../predictor.js');

// A league of perfectly average teams: every input equals its league average.
const AVERAGE = {
  h_xg: 1.35, h_xgot: 1.30, h_xa: 1.10, h_gp: 1.00, h_dw: 50,
  a_xg: 1.35, a_xgot: 1.30, a_xa: 1.10, a_gp: 1.00, a_dw: 50,
  lg_xg: 1.35, lg_xgot: 1.30, lg_xa: 1.10, lg_gp: 1.00, lg_dw: 50, lg_n: 6
};
const DEFAULT = {
  h_xg: 1.48, h_xgot: 1.46, h_xa: 1.03, h_gp: 0.85, h_dw: 51,
  a_xg: 2.16, a_xgot: 2.16, a_xa: 1.53, a_gp: 2.17, a_dw: 45.2,
  lg_xg: 1.35, lg_xgot: 1.30, lg_xa: 1.10, lg_gp: 1.00, lg_dw: 50, lg_n: 6
};

test('two average teams reproduce the league total the visitor typed', () => {
  const model = Predictor.compute(AVERAGE);
  // 2 x 1.35 goals, not 3.5% more: the home and away factors average to exactly 1.
  assert.ok(Math.abs(model.lambdaHome + model.lambdaAway - 2.7) < 1e-9,
    `expected 2.70 goals, got ${(model.lambdaHome + model.lambdaAway).toFixed(3)}`);
  const ratio = model.lambdaHome / model.lambdaAway;
  assert.ok(Math.abs(ratio - Predictor.HOME_BOOST / Predictor.AWAY_DROP) < 1e-9, 'the split is the home/away split');
  assert.equal(Predictor.HOME_BOOST + Predictor.AWAY_DROP, 2, 'the pair preserves league totals');
});

test('draws are priced where real football puts them, not where independent Poisson does', () => {
  const model = Predictor.compute(AVERAGE);
  // Independent Poisson at these rates gives ~25.3%; the low-score correction lifts it.
  assert.ok(model.probabilities.draw > 0.26, `draw at ${(model.probabilities.draw * 100).toFixed(1)}%`);
  // 1-1 and 0-0 must be more likely than the plain product of the two Poissons.
  const { lambdaHome: lh, lambdaAway: la, grid } = model;
  const independent = (i, j) => Predictor.poisson(i, lh) * Predictor.poisson(j, la);
  assert.ok(grid[1][1] > independent(1, 1), '1-1 is boosted');
  assert.ok(grid[0][0] > independent(0, 0), '0-0 is boosted');
  assert.ok(grid[0][1] < independent(0, 1), '0-1 is trimmed');
});

test('the scoreline matrix, the bars and the markets always agree', () => {
  for (const input of [AVERAGE, DEFAULT, { ...DEFAULT, h_xg: 4.2, a_gp: -3 }]) {
    const model = Predictor.compute(input);
    const total = model.grid.flat().reduce((sum, p) => sum + p, 0);
    assert.ok(Math.abs(total - 1) < 1e-9, `matrix sums to ${total}`);
    const p = model.probabilities;
    assert.ok(Math.abs(p.home + p.draw + p.away - 1) < 1e-9, '1X2 adds to 100%');
    assert.ok(Math.abs(p.homeOrDraw + p.awayOrDraw + p.noDraw - 2) < 1e-9, '1X + X2 + 12 adds to 200%');
    assert.ok(Math.abs(p.over25 + p.under25 - 1) < 1e-9, 'over + under adds to 100%');
    // Over 2.5 and BTTS are read off the same matrix the scorelines come from.
    let over = 0, btts = 0;
    for (let i = 0; i < model.grid.length; i++) {
      for (let j = 0; j < model.grid[i].length; j++) {
        if (i + j >= 3) over += model.grid[i][j];
        if (i > 0 && j > 0) btts += model.grid[i][j];
      }
    }
    assert.ok(Math.abs(over - p.over25) < 1e-9 && Math.abs(btts - p.btts) < 1e-9);
  }
});

test('duels won no longer swings a prediction, but goals prevented still does', () => {
  const base = Predictor.compute(DEFAULT);
  const duels = Predictor.compute({ ...DEFAULT, h_dw: 51, a_dw: 45.2, lg_dw: 50 });
  const tenMoreDuels = Predictor.compute({ ...DEFAULT, a_dw: 55.2 });
  const duelSwing = Math.abs(tenMoreDuels.lambdaHome - duels.lambdaHome) / base.lambdaHome;
  assert.ok(duelSwing < 0.02, `10 extra duels moved the opponent rate by ${(duelSwing * 100).toFixed(1)}%`);

  const betterDefence = Predictor.compute({ ...DEFAULT, h_gp: 2.17 });
  const gpSwing = Math.abs(betterDefence.lambdaAway - base.lambdaAway) / base.lambdaAway;
  assert.ok(gpSwing > duelSwing * 3, 'goals prevented carries the defensive signal');
  assert.ok(Predictor.DEF_RANGE <= 0.2, 'the whole defensive adjustment stays small');
});

test('xG outweighs xGOT, which is part finishing noise', () => {
  assert.ok(Predictor.XG_W > Predictor.XGOT_W);
  assert.ok(Predictor.XA_W <= Predictor.XGOT_W);
});

test('unusable inputs are still refused', () => {
  assert.match(Predictor.compute({ ...DEFAULT, lg_n: 0 }).error, /lg n/);
  assert.match(Predictor.compute({ ...DEFAULT, h_xg: 99 }).error, /h xg/);
});
