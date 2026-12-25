'use strict';
// Backtest of the home-page model against real closing prices.
//
// The page's model needs five inputs per match, which nobody has for a decade of history. This
// script feeds it the closest honest substitute — each team's goals scored in its last six
// matches, and its goals conceded turned into the goals-prevented shape the model expects — then
// scores the output against the real best-of-market and average closing prices in the
// football-data.co.uk season files.
//
// It answers three questions:
//   1. Does the model beat the market's own probabilities (log loss / Brier, devigged)?
//   2. Does betting its favourite at the best available price make money?
//   3. How much is simply shopping for the best price worth, with no model at all?
//
// Usage:
//   node scripts/backtest-odds.js --data <dir of football-data.co.uk csvs> [--json out.json]
//                                  [--report reports/odds-backtest.md]
//                                  [--window 6] [--min-matches 3] [--min-league 20]
//                                  [--rho-grid "-0.16,-0.10,-0.04,0.02"]
//
// The data: football-data.co.uk publishes the season files free, with 1X2 and Over/Under closing
// prices. A mirror that is easy to pull from a sandbox:
//   curl -sL -o fd.tgz https://codeload.github.com/jokecamp/FootballData/tar.gz/refs/heads/master
//   tar xzf fd.tgz && node scripts/backtest-odds.js --data FootballData-master/football-data.co.uk

const fs = require('fs');
const path = require('path');
const Predictor = require('../predictor.js');
const Research = require('../research.js');

// Defaults, overridable with --window / --min-matches / --min-league so a small sample can be
// exercised (the tests do exactly that).
let WINDOW = 6;            // the sample the page asks for
let MIN_MATCHES = 3;       // below this a team has no usable form
let MIN_LEAGUE = 20;       // league average needs some body before it means anything
const LG_XA = 1.0;         // neutral: the model blends xA by ratio, so 1.0 leaves xG alone
const LG_DW = 45;          // neutral duels figure; the defensive index ignores it when it matches
const LG_GP = 1.0;         // goals prevented measured against a 1.0 baseline

// Column names moved over the years (Betbrain before 2012, then Max/Avg), so read either.
const alias = (row, names) => {
  for (const name of names) {
    const value = Number(row[name]);
    if (Number.isFinite(value) && value > 1) return value;
  }
  return null;
};

function parseDate(raw) {
  const text = String(raw || '').trim();
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!match) return null;
  const year = Number(match[3]) < 100 ? 2000 + Number(match[3]) : Number(match[3]);
  return new Date(Date.UTC(year, Number(match[2]) - 1, Number(match[1])));
}

function readCsv(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  try {
    // Quote-aware and validated against the required columns whenever they are present.
    return Research.parseCSV(text);
  } catch {
    // A file without the required column names (or a header-only season file) falls back to
    // the plain split, so an unusual layout degrades instead of aborting the whole run.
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
      const date = parseDate(row.Date);
      if (!home || !away || !date || !Number.isFinite(fthg) || !Number.isFinite(ftag)) continue;
      const price = {
        h: alias(row, ['MaxH', 'BbMxH', 'B365H']),
        d: alias(row, ['MaxD', 'BbMxD', 'B365D']),
        a: alias(row, ['MaxA', 'BbMxA', 'B365A']),
        avgH: alias(row, ['AvgH', 'BbAvH']),
        avgD: alias(row, ['AvgD', 'BbAvD']),
        avgA: alias(row, ['AvgA', 'BbAvA']),
        b365H: alias(row, ['B365H']), b365D: alias(row, ['B365D']), b365A: alias(row, ['B365A']),
        over: alias(row, ['Max>2.5', 'BbMx>2.5', 'B365>2.5']),
        avgOver: alias(row, ['Avg>2.5', 'BbAv>2.5'])
      };
      if (!price.h || !price.d || !price.a) { skippedNoOdds++; continue; }
      // The division is part of the key: two divisions can share a club name on the same day.
      const key = [league, date.toISOString().slice(0, 10), home, away].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({ league, date, home, away, fthg, ftag, price });
    }
  }
  return { matches, files: files.length, skippedNoOdds };
}

