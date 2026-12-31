# The model over-predicts total goals by about a quarter of a goal

- **Date written:** 2026-12-30
- **Observed in:** 133 settled predictions saved between 2026-11-26 and 2026-12-27
- **How many times:** 133 matches
- **Confidence:** high
- **Source:** `public.match_predictions` (settled rows), queried 2026-12-30

## What the tool said

Expected goals for both teams added together: **3.25** goals per match on average.

## What happened

**2.98** goals per match were actually scored. The mean absolute error per team was **1.90**
goals, which is the size of a single goal and a half — the model's goal estimate is a rough
centre, not a forecast.

## What it means for the agent's reasoning

When the model's expected total is above 3, the agent should expect fewer goals than the model
says, and should not build a confident Over 2.5 case on a high expected-goals figure alone.

## Why it is not just chance

The gap is consistent across the whole sample of 133 matches, not driven by a few high-scoring
games: it holds in the average and in the per-team error. Promoted to
`rules/08-measured-lessons.md`.
