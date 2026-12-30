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

test('venue-specific numbers are not given the home boost twice', () => {
  // The same average team, described two ways: overall averages, and home-only numbers that
  // are 1.14x bigger. Both must produce exactly the same expected goals.
  const overall = Predictor.compute(AVERAGE);
  const split = Predictor.compute({
    ...AVERAGE,
    venueSplit: true,
    h_xg: 1.35 * Predictor.HOME_BOOST, h_xgot: 1.30 * Predictor.HOME_BOOST, h_xa: 1.10 * Predictor.HOME_BOOST,
    a_xg: 1.35 * Predictor.AWAY_DROP, a_xgot: 1.30 * Predictor.AWAY_DROP, a_xa: 1.10 * Predictor.AWAY_DROP
  });
  assert.ok(Math.abs(split.lambdaHome - overall.lambdaHome) < 1e-9,
    `${split.lambdaHome.toFixed(4)} vs ${overall.lambdaHome.toFixed(4)}`);
  assert.ok(Math.abs(split.lambdaAway - overall.lambdaAway) < 1e-9,
    `${split.lambdaAway.toFixed(4)} vs ${overall.lambdaAway.toFixed(4)}`);
  assert.equal(split.venue, 'split');
  assert.equal(overall.venue, 'overall');
});

test('a venue split keeps the league total and moves the information into the baseline', () => {
  const model = Predictor.compute({
    ...AVERAGE, venueSplit: true,
    h_xg: 2.0, h_xgot: 1.9, h_xa: 1.4,
    a_xg: 0.9, a_xgot: 0.85, a_xa: 0.8
  });
  // A team scoring 2.0 in its home games against a home baseline of 1.54 is 30% above average,
  // and it keeps that edge instead of having 1.14 applied on top.
  const plain = Predictor.compute({ ...AVERAGE, h_xg: 2.0, h_xgot: 1.9, h_xa: 1.4, a_xg: 0.9, a_xgot: 0.85, a_xa: 0.8 });
  assert.ok(model.lambdaHome < plain.lambdaHome, 'the split does not stack the boost');
  assert.ok(model.lambdaAway > plain.lambdaAway, 'and the away side gets its own baseline');
});

test('the input checks catch the mistakes that quietly wreck a prediction', () => {
  const clean = Predictor.sanity(DEFAULT);
  assert.deepEqual(clean, [], 'a normal set of numbers raises nothing');

  const fields = values => Predictor.sanity(values).map(problem => problem.field);
  assert.ok(fields({ ...DEFAULT, lg_xg: 2.7 }).includes('lg_xg'), 'a per-match total is caught');
  assert.ok(fields({ ...DEFAULT, h_xgot: 2.9 }).includes('h_xgot'), 'a swapped xGOT is caught');
  assert.ok(fields({ ...DEFAULT, h_gp: 0, a_gp: 0 }).includes('h_gp'), 'two empty goalkeeping boxes are caught');
  assert.ok(fields({ ...DEFAULT, a_xg: DEFAULT.h_xg, a_xgot: DEFAULT.h_xgot, a_xa: DEFAULT.h_xa, a_gp: DEFAULT.h_gp, a_dw: DEFAULT.h_dw }).includes('h_xg'),
    'the same team pasted into both columns is caught');
  assert.ok(fields({ ...DEFAULT, lg_n: 2 }).includes('lg_n'), 'a tiny sample is flagged');
  assert.ok(fields({ ...DEFAULT, h_dw: 140 }).includes('h_dw'), 'an impossible duel count is flagged');
  // It never blocks the prediction: unusable numbers are the validator's job, not this one's.
  assert.deepEqual(Predictor.sanity({ ...DEFAULT, h_xg: 99 }), []);
});

