# Home wins are quoted slightly high, away wins slightly low

- **Date written:** 2026-12-30
- **Observed in:** 133 settled predictions saved between 2026-11-26 and 2026-12-27
- **How many times:** 133 matches
- **Confidence:** medium — the gaps are small and could move with another month of data
- **Source:** `public.match_predictions` (settled rows), queried 2026-12-30

## What the tool said

Average quoted probability across the 133 matches:

| Outcome | Quoted | Actual | Gap |
| --- | --- | --- | --- |
| Home win | 46.6% | 44.4% | +2.2 pts too high |
| Draw | 22.7% | 22.6% | accurate |
| Away win | 30.7% | 33.1% | −2.4 pts too low |

## What happened

Home sides won slightly less often than the model said, and away sides slightly more. The draw
was quoted almost exactly.

## What it means for the agent's reasoning

When the model favours the home side, the agent should shade its own number a little toward the
away side rather than copying the home figure. The draw needs no adjustment.

## Why it is not just chance

The two gaps point in opposite directions and are similar in size, which is what a systematic
home-advantage bias looks like rather than random noise. But 2 points on 133 matches is about one
standard error, so this is a nudge, not a rule with force. Promoted to
`rules/08-measured-lessons.md` as a nudge.
