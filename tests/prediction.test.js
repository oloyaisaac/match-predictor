const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function app() {
  const html = fs.readFileSync('index.html', 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const elements = {};
  for (const match of html.matchAll(/<input\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const value = match[0].match(/\bvalue="([^"]*)"/);
    elements[match[1]] = { value: value ? value[1] : '', style: {}, addEventListener() {} };
  }
  const panels = { '.adj-card': {}, '.results': {} };
  // Anything the page touches but has not drawn yet: enough of an element to be written to.
  const blank = () => ({
    style: {}, textContent: '', innerHTML: '', hidden: false, value: '', parentElement: null,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}
  });
  const document = {
    getElementById(id) { return elements[id] ||= blank(); },
    querySelector(selector) { return panels[selector]; },
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({ document });
  // The page loads the shared model and the market maths as separate files.
  vm.runInContext(fs.readFileSync('predictor.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('predictions.js', 'utf8'), context);
  vm.runInContext(script, context);
  return {
    elements, panels,
    calc: () => vm.runInContext('calc()', context),
    // Top-level let/const of the page script live in the context's global lexical scope, so
    // tests can reach the internals (gatePrices, state, detailHistory) between calls.
    run: code => vm.runInContext(code, context)
  };
}

test('main page has a floating AI button wired to the main-input AI endpoint', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.match(html, /id="aiFloat" class="ai-float"/, 'the button needs the class, or the fixed-position CSS never applies');
  assert.match(html, /id="aiFloatOverlay"/);
  assert.match(html, /mode: 'main'/);
  assert.match(html, /Ask the AI for its opinion/);
  // The float sits on the right under the research menu and is fixed, like that menu.
  assert.match(html, /\.ai-float\{position:fixed;right:\d+px;top:\d+px;/);
  assert.match(html, /\.experiment-menu\{position:fixed;right:\d+px;top:\d+px;/);
  // The AI is told the prices typed into the price gate.
  assert.match(html, /prices: aiTypedPrices\(\)/);
  // One button under each team's five inputs, wired to the focused request.
  assert.match(html, /id="aiHome"[^>]*data-side="home"/);
  assert.match(html, /id="aiAway"[^>]*data-side="away"/);
  assert.match(html, /focus: aiFloatFocus/);
  assert.match(html, /refreshAiTeamLabels\(\)/);
  assert.match(html, /\.ai-team\{/);
});

test('default prediction is finite and probabilities sum to 100%', () => {
  const { elements: e } = app();
  assert.ok(Number(e.lam_h.textContent) > 0);
  assert.ok(Number(e.lam_a.textContent) > 0);
  assert.ok(Math.abs(['bar_h', 'bar_d', 'bar_a'].reduce((sum, id) => sum + parseFloat(e[id].textContent), 0) - 100) < 0.2);
});

test('the app stays self-contained, so "works offline" keeps being true', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const external = [...html.matchAll(/(?:src|href)="(?:https?:)?\/\/[^"]*"/g)].map((m) => m[0]);
  assert.deepEqual(external, [], 'index.html must not reference external resources');
  assert.doesNotMatch(html, /\bimport\s*\(|\bfrom\s+['"]https?:/, 'no remote imports');
});

test('index.html has exactly one inline script, and only local modules the harness loads', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const inline = html.match(/<script>/g) || [];
  assert.equal(inline.length, 1, 'app() evaluates a single inline <script>; a second one would go untested');
  // predictor.js and predictions.js are shared with the API, so they are separate files.
  // app() loads them into the same vm context, and they must stay local and on disk.
  const sources = [...html.matchAll(/<script\s+src="([^"]+)"><\/script>/g)].map((m) => m[1]).sort();
  assert.deepEqual(sources, ['predictions.js', 'predictor.js'], 'add new page scripts to app() and to this list');
  for (const source of sources) assert.ok(fs.existsSync(source), `${source} must sit next to index.html`);
  assert.match(html, /<title>[^<]+<\/title>/, 'index.html should carry a page title');
});

test('invalid inputs hide predictions and recover when corrected', () => {
  const { elements: e, panels, calc } = app();
  for (const [id, value] of [['lg_xa', '0'], ['h_xg', ''], ['h_dw', '-1'], ['lg_n', '2.5']]) {
    const old = e[id].value;
    e[id].value = value; calc();
    assert.equal(panels['.results'].hidden, true, id);
    assert.ok(e.validation_error.textContent);
    e[id].value = old; calc();
    assert.equal(panels['.results'].hidden, false, id);
  }
});

test('high valid rates include the score tails and use correct over probability', () => {
  const { elements: e, calc } = app();
  e.h_xg.value = '10'; e.h_xgot.value = '10'; e.h_xa.value = '2'; e.lg_n.value = '38'; e.a_gp.value = '0'; e.a_dw.value = '10';
  calc();
  const lh = Number(e.lam_h.textContent), la = Number(e.lam_a.textContent);
  assert.ok(lh > 8);
  assert.ok(parseFloat(e.st_o25.textContent) > 99);
  assert.ok(parseFloat(e.st_u25.textContent) < 1);
  assert.ok(Number.isFinite(lh + la));
  e.lg_xa.value = '0.01'; calc();
  assert.equal(e.validation_error.hidden, false);
});

test('team names are escaped in HTML and negative goals prevented yield valid bars', () => {
  const { elements: e, calc } = app();
  e.h_name.value = '<img src=x onerror=alert(1)>';
  e.h_gp.value = '-2'; e.a_gp.value = '1'; calc();
  assert.ok(!e.matrix.innerHTML.includes('<img'));
  assert.ok(!e.atk_lbl_h.innerHTML.includes('<img'));
  assert.ok(!e.def_lbl_h.innerHTML.includes('<img'));
  assert.ok(parseFloat(e.def_bar_h.textContent) >= 0 && parseFloat(e.def_bar_h.textContent) <= 100);
});


test('goals prevented accepts values from -50 to 50 for either team', () => {
  const { elements: e, panels, calc } = app();
  for (const id of ['h_gp', 'a_gp']) {
    const original = e[id].value;
    for (const value of ['-50', '-22', '50']) {
      e[id].value = value; calc();
      assert.equal(panels['.results'].hidden, false, `${id}: ${value}`);
    }
    for (const value of ['-50.01', '50.01']) {
      e[id].value = value; calc();
      assert.equal(panels['.results'].hidden, true, `${id}: ${value}`);
      assert.match(e.validation_error.textContent, /between -50 and 50/);
    }
    e[id].value = original; calc();
  }
});


test('defensive index responds to negative and positive inputs and adjusts the opponent', () => {
  const { elements: e, calc } = app();
  for (const side of ['h', 'a']) {
    const other = side === 'h' ? 'a' : 'h';
    const gp = e[`${side}_gp`];
    gp.value = '-22'; calc();
    const low = Number(e[`def_idx_${side}`].textContent);
    const opponentHigh = Number(e[`lam_${other}`].textContent);
    gp.value = '-20'; calc();
    const higher = Number(e[`def_idx_${side}`].textContent);
    assert.ok(higher > low, `${side} negative values should not stick at the floor`);
    gp.value = '20'; calc();
    assert.ok(Number(e[`def_idx_${side}`].textContent) > higher);
    assert.ok(Number(e[`lam_${other}`].textContent) < opponentHigh);
    const beforeDuels = Number(e[`def_idx_${side}`].textContent);
    e[`${side}_dw`].value = '100'; calc();
    assert.ok(Number(e[`def_idx_${side}`].textContent) > beforeDuels);
  }
});

test('league-average defensive inputs give an index of one', () => {
  const { elements: e, calc } = app();
  e.h_gp.value = e.lg_gp.value;
  e.h_dw.value = e.lg_dw.value;
  calc();
  assert.equal(e.def_idx_h.textContent, '1.0000');
});

test('the price gate draws the six scores and both sides of ten grouped markets, each with the price it needs', () => {
  const { elements: e } = app();
  const scores = e.gate_scores.innerHTML;
  const markets = e.gate_markets.innerHTML;
  assert.equal((scores.match(/<tr data-key="score_\d+_\d+"/g) || []).length, 6, 'six scorelines');
  assert.equal((scores.match(/<input[^>]+data-key="score_/g) || []).length, 6, 'a price box on every one');
  assert.equal((markets.match(/<tr data-key="(res|dc|ou|btts)_/g) || []).length, 10, 'three results, three double chances, two goals sides, two BTTS sides');
  assert.match(markets, /Over 2\.5 goals/);
  assert.match(markets, /Under 2\.5 goals/);
  assert.match(markets, /Both teams to score — yes/);
  assert.match(markets, /Both teams to score — no/);
  assert.match(markets, /min="1\.05" max="1000"/, '1X2 prices use their own limits');
  assert.match(scores, /min="2" max="1000"/, 'correct-score prices use their own limits');
  // "Needs" is 100 / percentage, printed to two decimals: check the first row against its own percentage.
  const first = scores.match(/<td class="name">[\d–]+<\/td><td>([\d.]+)%<\/td><td>([\d.]+)<\/td>/);
  assert.ok(first, 'the row prints a percentage and the price it needs next to it');
  const p = Number(first[1]) / 100;
  // The percentage is printed to one decimal, so the check allows for that rounding.
  assert.ok(Math.abs(Number(first[2]) - 1 / p) < 0.06, 'needs is 1 / p');
  assert.match(e.gate_verdict.innerHTML, /Type the prices you can get/);
  assert.match(e.gate_comparison.innerHTML, /Type valid prices/);
  assert.equal(e.gate.hidden, false, 'the panel is shown whenever there is a prediction');
});

test('a verdict never claims the bet is good — the model\'s own record is negative', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  // The reality check sits in the gate panel itself, where decisions are made.
  assert.match(html, /id="gate_reality"/);
  assert.match(html, /101,518 backtested matches against real closing prices/);
  assert.match(html, /returned −3\.0%/);
  assert.match(html, /never proof of an edge/);
  // The old assertive strings are gone; verdicts are conditional on the model being right.
  assert.doesNotMatch(html, /Play it:/);
  assert.match(html, /passes the model’s price test · /);
  assert.match(html, /if the model's percentage is right/);
});

test('gate prices do not carry over when the match changes', () => {
  const { elements: e, run } = app();
  run('gatePrices.score_1_1 = 9.5');
  run('calc()');
  assert.match(e.gate_scores.innerHTML, /value="9\.5"/, 'the typed price renders while the match is unchanged');
  e.h_name.value = 'Genoa';
  e.a_name.value = 'Lazio';
  run('calc()');
  assert.doesNotMatch(e.gate_scores.innerHTML, /value="9\.5"/, 'a new match starts with empty price boxes');
});

test('the supplied-price comparison updates when a price changes', () => {
  const { elements: e, run } = app();
  assert.doesNotMatch(e.gate_comparison.innerHTML, /Under 2\.5 goals/);
  run('gatePrices.ou_under = 2.50; refreshGate();');
  assert.match(e.gate_comparison.innerHTML, /Under 2\.5 goals/);
  assert.match(e.gate_comparison.innerHTML, /2\.50/);
  run('gatePrices.ou_under = 1.20; refreshGate();');
  assert.match(e.gate_comparison.innerHTML, /1\.20/);
  assert.match(e.gate_verdict.innerHTML, /No supplied price passes/);
});

test('invalid prices are highlighted and excluded from the comparison', () => {
  const { elements: e, run } = app();
  run("gateErrors.score_1_1 = {value: '1.01', message: Predictor.validatePrice('correctScore', '1.01')}; refreshGate();");
  assert.match(e.gate_v_score_1_1.innerHTML, /from 2 to 1000/);
  assert.match(e.gate_comparison.innerHTML, /Correct the highlighted prices/);
  assert.match(e.gate_verdict.innerHTML, /Correct the highlighted prices/);
});

test('a passing price still carries research flags when the model is far above the market', () => {
  const { elements: e, run } = app();
  run('gatePrices.ou_over = 2.65; refreshGate();');
  assert.match(e.gate_v_ou_over.innerHTML, /passes the model’s price test/);
  assert.match(e.gate_v_ou_over.innerHTML, /estimate far above market/);
  assert.match(e.gate_verdict.innerHTML, /Research flags: estimate far above market/);
  assert.match(e.gate_verdict.innerHTML, /not a low-risk pick/);
});

test('the "as it stood" history excludes matches settled after the prediction', () => {
  const { run } = app();
  const html = run(`
    state.rows = [
      { id: 1, homeTeam: 'Alpha', awayTeam: 'Beta', matchDate: null, league: null,
        probabilities: { over25: 60, under25: 40, home: 50, draw: 25, away: 25, homeOrDraw: 75, awayOrDraw: 50, noDraw: 75, btts: 50 },
        homeScore: 2, awayScore: 1, createdAt: '2026-01-01T00:00:00Z', settledAt: '2026-01-02T00:00:00Z' },
      { id: 2, homeTeam: 'Gamma', awayTeam: 'Delta', matchDate: null, league: null,
        probabilities: { over25: 60, under25: 40, home: 50, draw: 25, away: 25, homeOrDraw: 75, awayOrDraw: 50, noDraw: 75, btts: 50 },
        homeScore: 0, awayScore: 0, createdAt: '2026-01-01T00:00:00Z', settledAt: '2026-02-01T00:00:00Z' }
    ];
    detailHistory({ id: 3, createdAt: '2026-01-15T00:00:00Z', probabilities: { over25: 60, under25: 40, home: 50, draw: 25, away: 25, homeOrDraw: 75, awayOrDraw: 50, noDraw: 75, btts: 50 } });
  `);
  // Row 1 was settled before the prediction was saved, so it counts; row 2 was settled after,
  // so its result must not leak into the record "as it stood".
  assert.match(html, /Alpha/);
  assert.doesNotMatch(html, /Gamma/);
  const later = run(`
    detailHistory({ id: 3, createdAt: '2026-03-01T00:00:00Z', probabilities: { over25: 60 } });
  `);
  assert.match(later, /Gamma/, 'after both were settled, both count');
});

test('the venue checkbox warns against entering overall averages', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.match(html, /roughly 6%/, 'the hint names the size of the double-count shift');
});
