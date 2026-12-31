# Over 2.5 and BTTS are over-quoted in the 50–60% band

- **Date written:** 2026-12-30
- **Observed in:** 133 settled predictions saved between 2026-11-26 and 2026-12-27
- **How many times:** Over 2.5 band: 43 matches. BTTS band: 54 matches.
- **Confidence:** medium-high
- **Source:** `public.match_predictions` (settled rows), queried 2026-12-30

## What the tool said

The model's own probability for Over 2.5 and for BTTS, grouped into five bands.

| Market | Band | Matches | Quoted | Actual | Gap |
| --- | --- | --- | --- | --- | --- |
| Over 2.5 | 50–60% | 43 | 52.9% | 44.2% | **+8.7 pts too high** |
| Over 2.5 | 60–70% | 76 | 66.7% | 65.8% | +0.9 pts |
| BTTS | 50–60% | 54 | 53.9% | 44.4% | **+9.5 pts too high** |
| BTTS | 60–70% | 75 | 66.5% | 64.0% | +2.5 pts |

Overall, Over 2.5 was quoted at 61.8% and landed 57.9% of the time; BTTS was quoted at 61.2%
and landed 56.4%.

## What happened

In the 50–60% band both markets landed far less often than the model said. In the 60–70% band
they were close to accurate. The error is concentrated in the near-coin-flip band, which is
exactly where a reader is most likely to act on a small edge.

## What it means for the agent's reasoning

When the model puts Over 2.5 or BTTS between 50% and 60%, the agent should treat it as roughly
even and say so, rather than repeating the number as if it were a lean. Above 60% the model's
number is trustworthy on these two markets.

## Why it is not just chance

Two independent markets show the same pattern at the same band, on 43 and 54 matches. A 9-point
gap on 43 matches is about two standard errors, and it appears in the second market at the same
time. Promoted to `rules/08-measured-lessons.md`.
