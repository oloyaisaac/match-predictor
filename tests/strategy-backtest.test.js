const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { backtest, loadMatches } = require('../scripts/backtest-strategy.js');

const HEADER = 'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,AvgH,AvgD,AvgA,Avg>2.5,Avg<2.5,BTTSYes,BTTSNo';
const ODDS = '1.5,4.0,6.0,1.8,2.0,2.0,1.8';
const REVERSE_ODDS = '3.2,3.4,2.2,2.0,1.8,2.2,1.7';
const TEAMS = ['B', 'C', 'D'];

// A deterministic season: A thrashes everyone 3-0 at home (24 times), beats the away fixtures
// 1-0 (15 reverse games, 1-1 so the league away average stays in range), then a final day with
// two priced matches. After the 30-league/5-venue warm-up, the model is so far above the
// market on A at home that the page's filters flag it and the bet wins at 1.50.
function seasonLines() {
  const lines = [HEADER];
  const date = n => {
    const d = new Date(Date.UTC(2025, 0, 1 + n));
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCFullYear()).slice(2)}`;
  };
  let day = 0;
  const push = (home, away, hg, ag, odds) => lines.push(`E0,${date(day++)},${home},${away},${hg},${ag},${odds}`);
  for (let i = 0; i < 24; i++) push('A', TEAMS[i % 3], 3, 0, ODDS);
  for (let i = 0; i < 15; i++) push(TEAMS[i % 3], 'A', 1, 1, REVERSE_ODDS);
  push('A', 'B', 3, 0, ODDS);           // final day, two matches on one date
  push('C', 'D', 1, 1, REVERSE_ODDS);
  return lines;
}

function writeSeason(dir, swap) {
  const lines = seasonLines();
  if (swap) lines.splice(lines.length - 2, 2, lines[lines.length - 1], lines[lines.length - 2]);
  fs.mkdirSync(path.join(dir, 'eng', '2025'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'eng', '2025', 'E0.csv'), lines.join('\n') + '\n');
  return dir;
}

function matchesFrom(dir) {
  return loadMatches(dir).matches.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

test('the strategy page\'s exact model and filters run walk-forward against prices', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbt-'));
  try {
    writeSeason(dir, false);
    const result = backtest(matchesFrom(dir), { minLeague: 30, minTeam: 5 });
    assert.equal(result.modelErrors, 0);
    assert.equal(result.evaluated, 2, 'both final-day matches clear the warm-up');
    // A at home (3-0, 0-3, 0-3 …) is flagged on home win and BTTS no; the model also
    // over-trusts C at home against a crushed away record, so C-D's home win flags too and
    // loses — an overconfident model flags both sides of the ball, which is the point. The
    // over-2.5 edge lands at 4.9pp with the page's 6-game sample (shrinkage pulls harder
    // than the old cumulative counter did), just under the 5pp filter.
    assert.equal(result.flagged, 4);
    assert.equal(result.groups['home win'].length, 2);
    assert.ok(Math.abs(result.groups['home win'][0].profit - 0.5) < 1e-9, 'a 3-0 win at 1.50 pays +0.5');
    assert.equal(result.groups['home win'][1].profit, -1, 'the overconfident flag loses');
    assert.equal(result.groups['any flagged market'].length, 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('swapping same-day rows changes nothing: the walk-forward is order-free within a date', () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'sbt-a-'));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'sbt-b-'));
  try {
    writeSeason(dirA, false);
    writeSeason(dirB, true);
    const a = backtest(matchesFrom(dirA), { minLeague: 30, minTeam: 5 });
    const b = backtest(matchesFrom(dirB), { minLeague: 30, minTeam: 5 });
    assert.deepEqual(a, b);
  } finally {
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test('the script runs end to end and refuses to run without a data directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbt-c-'));
  const SCRIPT = path.join(__dirname, '..', 'scripts', 'backtest-strategy.js');
  try {
    writeSeason(dir, false);
    const output = execFileSync(process.execPath, [SCRIPT, '--data', dir], { encoding: 'utf8' });
    assert.match(output, /evaluated after warm-up/);
    assert.match(output, /Flagged outcomes: 4/);
    assert.throws(() => execFileSync(process.execPath, [SCRIPT], { encoding: 'utf8', stdio: 'pipe' }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('team inputs stay inside the model\'s 38-match cap across many seasons (rolling venue window)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbt-d-'));
  try {
    // 48 A home thrashings: a cumulative counter reaches n=49 and Strategy.calculate would
    // refuse it; the harness must feed the page what the page would see — the last 6.
    const lines = [HEADER];
    const date = n => {
      const d = new Date(Date.UTC(2025, 0, 1 + n));
      return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCFullYear()).slice(2)}`;
    };
    let day = 0;
    for (let i = 0; i < 48; i++) lines.push(`E0,${date(day++)},A,B,${i < 12 ? 3 : 3},${i < 12 ? 1 : 0},${ODDS}`);
    lines.push(`E0,${date(day++)},A,B,3,0,${ODDS}`);
    fs.mkdirSync(path.join(dir, 'eng', '2025'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'eng', '2025', 'E0.csv'), lines.join('\n') + '\n');
    const result = backtest(matchesFrom(dir), { minLeague: 30, minTeam: 5 });
    assert.equal(result.modelErrors, 0, 'no input exceeds Strategy.calculate\'s caps');
    // Every match from league game 31 on is evaluated (the same two clubs each time); the
    // 3.0-goal league average pushes over 2.5 past the 5pp filter too, so three flags per match.
    assert.equal(result.evaluated, 19);
    assert.equal(result.flagged, 57);
    assert.ok(result.groups['home win'].every(bet => bet.profit === 0.5));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
