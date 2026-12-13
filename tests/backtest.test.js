const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'backtest-odds.js');
const HEADER = 'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,B365H,B365D,B365A,MaxH,MaxD,MaxA,AvgH,AvgD,AvgA,Max>2.5,Avg>2.5';

// A synthetic season: four clubs, twelve matches, prices on every row.
function makeSeason(dir) {
  const teams = ['Alpha FC', 'Beta FC', 'Gamma FC', 'Delta FC'];
  const lines = [HEADER];
  const scores = [[2, 1], [0, 0], [3, 2], [1, 1], [2, 0], [1, 3], [0, 2], [2, 2], [1, 0], [4, 1], [0, 1], [1, 2]];
  scores.forEach(([home, away], i) => {
    const homeTeam = teams[i % 2 === 0 ? 0 : 2];
    const awayTeam = teams[i % 2 === 0 ? 1 : 3];
    const result = home > away ? 'H' : home === away ? 'D' : 'A';
    lines.push(`E0,${String(i + 1).padStart(2, '0')}/08/19,${homeTeam},${awayTeam},${home},${away},${result},1.9,3.5,4.2,2.0,3.6,4.4,1.85,3.4,4.1,1.9,1.85`);
  });
  fs.mkdirSync(path.join(dir, 'eng', '2019-2020'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'eng', '2019-2020', 'E0.csv'), lines.join('\n') + '\n');
  return dir;
}

test('the backtest runs end to end on a season of priced matches', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-'));
  try {
    makeSeason(dir);
    const output = execFileSync(process.execPath, [SCRIPT, '--data', dir, '--window', '3', '--min-matches', '1', '--min-league', '2'], { encoding: 'utf8' });
    assert.match(output, /1 season files/);
    assert.match(output, /matches scored/);
    // Every scoring rule is reported, and every price is read.
    assert.match(output, /log loss\s+model \d\.\d+\s+market \d\.\d+/);
    assert.match(output, /model favourite \(all\)/);
    assert.match(output, /market favourite at average price/);
    assert.match(output, /Calibration/);
    // A team never informs its own first match: with four clubs there are only ten scoreable rows.
    const scored = Number(output.match(/(\d+) matches scored/)[1]);
    assert.equal(scored, 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a directory with no price columns scores nothing instead of guessing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-'));
  try {
    fs.mkdirSync(path.join(dir, 'eng'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'eng', 'E0.csv'),
      'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR\nE0,01/08/19,Alpha FC,Beta FC,1,0,H\nE0,02/08/19,Beta FC,Alpha FC,0,2,A\n');
    const output = execFileSync(process.execPath, [SCRIPT, '--data', dir], { encoding: 'utf8' });
    assert.match(output, /0 matches scored/);
    assert.match(output, /2 rows skipped for missing prices/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the script refuses to run without a data directory', () => {
  assert.throws(() => execFileSync(process.execPath, [SCRIPT], { encoding: 'utf8', stdio: 'pipe' }));
});
