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

The file is also ready to deploy to GitHub Pages — Settings → Pages → Deploy from
branch `main` serves it at `https://oloyaisaac.github.io/match-predictor/`.

Pages is **not enabled on this repository at the moment** (GitHub reports
`has_pages: false`; a successful deployment ran on 18 October, but nothing serves
today). While the repository is private, Pages from a private repository also
requires a paid plan, so the URL only goes live once Pages is enabled — and, for a
private repository, once the plan allows it.

## 🧪 Tests

The model ships with a test suite that loads `index.html` into a Node `vm` context
with a stub DOM and asserts on the numbers the page actually renders — no browser,
no test framework, no dependencies:

```bash
npm test          # or: node --test
```

There are 9 tests: the default prediction sums to 100%, invalid inputs hide the
results and recover, the scoreline tails are included, team names are escaped,
negative goals-prevented values still produce valid bars, the defensive index
responds in both directions and equals 1.00 at league-average inputs, and goals
prevented accepts its full −50–50 range. Two further tests guard the promises in
this README: that `index.html` references no external resource, and that it keeps
a single inline `<script>` (the form the harness can evaluate).

Run bare `node --test`, or name a file. Node does not accept a directory argument
(`node --test tests/` fails), which is why the bare form is what CI and
`npm test` use.

CI runs the suite on Node 20 and 22 for every push and pull request
(`.github/workflows/test.yml`).

## 📄 License

MIT — see [`LICENSE`](LICENSE).

## ⚠️ Disclaimer

Educational tool. Probabilities are estimates based on small samples (5-6 matches), not
guarantees. Always also check injuries, suspensions and team news. Bet responsibly or not at all.

Input ranges: xG, xGOT and xA 0–10; goals prevented −50–50; duels won 0–200. League xA and defensive averages must be positive (at least 0.01). Predictions are withheld if inputs imply more than 20 expected goals for either team.