test('the scorelines a saved row keeps are the ones the page showed', () => {
  const model = Predictor.compute(DEFAULT);
  const lines = Predictor.scorelines(model.lambdaHome, model.lambdaAway, 6);
  assert.equal(lines.length, 6);
  assert.deepEqual(lines, Predictor.topScorelines(model.grid, 6).map(spot => ({
    home: spot.home, away: spot.away, p: Number(spot.p.toFixed(4))
  })), 'derived lines match the matrix exactly');
  for (let i = 1; i < lines.length; i++) assert.ok(lines[i - 1].p >= lines[i].p, 'most likely first');
  assert.ok(lines[0].p < 0.5 && lines[0].p > 0.01);
  // Two evenly matched, low-scoring sides: 1-1 should be the favourite.
  const even = Predictor.compute({ ...AVERAGE, h_xg: 1.2, h_xgot: 1.15, a_xg: 1.2, a_xgot: 1.15 });
  const favourites = Predictor.scorelines(even.lambdaHome, even.lambdaAway, 3);
  assert.deepEqual([favourites[0].home, favourites[0].away], [1, 1]);
  assert.deepEqual(Predictor.scorelines(0, 1.5, 3), [], 'unusable expected goals give nothing');
});

test('the price gate asks 100 / percentage and nothing else', () => {
  // 1 / p is the price at which the bet breaks even; the page prints it as "Needs".
  assert.ok(Math.abs(Predictor.fairPrice(0.112) - 8.9286) < 1e-3);
  assert.ok(Math.abs(Predictor.fairPrice(0.25) - 4) < 1e-12);
  assert.equal(Predictor.fairPrice(0), Infinity, 'no probability, no price');
  assert.equal(Predictor.fairPrice('abc'), Infinity);
});

test('a price above the fair one passes, a price below it fails, and the edge is p x price - 1', () => {
  const above = Predictor.gate(0.112, 9);
  assert.equal(above.pass, true);
  assert.ok(Math.abs(above.ev - (0.112 * 9 - 1)) < 1e-12, 'edge is p*o - 1, not the margin over fair');
  const below = Predictor.gate(0.112, 6);
  assert.equal(below.pass, false);
  assert.ok(below.ev < -0.3, `a 6.00 on an 11.2% chance is a ${(below.ev * 100).toFixed(0)}% loss`);
  // Exactly fair passes: the gate is "at least", not "more than".
  const level = Predictor.gate(0.25, 4);
  assert.equal(level.pass, true);
  assert.ok(Math.abs(level.ev) < 1e-12);
});

test('price input limits are market-specific and catch obvious typos', () => {
  assert.equal(Predictor.validatePrice('correctScore', '1.01'), 'Enter a decimal price from 2 to 1000.');
  assert.equal(Predictor.validatePrice('1x2', '1.01'), 'Enter a decimal price from 1.05 to 1000.');
  assert.equal(Predictor.validatePrice('goals', '1.01'), null);
  assert.equal(Predictor.validatePrice('btts', '1.80'), null);
  assert.equal(Predictor.validatePrice('doubleChance', '1.30'), null);
  assert.match(Predictor.validatePrice('goals', 'abc'), /numeric/);
  assert.match(Predictor.validatePrice('goals', ''), /Type/);
  assert.match(Predictor.validatePrice('goals', '1001'), /1000/);
});

test('a pasted Sofascore line gives back the five numbers, and only the ones present', () => {
  const all = Predictor.parseStats('xG 1.48 · xGOT 1.46 · xA 1.03 · Goals prevented 0.85 · Duels won 51.0');
  assert.deepEqual(all, { xg: 1.48, xgot: 1.46, xa: 1.03, gp: 0.85, dw: 51 });

  // xG must never eat xGOT, whichever order the line puts them in.
  assert.deepEqual(Predictor.parseStats('xGOT 2.16, xG 1.10'), { xg: 1.1, xgot: 2.16 });
  assert.deepEqual(Predictor.parseStats('xG 1.10, xGOT 2.16'), { xg: 1.1, xgot: 2.16 });

  // European decimals, a negative goals-prevented figure, and the label Sofascore actually shows.
  assert.deepEqual(Predictor.parseStats('xA 1,53 · Goals prevented -1.40 · Def. contributions 63.2 · Duels won 45,2'),
    { xa: 1.53, gp: -1.4, dw: 45.2 });

  // A partial paste fills what it recognised and says nothing about the rest.
  assert.deepEqual(Predictor.parseStats('def contributions 63.2 duels won 51.0'), { dw: 51 });
  assert.deepEqual(Predictor.parseStats('xG: 1.93 / xGOT: 1.71'), { xg: 1.93, xgot: 1.71 });

  // Nothing to find is an empty object, never NaN or undefined — the page fills only real keys.
  assert.deepEqual(Predictor.parseStats(''), {});
  assert.deepEqual(Predictor.parseStats('Manchester United 2 - 1 Chelsea'), {});
  assert.deepEqual(Predictor.parseStats(null), {});
});

