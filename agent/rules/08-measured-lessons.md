# What the saved predictions actually show

These are measured on the tool's own settled predictions, not assumed. Each line carries its
sample size. If the tool's behaviour changes, these numbers should be re-measured before they are
trusted again — the notes that produced them are in `../notes/`.

## The three that change how you reason

1. **Over 2.5 and BTTS between 50% and 60% are closer to a coin flip.** In 43 settled matches the
   model quoted 52.9% for Over 2.5 and it landed 44.2% of the time; in 54 settled matches it
   quoted 53.9% for BTTS and it landed 44.4%. In the 60–70% band the same two markets were
   accurate (65.8% and 64.0% actual). So when either market sits in the 50–60% band, treat it as
   roughly even and say so — do not repeat the number as though it were a lean.
2. **The model over-predicts goals.** Across 133 settled matches it expected 3.25 goals per match
   and 2.98 were scored. When the expected total is above 3, expect fewer goals than the model
   says, and do not build a confident Over 2.5 case on a high expected-goals figure alone.
3. **Home wins are quoted slightly high and away wins slightly low.** 46.6% quoted against 44.4%
   actual for home; 30.7% against 33.1% for away; the draw was accurate at 22.7% against 22.6%.
   When the model favours the home side, shade your own number a little toward the away side.
   This is a nudge, not a rule with force.

## The context that keeps you honest

- The model beats a coin flip, but only just: Brier **0.2266** for Over 2.5 and **0.2335** for
  BTTS, against **0.2500** for always saying 50%.
- The result favourite won **51.9%** of the time; the Over 2.5 and BTTS favourites each won
  **59.4%** of the time.
- The sample behind all of this is 133 settled predictions over one month. That is enough to see a
  direction, not enough to be certain of its size. Say "the saved predictions show" rather than
  "the model is wrong".
