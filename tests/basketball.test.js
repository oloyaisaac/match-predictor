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

const goodSide = {
  topPtsSum: 77.5, topRebSum: 30.2, topAstSum: 15.6, topFgmSum: 21.5,
  top3pmSum: 9.2, topStlSum: 4.5, topTovSum: 9.8, topBlkSum: 3.2
};

test('impossible lineup inputs are refused with the field name, never NaN out', () => {
  for (const [field, value, label] of [
    ['topPtsSum', -3, 'negative'], ['topPtsSum', NaN, 'not a number'],
    ['topPtsSum', 5000, 'absurd'], ['topRebSum', '30', 'text'],
    ['topBlkSum', 99, 'out of range']
  ]) {
    assert.throws(
      () => BasketballPredictor.calculateFromLineupLeaders({
        league: 'nba', home: { ...goodSide, [field]: value }, away: goodSide
      }),
      new RegExp(`Home ${field}`),
      `${label} ${field} is refused`
    );
  }
  assert.throws(
    () => BasketballPredictor.calculateFromLineupLeaders({ league: 'nba', home: goodSide, away: { ...goodSide, topTovSum: -1 } }),
    /Away topTovSum/,
    'the away side is checked too'
  );
  assert.throws(
    () => BasketballPredictor.calculateFromLineupLeaders({ league: 'nba', home: null, away: goodSide }),
    /Home stats are missing/
  );
});

test('the defensive baseline is the league\'s own, not a league-agnostic constant', () => {
  const nba = BasketballPredictor.EXPANSION_FACTORS.nba;
  const el = BasketballPredictor.EXPANSION_FACTORS.euroleague;
  assert.notEqual(nba.defReb, el.defReb, 'EuroLeague teams do not collect NBA rebound totals');
  // An average NBA defence still reads exactly 1.0: the baseline reproduces the old constant.
  const avgNba = (nba.defStl * 1.5) + (nba.defBlk * 1.2) + (nba.defReb * 0.4);
  assert.ok(Math.abs(avgNba - 20.0) < 1e-9, `NBA baseline is ${avgNba}`);
  const res = BasketballPredictor.calculateFromLineupLeaders({ league: 'euroleague', home: { ...goodSide }, away: { ...goodSide } });
  assert.ok(Number.isFinite(res.homeWinProb), 'euroleague constants produce finite probabilities');
  assert.ok(res.homeWinProb > res.awayWinProb, 'identical sides: only the home advantage separates them');
  // +3.2 points over a 10-point margin sd is about a 62% home win — the exact normal value.
  assert.ok(Math.abs(res.homeWinProb - 0.626) < 0.01, `home edge matches the normal CDF (${res.homeWinProb.toFixed(3)})`);
});