test('a whole lineups block names both teams, and each half is parsed on its own', () => {
  const block = 'Mantova 7.50 | xG 1.48 · xGOT 1.46 | xA 1.03 · Duels won 51.0 '
    + 'Palermo 6.90 | xG 2.16 · xGOT 2.16 | xA 1.53 · Goals prevented 2.17';
  const split = Predictor.parseStatsForTeams(block, 'Mantova', 'Palermo');
  assert.deepEqual(split.home, { xg: 1.48, xgot: 1.46, xa: 1.03, dw: 51 });
  assert.deepEqual(split.away, { xg: 2.16, xgot: 2.16, xa: 1.53, gp: 2.17 });
  // Whichever side comes first in the text is the one that gets the first half.
  const reversed = Predictor.parseStatsForTeams(block, 'Palermo', 'Mantova');
  assert.deepEqual(reversed.home, { xg: 2.16, xgot: 2.16, xa: 1.53, gp: 2.17 });
  assert.deepEqual(reversed.away, { xg: 1.48, xgot: 1.46, xa: 1.03, dw: 51 });
});

test('the team split degrades politely: one name, no name, and names full of punctuation', () => {
  // One team only: that side fills, the other is left empty rather than guessed.
  assert.deepEqual(Predictor.parseStatsForTeams('Mantova xG 1.48', 'Mantova', 'Palermo'),
    { home: { xg: 1.48 }, away: {} });
  // No name at all: nothing is attributed, so the page falls back to the card that was used.
  assert.deepEqual(Predictor.parseStatsForTeams('xG 1.48', 'Mantova', 'Palermo'), { home: {}, away: {} });
  // Team names are not regex-safe: apostrophes, dots and brackets must not break the split.
  assert.deepEqual(Predictor.parseStatsForTeams("H.Be'er sheva xG 1.10 Besiktas xG 1.90", "H.Be'er sheva", 'Besiktas'),
    { home: { xg: 1.1 }, away: { xg: 1.9 } });
  assert.deepEqual(Predictor.parseStatsForTeams('U.Craiova (a) xG 0.90 FCSB xG 1.20', 'U.Craiova (a)', 'FCSB'),
    { home: { xg: 0.9 }, away: { xg: 1.2 } });
  // Case differences are ignored, and a blank name is skipped instead of matching everything.
  assert.deepEqual(Predictor.parseStatsForTeams('MANTOVA xG 1.48 Palermo xG 2.16', 'mantova', ''),
    { home: { xg: 1.48 }, away: {} });
});

// ---- Saying the draw out loud --------------------------------------------------------------
// The draw was the model's top pick in 0.26% of the 101,518 backtested matches (about once in
// 400), so the page states where it stands rather than leaving the visitor to wonder why it
// never appears as a prediction.
test('the draw note reports the gap, the fair price and how rare a draw pick is', () => {
  const note = Predictor.drawNote({ home: 0.462, draw: 0.271, away: 0.267 }, { home: 'Mantova', away: 'Palermo' });
  assert.match(note, /Draw 27\.1%/);
  assert.match(note, /19\.1 points behind Mantova/);
  assert.match(note, /fair price 3\.69/);
  assert.match(note, /once in 400/);
  assert.doesNotMatch(note, /draw-heavy/);
});

test('a draw-heavy read is flagged at the measured threshold', () => {
  const note = Predictor.drawNote({ home: 0.33, draw: 0.305, away: 0.365 }, { home: 'Mantova', away: 'Palermo' });
  assert.match(note, /6\.0 points behind Palermo/);
  assert.match(note, /Draw-heavy read/);
  assert.match(note, /29\.6% of the time/);
  // 29.9% is not the flag; 30.0% is.
  assert.doesNotMatch(Predictor.drawNote({ home: 0.36, draw: 0.299, away: 0.341 }), /Draw-heavy/);
});