// Tidy a price triple into probabilities by removing the bookmaker's margin.
function devig(h, d, a) {
  const sums = [1 / h, 1 / d, 1 / a];
  const total = sums[0] + sums[1] + sums[2];
  return [sums[0] / total, sums[1] / total, sums[2] / total];
}

const band = price => {
  if (!price) return '—';
  if (price < 1.5) return '1.20–1.49';
  if (price < 1.8) return '1.50–1.79';
  if (price < 2.2) return '1.80–2.19';
  if (price < 2.8) return '2.20–2.79';
  if (price < 3.5) return '2.80–3.49';
  if (price < 5) return '3.50–4.99';
  if (price < 8) return '5.00–7.99';
  return '8.00+';
};

function summarise(bets) {
  if (!bets.length) return { bets: 0, profit: 0, roi: 0, sd: 0, ci: 0, staked: 0 };
  const profits = bets.map(b => b.profit);
  const staked = bets.reduce((sum, b) => sum + b.stake, 0);
  const profit = profits.reduce((sum, p) => sum + p, 0);
  const mean = profit / bets.length;
  const variance = profits.reduce((sum, p) => sum + (p - mean) ** 2, 0) / Math.max(1, bets.length - 1);
  const sd = Math.sqrt(variance);
  const ci = 1.96 * sd / Math.sqrt(bets.length) / (staked / bets.length);
  return { bets: bets.length, profit, staked, roi: profit / staked, sd, ci };
}

