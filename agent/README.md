# The agent's knowledge folder

This folder is the analyst's standing memory. Everything in `rules/` is sent to the model as its
system instruction on **every** request, so editing a file here changes how the agent reasons
without touching a line of JavaScript.

```
agent/
  README.md            this file
  rules/               the standing rules, loaded in filename order
    01-identity-and-limits.md
    02-how-the-model-works.md
    03-markets.md
    04-odds.md
    05-data-quality.md
    06-risk-and-language.md
    07-output-contract.md
  notes/               lessons from settled matches, before they are trusted
    README.md          how the learning loop works
    _template.md       the shape of a note
    2026-12-30-model-record-against-closing-prices.md
```

## How it is loaded

`lib/agent-rules.js` reads `rules/*.md` in filename order, joins them with blank lines, and
appends the instruction to return only JSON. The result is passed as `system_instruction` by
`api/ai-analysis.js`.

- The order is the filename. `01-` comes before `02-`, so the identity and hard limits are read
  first and the output contract last.
- Files are re-read when their modification time changes, so a local edit takes effect without a
  restart.
- If the folder is missing or empty, the API falls back to the built-in instruction in
  `api/ai-analysis.js`. **The service never breaks because of this folder**, but it also silently
  stops using your rules, so check that a new file is picked up (see below).

## Editing rules safely

1. Keep each file about one subject. The loader does not care, but a reader does.
2. Write rules as instructions to the agent ("Never state or imply..."), not as notes to yourself.
3. Keep the hard limits in `01-identity-and-limits.md`. They are the ones that stop the agent
   inventing facts or recommending bets.
4. After editing, run `npm test`. The tests check that the rules are loaded and that the
   guardrails the tool depends on are still present.
5. To see exactly what the agent will be told:

   ```bash
   node -e "console.log(require('./lib/agent-rules.js').systemInstruction())"
   ```

## Teaching it new lessons

`notes/` is where a lesson from a settled match is written down before it is promoted into
`rules/`. Read `notes/README.md` for the loop and the promotion bar: **three independent
observations**, not one unlucky Saturday. A single match is almost never evidence, and a rule
built on one match is how a model starts fitting noise.

## What this folder is not

It is not a database of results and it is not a place to store predictions. Settled predictions
live in the ledger and in Supabase; the calibration tools (`scripts/evaluate-calibration.js`,
`predictions.js` `fitCalibration`) turn them into numbers. This folder turns those numbers into
instructions the agent can follow.
