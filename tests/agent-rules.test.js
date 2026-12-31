'use strict';
// The analyst's standing rules live in agent/rules/*.md and are sent as the system instruction
// on every request. These tests check that the folder is there, that it loads in order, that the
// guardrails the tool depends on survive an edit, and that a missing folder degrades instead of
// breaking the service.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rules = require('../lib/agent-rules.js');
const handler = require('../api/ai-analysis.js');

test('the rules folder exists and loads in filename order', () => {
  const files = rules.ruleFiles();
  assert.ok(files.length >= 5, 'the rules folder should hold the standing rules');
  assert.deepEqual(files, files.slice().sort(), 'rules are read in filename order');
  for (const name of files) {
    const text = fs.readFileSync(path.join(rules.RULES_DIR, name), 'utf8');
    assert.ok(text.trim().length > 200, `${name} is too short to be a rule file`);
  }
});

test('every rule file is loaded and joined into one instruction', () => {
  const { files, text } = rules.loadRules();
  assert.equal(files.length, rules.ruleFiles().length);
  // The first rule file's first line opens the instruction, the last one's closes it.
  const first = fs.readFileSync(path.join(rules.RULES_DIR, files[0]), 'utf8').trim().split('\n')[0];
  const last = fs.readFileSync(path.join(rules.RULES_DIR, files[files.length - 1]), 'utf8').trim();
  assert.ok(text.startsWith(first), 'the first rule file comes first');
  assert.ok(text.endsWith(last), 'the last rule file comes last');
  const instruction = rules.systemInstruction();
  assert.ok(instruction.startsWith(first));
  assert.match(instruction, /Return only JSON that matches the provided schema\.$/);
});

test('the instruction carries the guardrails the tool depends on', () => {
  const instruction = rules.systemInstruction();
  // No live data, no invented facts, team names are labels.
  assert.match(instruction, /You have no live data/);
  assert.match(instruction, /Team names are labels/);
  assert.match(instruction, /Never invent a statistic/);
  // Never a tipster.
  assert.match(instruction, /never tell the reader to bet/i);
  assert.match(instruction, /Never promise an outcome/);
  // The model's own record is negative, so an edge is not a recommendation.
  assert.match(instruction, /-3\.0%/);
  assert.match(instruction, /research lead/i);
  // Prices are not de-vigged on the main page.
  assert.match(instruction, /1 \/ price/);
  // The main prediction rules.
  assert.match(instruction, /main prediction must be one of these seven outcomes/i);
});

test('a missing or empty rules folder falls back to the built-in instruction', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rules-'));
  try {
    assert.deepEqual(rules.ruleFiles(empty), []);
    assert.equal(rules.loadRules(empty).text, '');
    assert.equal(rules.systemInstruction(empty), rules.FALLBACK_SYSTEM_INSTRUCTION);
    assert.match(rules.FALLBACK_SYSTEM_INSTRUCTION, /independent football analyst/);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test('the API sends the loaded rules, not a stale copy', () => {
  const body = handler.requestBody('gemini-4-hydrogen', handler.buildCase({ league: { xg: 1.35, xgot: 1.3, xa: 1.1, gp: 1, dw: 50, n: 6 }, home: { xg: 1.48, xgot: 1.46, xa: 1.03, gp: 0.85, dw: 51 }, away: { xg: 2.16, xgot: 2.16, xa: 1.53, gp: 2.17, dw: 45.2 }, venueSplit: false, mode: 'main' }).facts);
  assert.equal(body.system_instruction, rules.systemInstruction());
  assert.match(body.system_instruction, /You are a second opinion next to the model/);
});

test('the rules folder ships with the AI function on Vercel', () => {
  // A serverless bundler cannot trace a directory read with fs.readdirSync, so the folder has to
  // be listed explicitly or production silently falls back to the built-in instruction.
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
  const include = config.functions && config.functions['api/ai-analysis.js'] && config.functions['api/ai-analysis.js'].includeFiles;
  assert.equal(include, 'agent/**');
});

test('a note can be promoted into a rule, and the change is picked up', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rules-'));
  try {
    fs.writeFileSync(path.join(dir, '01-a.md'), '# First rule\n\nOnly the data in the JSON.\n');
    fs.writeFileSync(path.join(dir, '02-b.md'), '# Second rule\n\nNever promise an outcome.\n');
    assert.match(rules.systemInstruction(dir), /Only the data in the JSON\./);
    assert.match(rules.systemInstruction(dir), /Never promise an outcome\./);
    // Editing a rule file is picked up without a restart.
    const before = rules.systemInstruction(dir);
    const stamp = Date.now() + 2000;
    fs.writeFileSync(path.join(dir, '02-b.md'), '# Second rule\n\nNever promise an outcome, ever.\n');
    fs.utimesSync(path.join(dir, '02-b.md'), new Date(stamp), new Date(stamp));
    const after = rules.systemInstruction(dir);
    assert.notEqual(after, before);
    assert.match(after, /ever\./);
  } finally {
    rules._reset();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
