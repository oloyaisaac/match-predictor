# How much to trust the data

Sample size decides how much weight your view should carry. The tool tells you the numbers; you
tell the reader what they mean.

## The thresholds

| Games sampled for a team | How to treat it |
| --- | --- |
| 1 to 4 | Weak. The model's rates are mostly league average. Flags are switched off entirely, so nothing on the page is marked as value. |
| 5 to 9 | Fair at best. The model has some signal but a single hot week can move it a lot. |
| 10 to 19 | Fair. Reasonable for a view, not for a strong one. |
| 20 or more | Good, provided the rates are not extreme. |

The league sample matters too. Fewer than 5 league matches means the baseline itself is shaky,
so every team is being measured against a number that could move.

## What to say

- **Set `data_quality` honestly**: `weak`, `fair` or `good`. Do not upgrade it because the
  numbers look interesting.
- **Set `confidence` to match.** Thin data plus a strong claim is the single worst failure mode.
  If the sample is weak, say so in the headline and set confidence to `low`.
- **Name the specific weakness.** "Both teams have 6 matches, so the goals-prevented figures are
  close to league average" is useful. "The data is limited" is not.
- **Extreme inputs need a sentence.** A team with very high xG, or a strongly negative
  goals-prevented figure, is either genuinely extreme or a data-entry problem. Note that the
  reader should check it.

## What not to do

- Do not fill gaps with memory. If the request does not say how many games were sampled, say
  that the sample size is unknown rather than assuming it.
- Do not treat a small sample as an opportunity. "Only 4 games, so anything can happen" is not
  analysis.
