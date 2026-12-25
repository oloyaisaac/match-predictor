const { test } = require('node:test');
const assert = require('node:assert/strict');
const Predictions = require('../predictions.js');

const row = (id, probabilities, homeScore, awayScore) => ({
  id, homeTeam: 'H' + id, awayTeam: 'A' + id, matchDate: null,
  probabilities, homeScore, awayScore
});

test('every market settles correctly against the final score', () => {
  const cases = [
    // key, home, away, expected
    ['home', 2, 1, true], ['home', 1, 1, false], ['away', 0, 3, true], ['away', 2, 0, false],
    ['draw', 1, 1, true], ['draw', 2, 2, true], ['draw', 2, 1, false],
    ['homeOrDraw', 1, 1, true], ['homeOrDraw', 0, 1, false], ['awayOrDraw', 1, 1, true], ['awayOrDraw', 2, 0, false],
    ['noDraw', 2, 1, true], ['noDraw', 0, 0, false],
    ['over25', 2, 1, true], ['over25', 2, 0, false], ['under25', 1, 1, true], ['under25', 2, 2, false],
    ['btts', 1, 1, true], ['btts', 3, 0, false], ['btts', 0, 0, false]
  ];
  for (const [key, home, away, expected] of cases) {
    assert.equal(Predictions.settles(key, home, away), expected, `${key} ${home}-${away}`);
  }
  assert.equal(Predictions.settles('nonsense', 1, 0), false);
});

test('percentages are stored exactly as the page prints them', () => {
  assert.equal(Predictions.percent1(0.805), 80.5);
  assert.equal(Predictions.percent1(0.79349), 79.3);
  assert.equal(Predictions.percent1(1), 100);
  assert.equal(Predictions.percent1(0), 0);
});

test('history groups settled predictions by the exact percentage only', () => {
  const rows = [
    row(1, { over25: 80.5 }, 2, 1),
    row(2, { over25: 80.5 }, 0, 0),
    row(3, { over25: 80.4 }, 3, 0),
    row(4, { over25: 80.5 }, 1, 1),
    row(5, { over25: 80.5 }, null, null)
  ];
  const over = Predictions.history(rows, { over25: 0.805 }, 3).find(m => m.key === 'over25');
  assert.equal(over.value, 80.5);
  assert.equal(over.total, 3, 'only settled rows with exactly 80.5 count');
  assert.equal(over.hits, 1);
  assert.equal(over.misses, 2);
  assert.equal(over.enough, true);
  assert.equal(over.matches[0].id, 4, 'most recent match first');
  assert.equal(over.matches[0].hit, false);

  const near = Predictions.history(rows, { over25: 0.804 }, 3).find(m => m.key === 'over25');
  assert.equal(near.total, 1, '80.4 does not borrow from 80.5');
  assert.equal(near.enough, false);
  assert.equal(near.rate, 1);
});

test('history reports every market and waits for three matches before a rate', () => {
  const rows = [
    row(1, { btts: 79.3, home: 45 }, 1, 1),
    row(2, { btts: 79.3, home: 45 }, 2, 2)
  ];
  const history = Predictions.history(rows, { btts: 0.793, home: 0.45 }, 3);
  assert.equal(history.length, Predictions.MARKETS.length);
  const btts = history.find(m => m.key === 'btts');
  assert.equal(btts.total, 2);
  assert.equal(btts.hits, 2);
  assert.equal(btts.enough, false);
  assert.equal(btts.minimum, 3);
  const draw = history.find(m => m.key === 'draw');
  assert.equal(draw.total, 0);
  assert.equal(draw.rate, null);
});

test('summary scores the model pick in each market group', () => {
  const rows = [
    // home wins 2-0: 1X2 right, under 2.5 right, BTTS no right
    row(1, { home: 60, draw: 25, away: 15, over25: 40, under25: 60, btts: 30 }, 2, 0),
    // away wins 3-1: 1X2 wrong (home was favourite), over right, BTTS yes right
    row(2, { home: 55, draw: 25, away: 20, over25: 65, under25: 35, btts: 70 }, 1, 3),
    // unsettled rows are ignored
    row(3, { home: 90, draw: 5, away: 5, over25: 90, under25: 10, btts: 90 }, null, null)
  ];
  const summary = Predictions.summary(rows);
  assert.equal(summary.settled, 2);
  assert.equal(summary.total, 3);
  const byLabel = Object.fromEntries(summary.groups.map(g => [g.label, g]));
  assert.deepEqual({ correct: byLabel['1X2 winner'].correct, total: byLabel['1X2 winner'].total }, { correct: 1, total: 2 });
  assert.deepEqual({ correct: byLabel['Over/Under 2.5'].correct, total: byLabel['Over/Under 2.5'].total }, { correct: 2, total: 2 });
  assert.deepEqual({ correct: byLabel['Both teams to score'].correct, total: byLabel['Both teams to score'].total }, { correct: 2, total: 2 });
});

test('picks break exact ties predictably', () => {
  const picks = Predictions.picks({ probabilities: { home: 40, draw: 40, away: 20, over25: 50, under25: 50, btts: 50 } });
  assert.equal(picks['1X2'], 'home');
  assert.equal(picks.goals, 'over25');
  assert.equal(picks.btts, true);
});

