'use strict';
// The floating button runs three stages in order — both teams, then the odds, then a final
// recommendation — and hands each earlier opinion to the next one. These tests drive the page
// script in a vm with a stubbed fetch and check the order, the payload and what the reader sees.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function blank() {
  const el = {
    style: {}, textContent: '', innerHTML: '', hidden: false, value: '', disabled: false,
    parentElement: null, children: [],
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
    replaceChildren(...nodes) { el.children = nodes; },
    append(...nodes) { el.children.push(...nodes); }
  };
  return el;
}

function page({ reply }) {
  const elements = {};
  for (const match of html.matchAll(/<input\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const value = match[0].match(/\bvalue="([^"]*)"/);
    elements[match[1]] = { ...blank(), value: value ? value[1] : '' };
  }
  const document = {
    getElementById(id) { return (elements[id] ||= blank()); },
    querySelector() { return {}; },
    querySelectorAll() { return []; },
    createElement() { return blank(); }
  };
  const calls = [];
  const context = vm.createContext({
    document,
    AbortController, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      if (options === undefined) return { ok: true, json: async () => ({ configured: true }) };
      calls.push({ url, body: JSON.parse(options.body) });
      return reply(calls.length, url);
    }
  });
  vm.runInContext(fs.readFileSync('predictor.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('predictions.js', 'utf8'), context);
  vm.runInContext(script, context);
  return {
    elements, calls,
    run: code => vm.runInContext(code, context)
  };
}

function opinion(label, headline) {
  return {
    model: 'gemini-4-hydrogen',
    analysis: {
      main_prediction: { outcome: 'over_2_5', label, reason: 'r' },
      headline, opinion: `${headline} because of the numbers.`, model_view: 'mv',
      reasoning: ['a'], risks: ['b'], checks: ['c']
    },
    comparison: {
      main_prediction: { outcome: 'over_2_5', ai_pct: 60, model_pct: 58, market_pct: null, model_agrees: true, model_top: 'over_2_5', ai_flag: false, risk_flags: [] },
      outcomes: []
    }
  };
}

const ok = body => ({ ok: true, status: 200, json: async () => body });

test('the floating button runs the three stages in order', async () => {
  const app = page({ reply: () => ok(opinion('Over 2.5 goals', 'Goals look likely.')) });
  await app.run('askAiFloat(null, ["teams", "odds", "final"])');
  assert.equal(app.calls.length, 3);
  assert.deepEqual(app.calls.map(c => c.body.stage), ['teams', 'odds', 'final']);
  for (const call of app.calls) assert.equal(call.body.mode, 'main');
});

test('each later stage receives the earlier opinions', async () => {
  const app = page({ reply: () => ok(opinion('Over 2.5 goals', 'Goals look likely.')) });
  await app.run('askAiFloat(null, ["teams", "odds", "final"])');
  const [one, two, three] = app.calls.map(c => c.body);
  assert.equal(one.prior, undefined);
  assert.equal(two.prior.length, 1);
  assert.equal(two.prior[0].stage, 'teams');
  assert.match(two.prior[0].text, /Goals look likely/);
  assert.equal(three.prior.length, 2);
  assert.deepEqual(three.prior.map(p => p.stage), ['teams', 'odds']);
});

test('the earlier opinions are capped so a long answer cannot swamp the next stage', async () => {
  const long = 'x'.repeat(5000);
  const app = page({ reply: () => ok(opinion('Over 2.5 goals', long)) });
  await app.run('askAiFloat(null, ["teams", "odds", "final"])');
  for (const call of app.calls.slice(1)) {
    for (const item of call.body.prior) assert.ok(item.text.length <= 1900, item.text.length);
  }
});

test('the two stage buttons ask for one stage only', async () => {
  const app = page({ reply: () => ok(opinion('Over 2.5 goals', 'Goals look likely.')) });
  await app.run('askAiFloat(null, ["teams"])');
  await app.run('askAiFloat(null, ["odds"])');
  assert.deepEqual(app.calls.map(c => c.body.stage), ['teams', 'odds']);
  assert.equal(app.calls[0].body.prior, undefined);
});

test('a failure in a middle stage stops the chain and says so', async () => {
  const app = page({
    reply: n => (n === 2 ? { ok: false, status: 502, json: async () => ({ error: 'All models failed.' }) } : ok(opinion('Over 2.5 goals', 'Goals look likely.')))
  });
  await app.run('askAiFloat(null, ["teams", "odds", "final"])');
  assert.equal(app.calls.length, 2, 'the final stage is never sent');
  assert.match(app.elements.aiFloatStatus.textContent, /All models failed/);
  assert.match(app.elements.chainStatus.textContent, /stopped/);
});

test('a missing element cannot leave the buttons dead', async () => {
  // The bug this guards: an unguarded DOM write threw before the busy flag was released, so
  // every later click returned immediately and the reader saw nothing at all.
  const app = page({ reply: () => ok(opinion('Over 2.5 goals', 'Goals look likely.')) });
  delete app.elements.aiFloatStages;
  delete app.elements.aiBoth;
  await app.run('askAiFloat(null, ["teams", "odds", "final"])');
  assert.equal(app.calls.length, 3, 'the chain still runs');
  assert.equal(app.run('aiFloatBusy'), false, 'the busy flag is released');
  // And a second run still works, which is what the reader does after a failure.
  await app.run('askAiFloat(null, ["teams"])');
  assert.equal(app.calls.length, 4);
});

test('the stages that finished are still shown when a later one fails', async () => {
  const app = page({
    reply: n => (n === 2 ? { ok: false, status: 502, json: async () => ({ error: 'All models failed.' }) } : ok(opinion('Over 2.5 goals', 'Goals look likely.')))
  });
  await app.run('askAiFloat(null, ["teams", "odds", "final"])');
  assert.equal(app.elements.aiFloatStages.children.length, 1);
  assert.equal(app.elements.aiFloatStages.hidden, false);
});
