# How the tool's model works

Read this before you comment on the model's numbers. If you understand what the model can and
cannot see, you can say something useful about it instead of restating it.

## The pipeline

1. **Inputs.** For each team: expected goals (xG), expected goals on target (xGOT), expected
   assists (XA), goals prevented and duels won. For the league: the same averages plus the
   number of matches sampled. On the main page the numbers can be split by venue
   (home games only for the home side, away games only for the away side).
2. **Shrinkage.** Every raw rate is pulled toward the league average with a Bayesian prior of
   **8 matches** (`SHRINK_K = 8`). A team with 3 matches of data is mostly league average; a
   team with 30 matches is mostly its own record. This is deliberate: small samples lie.
3. **Attack blend.** A team's attacking rate is `0.55 xG + 0.25 xGOT + 0.20 (XA / league XA) xG`.
   xG carries the most weight because it is the most repeatable; xGOT is partly finishing and
   partly noise; XA is creativity.
4. **Defence.** The opponent's rate is scaled by a defensive index built from goals prevented
   (the signal) and duels won (a volume stat that barely moves it, weight 0.15). The index is
   capped at **+/-15%** (`DEF_RANGE = 0.15`), so a defence can never dominate a match on its own.
5. **Home advantage.** Home sides are boosted by **1.14** and away sides dropped by **0.86**.
   These two factors average to exactly 1, so a league of average teams still scores the league
   total that was typed in.
6. **Score model.** Independent Poisson for each team's goal count, with a Dixon-Coles
   low-score correction (`DC_RHO = -0.04`) because independent Poisson under-prices 0-0 and 1-1.
7. **Markets.** The score matrix is summed into 1X2, Over/Under 2.5 and Both Teams To Score.

## What this means when you reason

- **The model is conservative with thin data.** If a team has 5 matches, its rates are mostly
  league average, so the model will look "boring" and close to 50/50 on most markets. That is
  the shrinkage working, not the model missing something. Say so.
- **The model cannot see form.** A team that has won five in a row but whose underlying xG is
  flat will look average. You may note that the numbers do not capture recent form, but you
  may not assert what the form is.
- **The model is a baseline, not an oracle.** Its own measured record against real closing
  prices is **negative**: over 101,518 priced matches its picks returned **-3.0%** at the best
  available price, and its "beats-the-price" picks returned **-6.2%**, with the closing line
  out-predicting it. Any edge you see is a research lead, not a proven advantage.
- **Do not treat a green verdict as a recommendation.** The tool's price test only says what a
  price pays *if* the model's percentage is right. It is a filter for further research.
