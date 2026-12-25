const { test } = require('node:test');
const assert = require('node:assert/strict');
const Predictor = require('../predictor.js');

test('a pasted list of scores is read in the shapes people actually copy', () => {
  const block = [
    'Mantova 2-1 Palermo',
    'Levante v Racing 1 - 1',
    '13/12 Besiktas 3:0 Antalyaspor (FT)',
    '2025-12-13 OFI 0–0 Anderlecht',
    'Brighton & Hove Albion 1-0 Chelsea',
    '',
    'Matchday 14 results'
  ].join('\n');
  assert.deepEqual(Predictor.parseResults(block), [
    { home: 'Mantova', away: 'Palermo', homeScore: 2, awayScore: 1 },
    { home: 'Levante', away: 'Racing', homeScore: 1, awayScore: 1 },
    { home: 'Besiktas', away: 'Antalyaspor', homeScore: 3, awayScore: 0 },
    { home: 'OFI', away: 'Anderlecht', homeScore: 0, awayScore: 0 },
    { home: 'Brighton & Hove Albion', away: 'Chelsea', homeScore: 1, awayScore: 0 }
  ]);
  // Semicolons work too, and a line without a score is skipped rather than guessed at.
  assert.deepEqual(Predictor.parseResults('A 1-0 B; C 0-2 D'), [
    { home: 'A', away: 'B', homeScore: 1, awayScore: 0 },
    { home: 'C', away: 'D', homeScore: 0, awayScore: 2 }
  ]);
  assert.deepEqual(Predictor.parseResults('no score here'), []);
  assert.deepEqual(Predictor.parseResults(''), []);
  assert.deepEqual(Predictor.parseResults(null), []);
});

test('scores are paired with the rows this browser owns, and the goals follow the row', () => {
  const rows = [
    { id: 1, homeTeam: 'Mantova', awayTeam: 'Palermo', homeScore: null, mine: true },
    { id: 2, homeTeam: 'Levante', awayTeam: 'Racing', homeScore: null, mine: true }
  ];
  const plan = Predictor.pairResults(rows, Predictor.parseResults('Mantova 2-1 Palermo\nLevante v Racing 1-1'));
  assert.deepEqual(plan.pairs, [
    { id: 1, homeTeam: 'Mantova', awayTeam: 'Palermo', homeScore: 2, awayScore: 1 },
    { id: 2, homeTeam: 'Levante', awayTeam: 'Racing', homeScore: 1, awayScore: 1 }
  ]);
  assert.deepEqual([plan.already, plan.blocked, plan.unmatched], [[], [], []]);
});

test('a line pasted the other way round still settles the row, with the goals swapped', () => {
  const rows = [{ id: 7, homeTeam: 'Mantova', awayTeam: 'Palermo', homeScore: null, mine: true }];
  const plan = Predictor.pairResults(rows, Predictor.parseResults('Palermo 1-3 Mantova'));
  assert.deepEqual(plan.pairs, [{ id: 7, homeTeam: 'Mantova', awayTeam: 'Palermo', homeScore: 3, awayScore: 1 }]);
});

test('settled rows, other browsers and unknown fixtures are reported, never written', () => {
  const rows = [
    { id: 1, homeTeam: 'Mantova', awayTeam: 'Palermo', homeScore: 0, awayScore: 0, mine: true },
    { id: 2, homeTeam: 'Levante', awayTeam: 'Racing', homeScore: null, mine: false },
    { id: 3, homeTeam: 'OFI', awayTeam: 'Anderlecht', homeScore: null, mine: true }
  ];
  const plan = Predictor.pairResults(rows, Predictor.parseResults(
    'Mantova 2-1 Palermo\nLevante 1-1 Racing\nBesiktas 3-0 Antalyaspor'
  ));
  assert.deepEqual(plan.pairs, []);
  assert.deepEqual(plan.already.map(x => x.row.id), [1]);
  assert.deepEqual(plan.blocked.map(x => x.row.id), [2]);
  assert.deepEqual(plan.unmatched.map(x => x.home), ['Besiktas']);
  // The third saved row was simply not in the paste.
  assert.equal(plan.pairs.length + plan.already.length + plan.blocked.length + plan.unmatched.length, 3);
});

test('one pasted line settles one row, and near-miss names never write to the wrong row', () => {
  const rows = [
    { id: 1, homeTeam: 'Manchester United', awayTeam: 'Chelsea', homeScore: null, mine: true },
    { id: 2, homeTeam: 'H.Be\'er sheva', awayTeam: 'Besiktas', homeScore: null, mine: true }
  ];
  // "Manchester City" must not fall into the Manchester United row.
  const plan = Predictor.pairResults(rows, Predictor.parseResults(
    'Manchester City 1-0 Chelsea\nMantova 2-1 Palermo\nMantova 3-1 Palermo\nHapoel Be\'er Sheva 0-2 Besiktas'
  ));
  assert.deepEqual(plan.pairs.map(x => x.id), [2], 'only the row whose club really matched');
  assert.deepEqual(plan.pairs[0], { id: 2, homeTeam: 'H.Be\'er sheva', awayTeam: 'Besiktas', homeScore: 0, awayScore: 2 });
  assert.equal(plan.unmatched.length, 3);
});

test('a pasted line that matches more than one saved row is reported, never written', () => {
  const rows = [
    { id: 1, homeTeam: 'Arsenal', awayTeam: 'Bayern', homeScore: null, mine: true },
    { id: 2, homeTeam: 'Arsenal', awayTeam: 'Bayern Munich', homeScore: null, mine: true },
    { id: 3, homeTeam: 'Levante', awayTeam: 'Racing', homeScore: null, mine: true }
  ];
  // "Bayern" sits inside "Bayern Munich", so both Arsenal rows claim the line and neither may
  // be written to: a guess here would put one match's score into another club's row.
  const plan = Predictor.pairResults(rows, Predictor.parseResults('Arsenal 2-1 Bayern'));
  assert.deepEqual(plan.pairs, [], 'nothing is written when the pairing is a guess');
  assert.equal(plan.ambiguous.length, 1);
  assert.deepEqual(plan.ambiguous[0].rows.map(r => r.id), [1, 2]);
  assert.deepEqual(plan.unmatched, []);
  // A line only one row claims still settles normally.
  const other = Predictor.pairResults(rows, Predictor.parseResults('Levante 2-0 Racing'));
  assert.deepEqual(other.pairs, [{ id: 3, homeTeam: 'Levante', awayTeam: 'Racing', homeScore: 2, awayScore: 0 }]);
  assert.deepEqual(other.ambiguous, []);
});