function main() {
  const args = process.argv.slice(2);
  const get = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const dir = get('--data');
  if (get('--window')) WINDOW = Number(get('--window'));
  if (get('--min-matches')) MIN_MATCHES = Number(get('--min-matches'));
  if (get('--min-league')) MIN_LEAGUE = Number(get('--min-league'));
  const outJson = get('--json');
  // --report [path] writes exactly what the console shows (default reports/odds-backtest.md),
  // so the "full write-up" the README points at is this output, not a separate summary.
  const reportPath = args.includes('--report') ? (get('--report') || 'reports/odds-backtest.md') : null;
  const reportLines = [];
  if (!dir) {
    console.error('Need --data <directory of football-data.co.uk season csvs>.');
    process.exit(2);
  }

  const { matches, files, skippedNoOdds } = loadMatches(dir);
  matches.sort((a, b) => a.date - b.date);

  // ---- Rolling features, built only from what was known before each kickoff ----
  const history = new Map();          // team key -> [{ gf, ga }]
  const leagueTotals = new Map();     // league -> { matches, goals }
  const rows = [];
  let errors = 0;

  // Every match on a date is evaluated against the state *before* that date, and the whole
  // day's results fold in afterwards. Processing row by row would let a later kickoff's
  // features include an earlier same-day result from file order (team windows and, more
  // importantly, the shared league averages) — a lookahead the "only what was known before
  // kickoff" claim forbids. The in-browser lab already works this way, with a test pinning it.
  let start = 0;
  while (start < matches.length) {
    let end = start + 1;
    while (end < matches.length && +matches[end].date === +matches[start].date) end++;
    const todays = [];
    for (let k = start; k < end; k++) {
      const match = matches[k];
      const homeKey = match.league + '|' + match.home;
      const awayKey = match.league + '|' + match.away;
      const homePast = history.get(homeKey) || [];
      const awayPast = history.get(awayKey) || [];
      const totals = leagueTotals.get(match.league) || { matches: 0, goals: 0 };

      if (homePast.length >= MIN_MATCHES && awayPast.length >= MIN_MATCHES && totals.matches >= MIN_LEAGUE) {
        const lgXg = totals.goals / (2 * totals.matches);   // goals per team per match
        const mean = list => list.reduce((sum, m) => sum + m, 0) / list.length;
        const last = (list, field) => mean(list.slice(-WINDOW).map(m => m[field]));
        const inputs = {
          h_xg: last(homePast, 'gf'), h_xgot: last(homePast, 'gf'), h_xa: LG_XA,
          h_gp: LG_GP + (lgXg - last(homePast, 'ga')), h_dw: LG_DW,
          a_xg: last(awayPast, 'gf'), a_xgot: last(awayPast, 'gf'), a_xa: LG_XA,
          a_gp: LG_GP + (lgXg - last(awayPast, 'ga')), a_dw: LG_DW,
          lg_xg: lgXg, lg_xgot: lgXg, lg_xa: LG_XA, lg_gp: LG_GP, lg_dw: LG_DW, lg_n: WINDOW
        };
        const model = Predictor.compute(inputs);
        if (model.error) errors++;
        else rows.push({ match, probs: model.probabilities, lgXg, inputs });
      }
      todays.push({ match, homeKey, awayKey, homePast, awayPast });
    }
    // Fold the whole day in after every match on it was evaluated.
    for (const { match, homeKey, awayKey, homePast, awayPast } of todays) {
      homePast.push({ gf: match.fthg, ga: match.ftag });
      awayPast.push({ gf: match.ftag, ga: match.fthg });
      history.set(homeKey, homePast);
      history.set(awayKey, awayPast);
      const totals = leagueTotals.get(match.league) || { matches: 0, goals: 0 };
      leagueTotals.set(match.league, { matches: totals.matches + 1, goals: totals.goals + match.fthg + match.ftag });
    }
    start = end;
  }

  // ---- Scores ----
  const threeWay = { modelLogLoss: 0, marketLogLoss: 0, modelBrier: 0, marketBrier: 0, n: 0, modelHits: 0, marketHits: 0, agree: 0, agreeHits: 0 };
  const calibration = [];             // model probability vs how often it happened
  const outcomeBias = [{ sum: 0, hits: 0 }, { sum: 0, hits: 0 }, { sum: 0, hits: 0 }];
  let overSum = 0, overHits = 0, marketOverSum = 0, marketOverN = 0;
  const drawModel = [], drawMarket = [], drawActual = [];
  const drawBrier = { model: 0, market: 0 };
  let modelDrawTop = 0, marketDrawTop = 0, bothDrawTop = 0;
  const drawTopBets = [];
  const actualDrawPick = { home: 0, draw: 0, away: 0 };
  const threeWayCal = new Map();
  const overCal = new Map();
  const bets = {
    modelTopAtBest: [],
    modelTopWhenAgrees: [],
    modelTopWhenDisagrees: [],
    marketTopAtBest: [],
    marketTopAtAverage: [],
    marketTopAtB365: [],
    modelTopPerLeague: [],
    value3way: [],
    valueHome: [],
    valueDraw: [],
    valueAway: [],
    valueOver: [],
    overModel: [],
    overValue: []
  };
  const bandTally = new Map();

  for (const { match, probs: p } of rows) {
    void 0;
    const outcome = match.fthg > match.ftag ? 0 : match.fthg === match.ftag ? 1 : 2;
    const market = devig(match.price.h, match.price.d, match.price.a);
    const modelThree = [p.home, p.draw, p.away];
    threeWay.modelLogLoss += -Math.log(Math.max(1e-9, modelThree[outcome]));
    threeWay.marketLogLoss += -Math.log(Math.max(1e-9, market[outcome]));
    for (let k = 0; k < 3; k++) {
      const hit = k === outcome ? 1 : 0;
      threeWay.modelBrier += (modelThree[k] - hit) ** 2;
      threeWay.marketBrier += (market[k] - hit) ** 2;
    }
    threeWay.n++;
    for (let k = 0; k < 3; k++) { outcomeBias[k].sum += modelThree[k]; outcomeBias[k].hits += k === outcome ? 1 : 0; }
    const modelPick = modelThree.indexOf(Math.max(...modelThree));
    const marketPick = market.indexOf(Math.max(...market));
    if (modelPick === outcome) threeWay.modelHits++;
    if (marketPick === outcome) threeWay.marketHits++;
    if (modelPick === marketPick) { threeWay.agree++; if (modelPick === outcome) threeWay.agreeHits++; }

    // Calibration buckets for the three-way and for Over 2.5.
    for (let k = 0; k < 3; k++) {
      const bucket = Math.min(9, Math.floor(modelThree[k] * 10));
      const cell = threeWayCal.get(bucket) || { n: 0, sum: 0, hits: 0 };
      cell.n++; cell.sum += modelThree[k]; cell.hits += k === outcome ? 1 : 0;
      threeWayCal.set(bucket, cell);
    }
    // ---- The draw, studied on its own: can this model ever say "draw"? ----
    const isDraw = outcome === 1 ? 1 : 0;
    drawModel.push(p.draw); drawMarket.push(market[1]); drawActual.push(isDraw);
    drawBrier.model += (p.draw - isDraw) ** 2;
    drawBrier.market += (market[1] - isDraw) ** 2;
    const modelTopIsDraw = modelPick === 1;
    const marketTopIsDraw = marketPick === 1;
    if (modelTopIsDraw) modelDrawTop++;
    if (marketTopIsDraw) marketDrawTop++;
    if (modelTopIsDraw && marketTopIsDraw) bothDrawTop++;
    if (modelTopIsDraw) drawTopBets.push({ profit: isDraw ? match.price.d - 1 : -1, stake: 1, price: match.price.d });
    if (isDraw) actualDrawPick[['home', 'draw', 'away'][modelPick]]++;

    const overHit = match.fthg + match.ftag >= 3 ? 1 : 0;
    overSum += p.over25; overHits += overHit;
    if (match.price.over) { marketOverSum += 1 / match.price.over; marketOverN++; }
    const overBucket = Math.min(9, Math.floor(p.over25 * 10));
    const overCell = overCal.get(overBucket) || { n: 0, sum: 0, hits: 0 };
    overCell.n++; overCell.sum += p.over25; overCell.hits += overHit;
    overCal.set(overBucket, overCell);
    calibration.push(p.home);

    // ---- Bets, all settled at flat 1 unit at the best available closing price ----
    const prices = [match.price.h, match.price.d, match.price.a];
    const bestPick = prices[modelPick];
    const stake = 1;
    const modelTopBet = { profit: (modelPick === outcome ? bestPick - 1 : -1) * stake, stake, price: bestPick, league: match.league };
    bets.modelTopAtBest.push(modelTopBet);
    const bucket = bandTally.get(band(bestPick)) || { n: 0, profit: 0 };
    bucket.n++; bucket.profit += modelTopBet.profit; bandTally.set(band(bestPick), bucket);

    const marketPickBet = { profit: (marketPick === outcome ? prices[marketPick] - 1 : -1), stake, price: prices[marketPick] };
    bets.marketTopAtBest.push(marketPickBet);
    if (match.price.b365H) {
      const b365 = [match.price.b365H, match.price.b365D, match.price.b365A];
      bets.marketTopAtB365.push({ profit: marketPick === outcome ? b365[marketPick] - 1 : -1, stake, price: b365[marketPick] });
    }
    const avgPrices = [match.price.avgH, match.price.avgD, match.price.avgA];
    if (avgPrices[marketPick]) {
      bets.marketTopAtAverage.push({ profit: (marketPick === outcome ? avgPrices[marketPick] - 1 : -1), stake, price: avgPrices[marketPick] });
    }
    bets.modelTopPerLeague.push({ ...modelTopBet, league: match.league });
    if (modelPick === marketPick) bets.modelTopWhenAgrees.push(modelTopBet);
    else bets.modelTopWhenDisagrees.push(modelTopBet);

    // Value rule: back any leg whose model probability beats the price by the threshold.
    for (let k = 0; k < 3; k++) {
      const edge = modelThree[k] * prices[k];
      if (edge >= 1.05) {
        const bet = { profit: (k === outcome ? prices[k] - 1 : -1), stake, price: prices[k], edge, leg: k };
        bets.value3way.push(bet);
        (k === 0 ? bets.valueHome : k === 1 ? bets.valueDraw : bets.valueAway).push(bet);
      }
    }
    if (match.price.over) {
      const overBet = { profit: (overHit ? match.price.over - 1 : -1), stake, price: match.price.over };
      bets.overModel.push(overBet);
      if (p.over25 > 0.5) bets.overValue.push(overBet);
      if (p.over25 * match.price.over >= 1.05) bets.valueOver.push({ ...overBet, edge: p.over25 * match.price.over });
    }
  }

  const fmt = (value, digits = 1) => (value * 100).toFixed(digits) + '%';
  const line = (label, stats) => `${label.padEnd(34)} ${String(stats.bets).padStart(7)}  ${fmt(stats.roi).padStart(8)}  ${stats.profit.toFixed(1).padStart(9)}  ±${fmt(stats.ci).padStart(6)}`;
  const print = text => { console.log(text); reportLines.push(text); };

  print(`\nfootball-data.co.uk closing prices — ${files} season files, ${rows.length} matches scored` +
    (skippedNoOdds ? ` (${skippedNoOdds} rows skipped for missing prices)` : '') + (errors ? `, ${errors} model errors` : ''));
  print(`Leagues: ${[...new Set(rows.map(r => r.match.league.replace(/\/.*/, '')))].join(', ')}`);
  if (rows.length) {
    print(`Seasons: ${rows[0].match.date.toISOString().slice(0, 10)} → ${rows[rows.length - 1].match.date.toISOString().slice(0, 10)}`);
  } else {
    print('\nNo match had enough history to score, so there is nothing to report. Loosen --min-matches /');
    print('--min-league, or check that the files carry FTHG, FTAG and 1X2 prices.');
    return;
  }

  print(`\n1) Is the model better than the closing line?  (n = ${threeWay.n})`);
  print(`   log loss   model ${(threeWay.modelLogLoss / threeWay.n).toFixed(4)}   market ${(threeWay.marketLogLoss / threeWay.n).toFixed(4)}   ${threeWay.modelLogLoss < threeWay.marketLogLoss ? 'MODEL WINS' : 'MARKET WINS'}`);
  print(`   Brier      model ${(threeWay.modelBrier / threeWay.n).toFixed(4)}   market ${(threeWay.marketBrier / threeWay.n).toFixed(4)}   ${threeWay.modelBrier < threeWay.marketBrier ? 'MODEL WINS' : 'MARKET WINS'}`);
  print(`   top pick   model ${fmt(threeWay.modelHits / threeWay.n)}   market ${fmt(threeWay.marketHits / threeWay.n)}`);
  print(`   they agree on ${fmt(threeWay.agree / threeWay.n)} of matches, and the pick lands ${fmt(threeWay.agreeHits / Math.max(1, threeWay.agree))} of those`);

  const names = ['home', 'draw', 'away'];
  print(`\n   per outcome     said     was`);
  names.forEach((name, k) => print(`   ${name.padEnd(12)} ${fmt(outcomeBias[k].sum / threeWay.n).padStart(7)} ${fmt(outcomeBias[k].hits / threeWay.n).padStart(7)}`));
  print(`   Over 2.5      ${fmt(overSum / threeWay.n).padStart(7)} ${fmt(overHits / threeWay.n).padStart(7)}` +
    (marketOverN ? `   (bookmakers' raw implied ${fmt(marketOverSum / marketOverN)} on ${marketOverN} matches)` : ''));

  print(`\n2) Flat 1 unit at the best closing price`);
  print(`   ${'strategy'.padEnd(34)} ${'bets'.padStart(7)}  ${'ROI'.padStart(8)}  ${'profit'.padStart(9)}  ${'±95%'.padStart(6)}`);
  print('   ' + line('model favourite (all)', summarise(bets.modelTopAtBest)));
  print('   ' + line('  … when it agrees with market', summarise(bets.modelTopWhenAgrees)));
  print('   ' + line('  … when it disagrees', summarise(bets.modelTopWhenDisagrees)));
  print('   ' + line('market favourite at best price', summarise(bets.marketTopAtBest)));
  print('   ' + line('market favourite at average price', summarise(bets.marketTopAtAverage)));
  print('   ' + line('market favourite at Bet365', summarise(bets.marketTopAtB365)));
  print('   ' + line('value: model beats price by 5%', summarise(bets.value3way)));
  print('   ' + line('  … home legs', summarise(bets.valueHome)));
  print('   ' + line('  … draw legs', summarise(bets.valueDraw)));
  print('   ' + line('  … away legs', summarise(bets.valueAway)));
  // Three distinct Over 2.5 strategies, labelled exactly: overModel takes a price in every
  // match that has one (no model filter), overValue only when the model prefers over, and
  // valueOver only when the model beats the price by the 5% threshold.
  print('   ' + line('Over 2.5 in every priced match', summarise(bets.overModel)));
  print('   ' + line('  … only when the model prefers over', summarise(bets.overValue)));
  print('   ' + line('Over 2.5 value (5% edge)', summarise(bets.valueOver)));

  print(`\n3) The model favourite, by the price it was taken at`);
  for (const [name, cell] of [...bandTally.entries()].sort()) {
    print(`   ${name.padEnd(12)} ${String(cell.n).padStart(6)} bets   ${(100 * cell.profit / cell.n).toFixed(1).padStart(7)}%`);
  }

  print(`\n   model favourite, league by league`);
  const byLeague = new Map();
  for (const bet of bets.modelTopPerLeague) {
    const cell = byLeague.get(bet.league) || { n: 0, profit: 0 };
    cell.n++; cell.profit += bet.profit; byLeague.set(bet.league, cell);
  }
  for (const [league, cell] of [...byLeague.entries()].sort((a, b) => b[1].n - a[1].n)) {
    print(`   ${league.padEnd(22)} ${String(cell.n).padStart(6)} bets  ${(100 * cell.profit / cell.n).toFixed(1).padStart(7)}%`);
  }

  print(`\n4) Calibration — of the legs the model gave p, how often did it happen`);
  print(`   ${'bucket'.padEnd(10)} ${'n'.padStart(7)} ${'said'.padStart(7)} ${'was'.padStart(7)}`);
  for (const [bucket, cell] of [...threeWayCal.entries()].sort((a, b) => a[0] - b[0])) {
    print(`   ${(bucket * 10 + '–' + (bucket * 10 + 10) + '%').padEnd(10)} ${String(cell.n).padStart(7)} ${fmt(cell.sum / cell.n).padStart(7)} ${fmt(cell.hits / cell.n).padStart(7)}`);
  }
  print(`\n   Over 2.5`);
  for (const [bucket, cell] of [...overCal.entries()].sort((a, b) => a[0] - b[0])) {
    print(`   ${(bucket * 10 + '–' + (bucket * 10 + 10) + '%').padEnd(10)} ${String(cell.n).padStart(7)} ${fmt(cell.sum / cell.n).padStart(7)} ${fmt(cell.hits / cell.n).padStart(7)}`);
  }

  const quantile = (list, q) => {
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  };
  const spread = list => {
    const mean = list.reduce((a, b) => a + b, 0) / list.length;
    const sd = Math.sqrt(list.reduce((a, b) => a + (b - mean) ** 2, 0) / list.length);
    return { mean, sd, p10: quantile(list, 0.10), p50: quantile(list, 0.50), p90: quantile(list, 0.90), max: quantile(list, 0.999) };
  };
  const ms = spread(drawModel), mk = spread(drawMarket);
  print(`\n5) The draw, on its own`);
  print(`   ${'draw probability'.padEnd(22)} ${'mean'.padStart(6)} ${'sd'.padStart(6)} ${'p10'.padStart(6)} ${'p50'.padStart(6)} ${'p90'.padStart(6)} ${'max'.padStart(6)}`);
  print(`   ${'model'.padEnd(22)} ${fmt(ms.mean).padStart(6)} ${fmt(ms.sd).padStart(6)} ${fmt(ms.p10).padStart(6)} ${fmt(ms.p50).padStart(6)} ${fmt(ms.p90).padStart(6)} ${fmt(ms.max).padStart(6)}`);
  print(`   ${'market'.padEnd(22)} ${fmt(mk.mean).padStart(6)} ${fmt(mk.sd).padStart(6)} ${fmt(mk.p10).padStart(6)} ${fmt(mk.p50).padStart(6)} ${fmt(mk.p90).padStart(6)} ${fmt(mk.max).padStart(6)}`);
  print(`   Brier, draw leg: model ${(drawBrier.model / threeWay.n).toFixed(4)}   market ${(drawBrier.market / threeWay.n).toFixed(4)}`);
  print(`   draw is the top pick: model ${fmt(modelDrawTop / threeWay.n, 2)} of ${threeWay.n}   market ${fmt(marketDrawTop / threeWay.n, 2)}   both ${fmt(bothDrawTop / threeWay.n, 2)}`);
  print(`   when the result WAS a draw, the model had picked: home ${fmt(actualDrawPick.home / Math.max(1, actualDrawPick.home + actualDrawPick.draw + actualDrawPick.away))}, draw ${fmt(actualDrawPick.draw / Math.max(1, actualDrawPick.draw + actualDrawPick.home + actualDrawPick.away))}, away ${fmt(actualDrawPick.away / Math.max(1, actualDrawPick.away + actualDrawPick.home + actualDrawPick.draw))}`);
  if (drawTopBets.length) print(`   backing the draw when the model does: ${drawTopBets.length} bets, ROI ${fmt(summarise(drawTopBets).roi)}`);
  // Does a higher draw probability from the model mean anything at all?
  const drawRows = drawModel.map((p_, i) => ({ p: p_, hit: drawActual[i] }));
  drawRows.sort((a, b) => a.p - b.p);
  print(`   ${'read at or above'.padEnd(22)} ${'n'.padStart(7)} ${'was draw'.padStart(9)}`);
  for (const threshold of [0.28, 0.30, 0.31, 0.32, 0.33, 0.35]) {
    const at = drawModel.map((p_, i) => ({ p: p_, hit: drawActual[i] })).filter(r => r.p >= threshold);
    if (at.length < 50) { print(`   ${(fmt(threshold) + ' and up').padEnd(22)} ${String(at.length).padStart(7)}   too few to quote`); continue; }
    print(`   ${(fmt(threshold) + ' and up').padEnd(22)} ${String(at.length).padStart(7)} ${fmt(at.reduce((sum, r) => sum + r.hit, 0) / at.length).padStart(9)}`);
  }
  print(`   ${'model draw prob'.padEnd(22)} ${'n'.padStart(7)} ${'was draw'.padStart(9)}`);
  const chunks = 5;
  for (let c = 0; c < chunks; c++) {
    const slice = drawRows.slice(Math.floor(c * drawRows.length / chunks), Math.floor((c + 1) * drawRows.length / chunks));
    const mean = slice.reduce((sum, r) => sum + r.p, 0) / slice.length;
    const hits = slice.reduce((sum, r) => sum + r.hit, 0) / slice.length;
    print(`   ${(fmt(mean) + ' (' + (c * 20) + '–' + ((c + 1) * 20) + '%)').padEnd(22)} ${String(slice.length).padStart(7)} ${fmt(hits).padStart(9)}`);
  }

  // A sweep of the low-score correction, scored the honest way: log loss and the draw's own Brier
  // score, on an early and a late half of the sample. A parameter that only wins in one half is
  // fitting the sample, not the game.
  const grid = (get('--rho-grid') || '').split(',').map(Number).filter(Number.isFinite);
  if (grid.length) {
    const splitAt = Date.UTC(2013, 0, 1);
    const eras = [rows.filter(r => +r.match.date < splitAt), rows.filter(r => +r.match.date >= splitAt)];
    print(`\n6) Sweeping the low-score correction (rho). Current value is ${Predictor.DC_RHO}.`);
    print(`   ${'rho'.padStart(6)}  ${'log loss early'.padStart(15)} ${'late'.padStart(8)}  ${'draw Brier early'.padStart(17)} ${'late'.padStart(8)}  ${'draw said early'.padStart(17)} ${'late'.padStart(8)}`);
    for (const rho of grid) {
      const cells = eras.map(era => {
        let logLoss = 0, brierDraw = 0, said = 0, n = 0;
        for (const { match, inputs } of era) {
          const m = Predictor.compute(inputs, { rho });
          if (m.error) continue;
          const p = m.probabilities;
          const outcome = match.fthg > match.ftag ? 0 : match.fthg === match.ftag ? 1 : 2;
          const three = [p.home, p.draw, p.away];
          logLoss += -Math.log(Math.max(1e-9, three[outcome]));
          brierDraw += (p.draw - (outcome === 1 ? 1 : 0)) ** 2;
          said += p.draw;
          n++;
        }
        return { logLoss: logLoss / n, brierDraw: brierDraw / n, said: said / n, n };
      });
      const mark = Math.abs(rho - Predictor.DC_RHO) < 1e-9 ? '  ← current' : '';
      print(`   ${rho.toFixed(2).padStart(6)}  ${cells[0].logLoss.toFixed(4).padStart(15)} ${cells[1].logLoss.toFixed(4).padStart(8)}  ${cells[0].brierDraw.toFixed(4).padStart(17)} ${cells[1].brierDraw.toFixed(4).padStart(8)}  ${fmt(cells[0].said).padStart(17)} ${fmt(cells[1].said).padStart(8)}${mark}`);
    }
    // Is the winner the same in every league, or is one competition carrying the result?
    if (args.includes('--by-league')) {
      const candidates = [Number(get('--candidate-a') || '-0.10'), Number(get('--candidate-b') || '-0.04')];
      const countries = [...new Set(rows.map(r => r.match.league))].sort();
      print(`\n   draw Brier by league: ${candidates[0]} v ${candidates[1]} (lower is better)`);
      const wins = { a: 0, b: 0 };
      for (const league of countries) {
        const of = rows.filter(r => r.match.league === league);
        if (of.length < 500) continue;
        const scores = candidates.map(rho => {
          let total = 0, said = 0;
          for (const { match, inputs } of of) {
            const m = Predictor.compute(inputs, { rho });
            if (m.error) continue;
            total += (m.probabilities.draw - (match.fthg === match.ftag ? 1 : 0)) ** 2;
            said += m.probabilities.draw;
          }
          return { brier: total / of.length, said: said / of.length };
        });
        if (scores[1].brier < scores[0].brier) wins.b++; else wins.a++;
        print(`   ${league.padEnd(18)} ${String(of.length).padStart(6)}  ${scores[0].brier.toFixed(4)} (said ${fmt(scores[0].said)})  ${scores[1].brier.toFixed(4)} (said ${fmt(scores[1].said)})`);
      }
      print(`   leagues won: ${candidates[0]} ${wins.a}, ${candidates[1]} ${wins.b}`);
    }
    const drawRate = era => era.filter(r => r.match.fthg === r.match.ftag).length / era.length;
    print(`   actual draw rate: early ${fmt(drawRate(eras[0]))}, late ${fmt(drawRate(eras[1]))} (all ${fmt(drawRate(rows))})`);
  }

  if (outJson) {
    const plain = {};
    for (const [name, list] of Object.entries(bets)) plain[name] = name === 'modelTopPerLeague' ? undefined : summarise(list);
    fs.writeFileSync(outJson, JSON.stringify({
      matches: rows.length, files, skippedNoOdds, errors,
      threeWay: { ...threeWay, modelLogLoss: threeWay.modelLogLoss / threeWay.n, marketLogLoss: threeWay.marketLogLoss / threeWay.n },
      bets: plain,
      bands: Object.fromEntries([...bandTally.entries()].map(([k, v]) => [k, { n: v.n, profit: v.profit }])),
      draw: { model: ms, market: mk, brierModel: drawBrier.model / threeWay.n, brierMarket: drawBrier.market / threeWay.n,
        modelDrawTop, marketDrawTop, bothDrawTop, drawBets: drawTopBets.length ? summarise(drawTopBets) : null, actualDrawPick },
      calibration: Object.fromEntries([...threeWayCal.entries()].map(([k, v]) => [k, v])),
      overCalibration: Object.fromEntries([...overCal.entries()].map(([k, v]) => [k, v]))
    }, null, 2));
    print(`\n   JSON written to ${outJson}`);
  }

  if (reportPath) {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, reportLines.join('\n') + '\n');
    print(`\n   Report written to ${reportPath}`);
  }
}

if (require.main === module) main();
else module.exports = { loadMatches, devig, band };
