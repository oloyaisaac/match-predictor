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
  return { elements, panels, calc: () => vm.runInContext('calc()', context) };
}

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

test('the price gate draws the six scores and four grouped markets, each with the price it needs', () => {
  const { elements: e } = app();
  const scores = e.gate_scores.innerHTML;
  const markets = e.gate_markets.innerHTML;
  assert.equal((scores.match(/<tr data-key="score_\d+_\d+"/g) || []).length, 6, 'six scorelines');
  assert.equal((scores.match(/<input[^>]+data-key="score_/g) || []).length, 6, 'a price box on every one');
  assert.equal((markets.match(/<tr data-key="(res|dc|ou|btts)_/g) || []).length, 4, 'one result, one double chance, one goals line, BTTS');
  // "Needs" is 100 / percentage, printed to two decimals: check the first row against its own percentage.
  const first = scores.match(/<td class="name">[\d–]+<\/td><td>([\d.]+)%<\/td><td>([\d.]+)<\/td>/);
  assert.ok(first, 'the row prints a percentage and the price it needs next to it');
  const p = Number(first[1]) / 100;
  // The percentage is printed to one decimal, so the check allows for that rounding.
  assert.ok(Math.abs(Number(first[2]) - 1 / p) < 0.06, 'needs is 1 / p');
  assert.match(e.gate_verdict.innerHTML, /Type the prices you can get/);
  assert.equal(e.gate.hidden, false, 'the panel is shown whenever there is a prediction');
});
