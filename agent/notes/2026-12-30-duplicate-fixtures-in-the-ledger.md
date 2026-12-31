# Four fixtures were saved twice, which inflates the sample

- **Date written:** 2026-12-30
- **Observed in:** `public.match_predictions`
- **How many times:** 133 settled rows, 129 distinct fixtures — 4 duplicates
- **Confidence:** high
- **Source:** `count(*)` vs `count(distinct home_team || ' v ' || away_team)` on settled rows

## What the tool said

133 settled predictions.

## What happened

Four matches appear twice, entered with different inputs (for example Pafos v Midtylland appears
as both a 27.2% home view and a 36.3% home view). Each duplicate is counted twice in every
average, so the effective sample is 129, not 133.

## What it means for the agent's reasoning

Nothing directly — but it means every sample size quoted in these notes is about 3% larger than
the number of real matches behind it. Any future note that quotes a count should say whether it
counted rows or fixtures.

## Why it is not just chance

It is a fact about the table, not a pattern in results. Recorded so the next analysis does not
mistake a duplicated fixture for two independent observations.
