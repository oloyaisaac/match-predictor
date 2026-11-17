# ⚽ Match Predictor

A simple football match prediction calculator. Enter **5 numbers per team** from
[Sofascore](https://www.sofascore.com) and get win/draw/loss probabilities, the most
likely scorelines, Over/Under 2.5 and Both-Teams-To-Score — powered by a Poisson model
(the same basic math professional prediction models use). Inputs are **Bayesian-shrunk
toward the league average** and **adjusted for the opponent's defensive strength** before
any probability is calculated, so a 5–6 match hot streak against weak teams can't dominate.

## 🔢 The 5 inputs per team (all from Sofascore's Lineups tab)

| Input | Where to find it on Sofascore |
|---|---|
| **xG** per match | Next to the team name in the lineup header |
| **xGOT** per match | Next to the team name in the lineup header |
| **xA** per match | Switch the lineup view to *passing* |
| **Goals prevented** | Switch the lineup view to *goalkeeper* |
| **Duels won** | Switch the lineup view to *defending* |

## 🏟️ Home advantage

Automatic — you don't enter anything. The home team gets the standard **+12%** scoring
boost that decades of football history show home teams enjoy.

## 🧠 How the model thinks (plain words)

1. **Shrink the sample** — every entered stat is pulled toward the league average, because
   5–6 matches of xG is a noisy sample (xG only stabilises after ~20 matches).
2. **Attack** — the shrunk xG, xGOT and xA together estimate how many goals a team *should* score.
3. **Opponent's defense** — each team's shrunk Goals prevented and Duels won form a defensive
   index (1.00 = league average); the opponent's attack is divided by that index. A 1.20 defense
   cuts expected scoring by ~17%, a 0.80 defense inflates it by 25%.
4. **Home advantage** — applied automatically.
5. **Poisson math** — the expected-goal numbers are converted into the probability of
   every possible scoreline, which add up to the win/draw/loss percentages.

## 🎯 Opponent adjustment & Bayesian shrinkage

No historical database or extra data entry is required — the correction is computed entirely
from the 10 numbers already entered, plus a small set of editable league averages (hidden
under *"League averages & sample size"*, with sensible defaults).

**Bayesian shrinkage** is applied to all five stats of both teams:

```
shrunk = (n × raw + k × league_average) ÷ (n + k)
```

- `n` is the matches-sampled setting (default **6**, matching Sofascore's rolling window).
- `k = 8` is the fixed prior weight. At n = 6 the league average carries ~57% of the weight;
  by n = 20 that falls to ~29%, so mature-season data is trusted more.
- Edit the five league averages when predicting in a stronger or weaker league; the blank/invalid
  sample size must be a whole number between 1 and 38. Invalid or blank inputs show an error instead of a prediction.

**Defensive index** — the shrunk Goals prevented and Duels won are compared with their
league averages using signed deviations. A smooth bound limits extreme inputs without the
old hard cutoff that made the index stick at 0.60 (or 1.60). An index of 1.00 still
represents league-average inputs. The formula is a heuristic, not a calibrated model:

```
gp_deviation = asinh((shrunk_GP − avg_GP) ÷ max(avg_GP, 1))
duel_deviation = asinh((shrunk_duels − avg_duels) ÷ avg_duels)
def_index = 1 + 0.4 × tanh((gp_deviation + duel_deviation) ÷ 2)
```

The index stays between 0.60 and 1.40 and responds gradually to changes in either defensive
input. Very small changes can still be hidden by rounding; the index is shown to four decimal
places. Attacking inputs don't change the defensive index. Stats and league averages must
use comparable units (for example, both per match).

Each attack is then divided by the *opponent's* index. This replaces the old fixed
goalkeeper/duel multipliers with a single measured, relative adjustment. The **adjustment
card** above the prediction shows every raw → adjusted value, both defensive indices and the
exact multiplier applied to each attack, so nothing changes invisibly.

## 💪 Team strength index

Below the score matrix you'll find two split bars, recalculated live as you type.
They are **informational only** — they use the raw (unshrunk) inputs and do not change
the expected-goals or Poisson results above.

- **Attack strength** — each team's `(xG + xGOT)` as a share of both teams' combined
  `(xG + xGOT)`, shown as a percentage. The two sides always add up to 100%.
- **Defense strength** — a 50/50 blend of each team's share of the combined
  Goals prevented and the combined Duels won. Negative goals-prevented values are shifted equally so the lowest is zero before calculating shares. The two sides also add up to 100%.

Read the four numbers as the two matchups: home attack vs away defense, and
away attack vs home defense. If all inputs in a pair are zero, the bar falls back to 50/50.

## 🚀 How to use

Just open `index.html` in any browser — no installation, no internet needed, zero dependencies.

Or use it online via GitHub Pages (if enabled): `https://oloyaisaac.github.io/match-predictor/`

## ⚠️ Disclaimer

Educational tool. Probabilities are estimates based on small samples (5-6 matches), not
guarantees. Always also check injuries, suspensions and team news. Bet responsibly or not at all.

Input ranges: xG, xGOT and xA 0–10; goals prevented −50–50; duels won 0–200. League xA and defensive averages must be positive (at least 0.01). Predictions are withheld if inputs imply more than 20 expected goals for either team.

## Experimental strategy lab

The corner menu links to a separate, browser-only historical backtest; it does not replace
the original predictor. Upload historical CSV files as described in the lab. It tests an
independent goal-rate Poisson baseline using only prior dates, with 1X2, total goals and
BTTS probability scores and simulated bets when compatible odds are present. No live feed,
payment system, validated betting edge or commercial data license is included. The lab
explains the warm-up, assumptions, missing odds, and risks. Verify data-provider terms
before using any data commercially; a free download is not necessarily licensed for resale.

Run automated checks with `node --test tests/*.test.js`.

## Experimental match strategy

The corner menu also links to a separate upcoming-match strategy. Enter league home/away
scoring averages, each team's venue-specific goals scored and conceded per game, and
optionally complete sets of decimal bookmaker odds. A shrinkage-based goal model estimates
1X2, over/under 2.5 and BTTS, and compares its probabilities against margin-adjusted odds.
The experimental strategy uses Football Charts' documented free REST API through a constrained same-origin Vercel function to load competition seasons and upcoming fixtures, then computes venue-specific team goal rates and league goal baselines from completed results. It requires no API key and caches provider responses briefly. Odds remain manual. The provider's free tier is for personal/research use, requires attribution, and does not grant resale rights; do not use its data in a commercial product without permission. The strategy also has a separate ESPN public-scoreboard display for live status; ESPN's endpoint is unofficial and undocumented. Neither feed makes the model an in-play predictor. Confirm provider terms and match data before use.
The model and its fixed opportunity filters are experimental, uncalibrated, and not proof
of profitability. It does not replace or change the original calculator.

## The AI's own opinion (experimental strategy)

Section 5 of the experimental strategy can ask Google's Gemini API for its own view of the
match: its own probabilities for every outcome, its own expected goals, a confidence level
and its reasons. It is optional: without an API key the rest of the page works exactly as
before and the AI buttons stay disabled.

- **What the AI sees:** everything on the page. The raw data (league averages, each team's
  home or away record with games sampled, the two team names, any bookmaker odds entered)
  and the strategy model's full analysis (expected goals, probability for every outcome,
  and with odds its edge, expected return and value flags). The server function
  `api/ai-analysis.js` recomputes the model itself with `strategy.js`, so the browser
  cannot feed the AI made-up results.
- **Main prediction:** the AI names the one outcome it stands behind most, shown at the
  top of its answer with the model's and the market's probability for the same outcome.
  The server rejects a pick that is not the most likely outcome in its own market by the
  AI's own numbers.
- **What it is asked to do:** weigh both and give its own numbers, not repeat the model's,
  and say where it agrees or disagrees with the model and whether a value flag is
  believable.
- **How the two are compared:** after the AI answers, the server works out the gap between
  the AI and the model by arithmetic. When odds were entered it applies the same value
  filters (5-point edge, 5% expected return, 5+ games) to the AI's numbers.
- **What it cannot do:** it has no live data (no injuries, line-ups or news), it is told
  not to use anything it remembers about the named teams, and it never changes the
  model's probabilities. Each market must total about 100% or the answer is rejected.
- **How much to trust it:** the AI's probabilities are a language model's judgement, not a
  tested statistical method. They are uncalibrated, can be overconfident, and can differ a
  little between runs. Because the AI has seen the model's numbers it tends to stay close
  to them, so the two agreeing is not independent confirmation. It is a second opinion,
  not advice.
- **Where the key lives:** in a `GEMINI_API_KEY` environment variable on the Vercel
  project. It is never sent to the browser and must never be committed to this repository.
- **Spare keys:** optional `GEMINI_API_KEY_2` and `GEMINI_API_KEY_3` variables. If an attempt fails, the same model is retried with the next configured key
  before falling back to another model. The page reports each switch as it happens.
  Rejected keys are not retried on subsequent models. Google counts quota per project, not per key, so a
  spare key only adds capacity if it was created in a different Google project.
- **Limits:** requests from other websites are refused, input is validated, and each
  address is limited to 8 AI opinions per 10 minutes per server instance. That slows abuse;
  Google's per-project quota is the hard limit.

### Setting it up

1. Create a key at [Google AI Studio](https://aistudio.google.com/api-keys).
2. In Vercel open the project, then *Settings > Environment Variables*, and add
   `GEMINI_API_KEY` for the Production environment. Add `GEMINI_API_KEY_2` and
   `GEMINI_API_KEY_3` there as well for the second and third keys. Never put keys in
   source code or share them in chat.
3. Redeploy (merging to `main` does this). On the strategy page press **Test AI
   connection** to see which models the key can use.

### Models

Model IDs were checked against Google's models, pricing and deprecations pages on
15 November 2026. The function tries them in this order and moves on if one is missing,
retired or out of quota, and the page shows which model actually answered:

| Order | Model ID | Why |
|---|---|---|
| 1 | `gemini-4-hydrogen` | Newest general model, on the free tier, no shutdown date |
| 2 | `gemini-3.8-flash` | Previous generation, on the free tier, no shutdown date |
| 3 | `gemini-3.5-flash-lite` | Fastest and cheapest, on the free tier, no shutdown date |

To use a different model without changing code, set an optional `GEMINI_MODEL` environment
variable (comma-separated IDs are tried first, then the list above). Deliberately not used:
`gemini-4-carbon` and `gemini-4-argon` (paid tier only), the `gemini-2.5` family
(deprecated; rerouted from 1 December 2026), `gemini-2.0` and older (shut down), and
preview models. Requests use the current Interactions API with a JSON schema; sampling
settings such as temperature are not sent because Gemini 4 models no longer accept them.

On Google's free tier, content sent to the API may be used to improve Google's products,
and live web search ("grounding") is not available; both change on the paid tier.
