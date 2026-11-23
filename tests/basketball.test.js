const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const BasketballPredictor = require('../basketball.js');

test('normCdf calculates standard cumulative normal distribution accurately', () => {
  assert.ok(Math.abs(BasketballPredictor.normCdf(0, 0, 1) - 0.5) < 0.001);
  assert.ok(BasketballPredictor.normCdf(1, 0, 1) > 0.84);
  assert.ok(BasketballPredictor.normCdf(-1, 0, 1) < 0.16);
});

test('calculateFromLineupLeaders computes predictions matching Sofascore Lineups inputs', () => {
  const input = {
    league: 'nba',
    home: {
      topPtsSum: 77.5,
      topRebSum: 30.2,
      topAstSum: 15.6,
      topFgmSum: 21.5,
      top3pmSum: 9.2,
      topStlSum: 4.5,
      topTovSum: 9.8,
      topBlkSum: 3.2
    },
    away: {
      topPtsSum: 78.9,
      topRebSum: 32.5,
      topAstSum: 19.8,
      topFgmSum: 23.8,
      top3pmSum: 10.8,
      topStlSum: 5.8,
      topTovSum: 8.5,
      topBlkSum: 4.6
    }
  };

  const res = BasketballPredictor.calculateFromLineupLeaders(input);

  assert.ok(Number.isFinite(res.expScoreHome));
  assert.ok(Number.isFinite(res.expScoreAway));
  assert.ok(res.expScoreHome > 80 && res.expScoreHome < 140);
  assert.ok(res.expScoreAway > 80 && res.expScoreAway < 140);

  // Grizzlies (Away) have higher offensive & playmaking production
  assert.ok(res.awayWinProb > res.homeWinProb);
  assert.ok(Math.abs((res.homeWinProb + res.awayWinProb) - 1.0) < 0.0001);

  // Spread and total
  assert.equal(res.spread, res.expScoreHome - res.expScoreAway);
  assert.equal(res.total, res.expScoreHome + res.expScoreAway);

  // Spread cover probability
  const coverProb = res.probCoverHomeSpread(0);
  assert.ok(Math.abs(coverProb - res.homeWinProb) < 0.001);
});

test('HTML file has the lineup inputs matching the user screenshot', () => {
  const html = fs.readFileSync('basketball.html', 'utf8');
  assert.ok(html.includes('h_p_pts_1'));
  assert.ok(html.includes('a_p_pts_1'));
  assert.ok(html.includes('h_p_reb_1'));
  assert.ok(html.includes('h_p_ast_1'));
  assert.ok(html.includes('h_fgm_sum'));
  assert.ok(html.includes('h_3pm_sum'));
  assert.ok(html.includes('h_stl_sum'));
  assert.ok(html.includes('h_blk_sum'));
  assert.ok(html.includes('T. Jerome'));
  assert.ok(html.includes('B. Miller'));
});