test('groupHistory compares stored percentages without re-rounding them', () => {
  const rows = [
    row(1, { over25: 80.5 }, 2, 1),
    row(2, { over25: 80.5 }, 0, 0),
    row(3, { over25: 80.4 }, 1, 1)
  ];
  const exact = Predictions.groupHistory(rows, { over25: 80.5 }, 3).find(m => m.key === 'over25');
  assert.equal(exact.value, 80.5);
  assert.equal(exact.total, 2);
  assert.equal(exact.hits, 1);
  // The same numbers arriving as fractions must land on the same bucket.
  const fromFractions = Predictions.history(rows, { over25: 0.805 }, 3).find(m => m.key === 'over25');
  assert.deepEqual(
    { value: fromFractions.value, total: fromFractions.total, hits: fromFractions.hits },
    { value: exact.value, total: exact.total, hits: exact.hits }
  );
  const missing = Predictions.groupHistory(rows, {}, 3).find(m => m.key === 'over25');
  assert.equal(missing.total, 0, 'a missing percentage matches nothing');
});

// A settled row that carries everything the model needs, settled at 1-0 (Under 2.5, no BTTS).
const settled = (id, probabilities) => ({ ...row(id, probabilities, 1, 0) });

test('calibration notices a market that says more than it delivers, and damps the fix', () => {
  const rows = [];
  for (let i = 1; i <= 60; i++) rows.push(settled(i, { over25: 70, under25: 30, btts: 70 }));
  const calibration = Predictions.fitCalibration(rows);
  const goals = calibration.groups.goals;
  assert.equal(goals.n, 60);
  assert.ok(Math.abs(goals.said - 0.7) < 1e-9);
  assert.equal(goals.did, 0, 'not one of them went over 2.5');
  assert.ok(goals.delta < 0, 'the correction lowers the price');
  // Damped and capped: the raw gap is 70 points, the applied correction is nowhere near it.
  assert.equal(goals.delta, -Predictions.CALIBRATION_MAX, 'clamped at the ceiling');
  assert.ok(Predictions.deltaPoints(goals.delta) > -15, `${Predictions.deltaPoints(goals.delta).toFixed(1)} points at 50%`);

  const fixed = Predictions.calibrated({ over25: 0.7, under25: 0.3, btts: 0.7, home: 0.5, draw: 0.25, away: 0.25 }, calibration);
  assert.ok(fixed.over25 < 0.7, 'over 2.5 comes down');
  assert.ok(fixed.btts < 0.7, 'btts comes down');
  assert.ok(Math.abs(fixed.over25 + fixed.under25 - 1) < 1e-12, 'over and under still add to 100%');
  assert.equal(fixed.home, 0.5, 'the 1X2 group is left alone: it cannot be biased as a set');
});

test('a short history is left alone, and a well-priced market keeps its price', () => {
  const few = Array.from({ length: 10 }, (_, i) => settled(i + 1, { over25: 70 }));
  const small = Predictions.fitCalibration(few);
  assert.equal(small.groups.goals.delta, 0, 'no correction before the minimum sample');
  assert.equal(small.settled, 10);

  const honest = [];
  for (let i = 1; i <= 100; i++) honest.push(settled(i, { over25: 50 }));
  const balanced = Predictions.fitCalibration(honest.concat(honest.map((r, i) => ({ ...r, id: 1000 + i, homeScore: 3, awayScore: 2 }))));
  assert.ok(Math.abs(balanced.groups.goals.delta) < 0.01, `delta ${balanced.groups.goals.delta}`);

  const empty = Predictions.fitCalibration([]);
  assert.equal(empty.settled, 0);
  assert.equal(empty.groups.goals.delta, 0);
  assert.equal(Predictions.calibrated({ over25: 0.6, btts: 0.4 }, empty).over25, 0.6, 'no calibration is a no-op');
});

test('the calibration reads raw database rows as well as the rows the page receives', () => {
  const raw = [
    { p_over25: 70, p_under25: 30, p_btts: 70, home_score: 1, away_score: 0 },
    { p_over25: 70, p_under25: 30, p_btts: 70, home_score: 2, away_score: 0 }
  ];
  assert.equal(Predictions.fractionOf(raw[0], 'over25'), 0.7, 'stored percentages are read as fractions');
  assert.ok(Math.abs(Predictions.fractionOf({ probabilities: { over25: 0.7 } }, 'over25') - 0.007) < 1e-12);
  const card = Predictions.reportCard(raw);
  const goals = card.find(row => row.key === 'over25');
  assert.equal(goals.n, 2);
  assert.equal(goals.said, 0.7);
  assert.equal(goals.did, 0);
  assert.ok(Math.abs(goals.gap + 0.7) < 1e-9);
});

test('saved percentage boundaries are unambiguous', () => {
  for (const [percent, fraction] of [[0, 0], [0.5, 0.005], [1, 0.01], [100, 1]]) {
    assert.equal(Predictions.fractionOf({ probabilities: { over25: percent } }, 'over25'), fraction);
    assert.equal(Predictions.fractionOf({ p_over25: percent }, 'over25'), fraction);
  }
});

test('a zero delta leaves extreme probabilities untouched (no round-trip squash)', () => {
  const empty = Predictions.fitCalibration([]);
  const extreme = { over25: 0.9995, under25: 0.0005, btts: 0.9995, home: 0.9999 };
  const out = Predictions.calibrated(extreme, empty);
  assert.equal(out.over25, 0.9995, 'no inward pull when no correction applies');
  assert.equal(out.btts, 0.9995);
  assert.equal(out.home, 0.9999);
  // With a real correction the clamp still protects the round-trip.
  const rows = Array.from({ length: 60 }, (_, i) => settled(i + 1, { over25: 70 }));
  const strong = Predictions.fitCalibration(rows);
  const moved = Predictions.calibrated({ over25: 0.9995, under25: 0.0005 }, strong);
  assert.ok(moved.over25 > 0 && moved.over25 < 1 && Number.isFinite(moved.over25));
  assert.ok(Math.abs(moved.over25 + moved.under25 - 1) < 1e-12);
});
