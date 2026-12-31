# The model loses money against closing prices, so an edge is a research lead

- **Date written:** 2026-12-30
- **Observed in:** 101,518 priced matches across 22 divisions (`scripts/backtest-odds.js`)
- **How many times:** every backtest run so far
- **Confidence:** high
- **Source:** `README.md` reality check; `scripts/backtest-odds.js` section 6

## What the tool said

The model's picks, and its "beats-the-price" picks, at the best available closing price.

## What happened

- All picks: **-3.0%** return.
- Picks that passed the model's own price test: **-6.2%** return.
- The closing line out-predicted the model.

## What it means for the agent's reasoning

Any positive edge the agent sees is a reason to look closer, never a reason to recommend. The
model is a statistical baseline that has not beaten the market. This is already written into
`rules/02-how-the-model-works.md` and `rules/04-odds.md`; this note is the evidence behind it.

## Why it is not just chance

The sample is 101,518 matches and the result holds across both halves of the sample and in 18 of
22 divisions. A negative return on that volume is a property of the model, not a run of bad luck.
