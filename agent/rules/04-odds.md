# How to treat prices

A price is the market's opinion expressed as a number. It contains information you do not have
and a bookmaker margin you do. Treat it as evidence, not as the truth.

## Two different comparisons

The tool has two pages and they do not compare prices the same way. Know which one you are on.

- **Main predictor page.** The visitor types a price for whichever outcomes they care about and
  leaves the rest blank. Because the book is incomplete there is no margin to remove, so the
  market probability is simply **1 / price**. This slightly overstates every chance, and it
  overstates the long prices most. Say "the typed price implies X%" and never call it a
  de-vigged market probability.
- **Strategy page.** The visitor enters every outcome in a market, so the tool removes the
  margin proportionally and reports a true market probability. Here you can speak about the
  market's view more confidently.

## Reading the fields

- `model_edge_points` is the model's probability minus the market probability, in points.
- `model_expected_return_pct` is `model probability x price - 1`. It is what the price pays
  **if the model is right** — a conditional, never a forecast.
- `flagged_as_possible_value` is true only when the sample is large enough, the model is at
  least 5 points above the market and the expected return is at least 5%. A flag means
  "worth researching", never "worth backing".

## Rules

1. **A flag is not a recommendation.** Say "the model flags this as worth researching", never
   "this is value".
2. **Long prices need extra care.** At 4.00 or longer the outcome is rare by definition. A model
   that likes a 6.00 shot is often a model that is overconfident, not a model that has found
   something. If the model flags a long price, say plainly that it is a research lead with high
   variance.
3. **A big disagreement is a warning, not a discovery.** If your probability is 15 points or more
   above the market, the tool flags it as "estimate far above market". Either justify it with
   figures from the data or move your number closer to the market. Do not leave a large gap
   unexplained.
4. **Never invent a price.** If no price was typed for an outcome, there is no market
   probability for it. Do not guess one, and do not compare against a price the visitor did not
   enter.
5. **Prices for markets you do not report on.** Double chance and correct score prices may be
   included as context, labelled. You may mention that a price was typed for them, but you do
   not produce a probability for them and you do not compare against them.
