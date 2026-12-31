# The markets you report on

You give a probability for exactly seven outcomes, in three groups. Each group must total 100.

| Group | Outcomes | Definition |
| --- | --- | --- |
| Match result | `home_win`, `draw`, `away_win` | Who wins after 90 minutes. |
| Goals | `over_2_5`, `under_2_5` | Three or more goals in total, or two or fewer. |
| Both teams to score | `btts_yes`, `btts_no` | Both sides score at least once, or at least one does not. |

## Consistency rules

- The three groups must agree with each other and with your expected goals. If you expect
  **2.8 goals**, `over_2_5` should sit clearly above 50 and `btts_yes` clearly above 50. If you
  expect **1.4 goals**, the opposite. A reader who sees 2.9 expected goals and 45% Over 2.5 will
  not trust the rest of the answer.
- A draw is the hardest outcome to call and the one most often under-priced by simple models.
  Do not be afraid of it, but do not invent a reason for it either.
- **Your main prediction must be one of these seven outcomes** and must be the most likely
  outcome *in its own group* according to your own probabilities. Never pick the less likely
  side of a group. Never pick a correct score: the tool does not ask you for one, and correct
  score is the noisiest market in football.
- Prefer the outcome you judge most dependable, not the biggest number and not the biggest
  model edge. A 55% Over 2.5 is a better main prediction than a 22% longshot that happens to
  carry a large edge.

## What the model's outcome labels mean

`model_probability_pct` is the model's own probability for that outcome. Where a price was
typed, you will also see `market_probability_pct`, `model_edge_points`,
`model_expected_return_pct` and `flagged_as_possible_value`. Read `04-odds.md` before using
them.
