'use strict';
// Walk-forward backtest of the strategy.html model (strategy.js) against real closing prices.
//
// The strategy page's "Model ≥5 pts above market" filter had never been measured — this script
// measures it. It walks each league's season forward: every match on a date is scored against
// the state *before* that date (league home/away averages, each team's venue-specific record),
// then the whole day's results fold in. That is the same discipline research.js applies to its
// own baseline, including the same warm-up (30 league matches before anything is evaluated).
//
// It answers one question: how would flat one-unit bets on the page's flagged outcomes have
// done? No parameter is tuned here and nothing feeds back into the page.
//
// Usage:
//   node scripts/backtest-strategy.js --data <dir of football-data.co.uk csvs> [--json out.json]
//
// The data is football-data.co.uk's free season files (private/research use per their terms):
//   curl -sL -o fd.tgz https://codeload.github.com/jokecamp/FootballData/tar.gz/refs/heads/master
//   tar xzf fd.tgz && node scripts/backtest-strategy.js --data FootballData-master/football-data.co.uk

const fs = require('fs');
const path = require('path');
const Research = require('../research.js');
const Strategy = require('../strategy.js');

// Column names moved over the years (Betbrain before 2012, then Max/Avg), so read either.
const alias = (row, names) => {
  for (const name of names) {
    const value = Number(row[name]);
    if (Number.isFinite(value) && value > 1) return value;
  }
  return null;
};

function readCsv(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  try {
    return Research.parseCSV(text);
  } catch {
    // A file without the required columns (or a header-only season file) falls back to the
    // plain split, so an unusual layout degrades instead of aborting the whole run.
  }
  const lines = text.split(/\r?\n/).filter(line => line.trim().length);
  if (lines.length < 2) return [];
  const header = lines[0].split(',').map(name => name.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(',');
    const row = {};
    for (let c = 0; c < header.length; c++) row[header[c]] = (cells[c] || '').trim();
    rows.push(row);
  }
  return rows;
}

function loadMatches(dir) {
  const files = [];
  const walk = where => {
    for (const entry of fs.readdirSync(where, { withFileTypes: true })) {
      const full = path.join(where, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.toLowerCase().endsWith('.csv')) files.push(full);
    }
  };
  walk(dir);

  const seen = new Set();
  const matches = [];
  let skippedNoOdds = 0;
  for (const file of files) {
    const relative = path.relative(dir, file).split(path.sep);
    const country = relative[0];
    for (const row of readCsv(file)) {
      const division = (row.Div || '').trim() || path.basename(file, '.csv').replace(/\s*\(\d+\)/, '');
      const league = country + '/' + division;
      const home = (row.HomeTeam || row['Home Team'] || '').trim();
      const away = (row.AwayTeam || row['Away Team'] || '').trim();
      const fthg = Number(row.FTHG), ftag = Number(row.FTAG);
      const date = Research.dateKey(String(row.Date || '').trim());
      if (!home || !away || !date || !Number.isFinite(fthg) || !Number.isFinite(ftag)) continue;
      // Complete sets only, in one of the documented column generations. A partial set is
      // skipped for betting (the match still updates the statistics).
      const odds = {
        h: alias(row, ['AvgH', 'BbAvH', 'B365H']),
        d: alias(row, ['AvgD', 'BbAvD', 'B365D']),
        a: alias(row, ['AvgA', 'BbAvA', 'B365A']),
        over: alias(row, ['Avg>2.5', 'BbAv>2.5', 'B365>2.5']),
        under: alias(row, ['Avg<2.5', 'BbAv<2.5', 'B365<2.5']),
        bttsYes: alias(row, ['BTTSYes', 'BbMxYes']),
        bttsNo: alias(row, ['BTTSNo', 'BbMxNo'])
      };
      const key = [league, date, home, away].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({ league, date, home, away, fthg, ftag, odds });
    }
  }
  return { matches, files: files.length, skippedNoOdds };
}

// One unit per flagged outcome, flat staking, settled at the price used for the comparison.
const summarise = bets => {
  if (!bets.length) return { bets: 0, profit: 0, roi: null, ci: null };
  const profits = bets.map(b => b.profit);
  const profit = profits.reduce((sum, p) => sum + p, 0);
  const mean = profit / bets.length;
  const variance = profits.reduce((sum, p) => sum + (p - mean) ** 2, 0) / Math.max(1, bets.length - 1);
  const sd = Math.sqrt(variance);
  const ci = 1.96 * sd / Math.sqrt(bets.length);
  return { bets: bets.length, profit, roi: profit / bets.length, ci };
};