test('when the draw really is the pick, the note says so instead of apologising for it', () => {
  const note = Predictor.drawNote({ home: 0.30, draw: 0.38, away: 0.32 }, { home: 'Mantova', away: 'Palermo' });
  assert.match(note, /Draw is the top pick here at 38\.0%/);
  assert.match(note, /fair price 2\.63/);
  assert.match(note, /once in 250/);
  assert.doesNotMatch(note, /points behind/);
});

test('the draw note survives missing names and empty input', () => {
  assert.match(Predictor.drawNote({ home: 0.44, draw: 0.28, away: 0.28 }), /behind the home side/);
  assert.equal(Predictor.drawNote(null, null), 'Draw 0.0% — 0.0 points behind the home side, fair price —. A draw is this model\'s top pick about once in 400 matches, so read it as a price to check, not a prediction.');
});

test('a sweep-time rho never puts a negative probability in the matrix', () => {
  // rho = -0.10 with a lambda above 10 would, unclamped, push tau(0,1) below zero; the clamp
  // keeps every cell usable while the renormalisation absorbs the difference.
  for (const rho of [-0.04, -0.10, -0.16]) {
    const matrix = Predictor.scoreMatrix(12, 3, rho);
    const total = matrix.grid.flat().reduce((sum, p) => sum + p, 0);
    for (const row of matrix.grid) for (const p of row) assert.ok(p >= 0, `negative cell at rho ${rho}`);
    assert.ok(Math.abs(total - 1) < 1e-9, `matrix sums to ${total} at rho ${rho}`);
    assert.ok(matrix.grid[1][1] > Predictor.poisson(1, 12) * Predictor.poisson(1, 3) * 0.5, '1-1 is still usable');
  }
});

test('a team name that contains the other is never cut inside itself', () => {
  const block = 'Manchester United 2.10 | xG 1.90 · xGOT 1.80 · xA 1.40 · Goals prevented 0.30 · Duels won 54.0';
  // Away name sits inside the home name: the whole line belongs to the home team.
  const split = Predictor.parseStatsForTeams(block, 'Manchester United', 'United');
  assert.deepEqual(split.home, { xg: 1.9, xgot: 1.8, xa: 1.4, gp: 0.3, dw: 54 });
  assert.deepEqual(split.away, {}, 'the away card is not filled with the home team\'s numbers');
  // The reverse description: the longer name owns the line.
  const reverse = Predictor.parseStatsForTeams(block, 'United', 'Manchester United');
  assert.deepEqual(reverse.away, { xg: 1.9, xgot: 1.8, xa: 1.4, gp: 0.3, dw: 54 });
  assert.deepEqual(reverse.home, {});
  // When the short name also occurs on its own later in the block, the halves split normally.
  const twice = block + ' | United xG 0.80 · xGOT 0.75';
  const pair = Predictor.parseStatsForTeams(twice, 'Manchester United', 'United');
  assert.deepEqual(pair.home, { xg: 1.9, xgot: 1.8, xa: 1.4, gp: 0.3, dw: 54 });
  assert.deepEqual(pair.away, { xg: 0.8, xgot: 0.75 });
});

test('the default card\'s floors match the README (a drift here breaks the docs)', () => {
  // Mantova vs Palermo defaults from index.html; the README quotes the Needs values.
  const model = Predictor.compute(DEFAULT);
  const top = Predictor.topScorelines(model.grid, 6);
  const needs = top.map(r => Number((100 / (r.p * 100)).toFixed(2)));
  assert.deepEqual(needs, [8.70, 11.84, 11.97, 14.55, 14.73, 15.67]);
  assert.equal(Number((100 / (model.probabilities.awayOrDraw * 100)).toFixed(2)), 1.59, 'X2 needs 1.59');
  const cover = top.reduce((t, r) => t + r.p, 0);
  assert.ok(Math.abs(cover - 0.483) < 0.001, `the six cover ${(cover * 100).toFixed(1)}%`);
});
