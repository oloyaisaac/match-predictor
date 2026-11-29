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