// The walk-forward itself: every match on a date is scored against the pre-date state, then
// the whole day's results fold in. Team inputs are the LAST 6 venue games (the page's
// "Matches sampled" 5/6/10), not season totals — a cumulative counter would sail past the
// model's 38-match input cap after a few seasons and misstate what the page is fed.
// Exposed for tests; main() only wires the CLI around it.
function backtest(matches, { minLeague = 30, minTeam = 5, sample = 6 } = {}) {
  const state = new Map();     // league -> { matches, homeGoals, awayGoals, teams: Map }
  const team = (s, name) => {
    if (!s.teams.has(name)) s.teams.set(name, { home: [], away: [] });
    return s.teams.get(name);
  };
  const venue = games => {
    const last = games.slice(-sample);
    return {
      n: last.length,
      scored: last.reduce((t, g) => t + g.for, 0) / last.length,
      conceded: last.reduce((t, g) => t + g.against, 0) / last.length
    };
  };

  const groups = { 'any flagged market': [] };
  let evaluated = 0, flagged = 0, modelErrors = 0;

  let start = 0;
  while (start < matches.length) {
    let end = start + 1;
    while (end < matches.length && matches[end].date === matches[start].date) end++;

    // Phase A — evaluate every match of the date against the pre-date state.
    for (let k = start; k < end; k++) {
      const match = matches[k];
      const s = state.get(match.league) || { matches: 0, homeGoals: 0, awayGoals: 0, teams: new Map() };
      state.set(match.league, s);
      const h = team(s, match.home), a = team(s, match.away);
      if (s.matches < minLeague || h.home.length < minTeam || a.away.length < minTeam) continue;

      const leagueHome = s.homeGoals / s.matches;
      const leagueAway = s.awayGoals / s.matches;
      if (leagueHome < 0.2 || leagueHome > 5 || leagueAway < 0.2 || leagueAway > 5) continue;
      const input = { leagueHome, leagueAway, home: venue(h.home), away: venue(a.away) };
      let result;
      try { result = Strategy.calculate(input); } catch { modelErrors++; continue; }
      evaluated++;

      const outcome = match.fthg > match.ftag ? 0 : match.fthg === match.ftag ? 1 : 2;
      const totalGoals = match.fthg + match.ftag;
      const actual = [[outcome === 0, outcome === 1, outcome === 2], [totalGoals >= 3, totalGoals <= 2], [match.fthg > 0 && match.ftag > 0, !(match.fthg > 0 && match.ftag > 0)]];
      const oddsGroups = [
        match.odds.h && match.odds.d && match.odds.a ? [match.odds.h, match.odds.d, match.odds.a] : null,
        match.odds.over && match.odds.under ? [match.odds.over, match.odds.under] : null,
        match.odds.bttsYes && match.odds.bttsNo ? [match.odds.bttsYes, match.odds.bttsNo] : null
      ];
      const names = [['home win', 'draw', 'away win'], ['over 2.5', 'under 2.5'], ['BTTS yes', 'BTTS no']];

      oddsGroups.forEach((odds, i) => {
        if (!odds) return;
        let comparison;
        try { comparison = Strategy.compare(result.probabilities[i], odds, true); } catch { return; }
        comparison.forEach((c, j) => {
          if (!c.flag) return;
          flagged++;
          const profit = actual[i][j] ? odds[j] - 1 : -1;
          groups[names[i][j]] = groups[names[i][j]] || [];
          groups[names[i][j]].push({ profit, price: odds[j], league: match.league });
          groups['any flagged market'].push({ profit, price: odds[j], league: match.league });
        });
      });
    }

    // Phase B — fold the whole day's results in.
    for (let k = start; k < end; k++) {
      const match = matches[k];
      const s = state.get(match.league);
      const h = team(s, match.home), a = team(s, match.away);
      s.matches += 1;
      s.homeGoals += match.fthg;
      s.awayGoals += match.ftag;
      h.home.push({ for: match.fthg, against: match.ftag });
      a.away.push({ for: match.ftag, against: match.fthg });
    }
    start = end;
  }
  return { evaluated, flagged, modelErrors, groups };
}

function main() {
  const args = process.argv.slice(2);
  const get = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const dir = get('--data');
  const outJson = get('--json');
  const MIN_LEAGUE = Number(get('--min-league')) || 30;   // research.js's warm-up
  const MIN_TEAM = Number(get('--min-team')) || 5;        // the page's sample filter

  if (!dir) {
    console.error('Need --data <directory of football-data.co.uk season csvs>.');
    process.exit(2);
  }

  const { matches, files, skippedNoOdds } = loadMatches(dir);
  matches.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const { evaluated, flagged, modelErrors, groups } = backtest(matches, { minLeague: MIN_LEAGUE, minTeam: MIN_TEAM });

  const fmt = (value, digits = 1) => (value * 100).toFixed(digits) + '%';
  const line = (label, stats) => `${label.padEnd(30)} ${String(stats.bets).padStart(7)}  ${stats.roi === null ? '     —' : fmt(stats.roi).padStart(8)}  ${stats.profit.toFixed(1).padStart(9)}  ${stats.ci === null ? '   —' : '±' + fmt(stats.ci).padStart(6)}`;

  console.log(`strategy.js walk-forward — ${files} season files, ${matches.length} matches read, ${evaluated} evaluated after warm-up` +
    (skippedNoOdds ? `, ${skippedNoOdds} rows skipped for missing odds` : '') + (modelErrors ? `, ${modelErrors} model errors` : ''));
  console.log(`Warm-up: ${MIN_LEAGUE} league matches and ${MIN_TEAM} venue games per team; team inputs use each side's last 6 venue games (the page's "Matches sampled"); every match on a date is evaluated before that date folds in.`);
  console.log(`Flagged outcomes: ${flagged}. Flat one unit per flag, at the price used for the comparison.`);
  console.log('');
  console.log(`${'market'.padEnd(30)} ${'bets'.padStart(7)}  ${'ROI'.padStart(8)}  ${'profit'.padStart(9)}  ${'±95%'.padStart(6)}`);
  for (const [label, bets] of Object.entries(groups).sort((x, y) => y[1].length - x[1].length)) {
    console.log('   ' + line(label, summarise(bets)));
  }
  console.log('\nNothing here is tuned or validated. A positive ROI on this history would still be one sample; a negative one is a reason not to bet the flags.');

  if (outJson) {
    const plain = {};
    for (const [label, bets] of Object.entries(groups)) plain[label] = summarise(bets);
    fs.writeFileSync(outJson, JSON.stringify({ matches: matches.length, evaluated, flagged, modelErrors, markets: plain }, null, 2));
    console.log(`\n   JSON written to ${outJson}`);
  }
}

if (require.main === module) main();
else module.exports = { loadMatches, summarise, backtest };
