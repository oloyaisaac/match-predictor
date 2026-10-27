# ⚽ Match Predictor

A simple football match prediction calculator. Enter **5 numbers per team** from
[Sofascore](https://www.sofascore.com) and get win/draw/loss probabilities, the most
likely scorelines, Over/Under 2.5 and Both-Teams-To-Score — powered by a Poisson model
(the same basic math professional prediction models use).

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

1. **Attack** — xG, xGOT and xA together estimate how many goals a team *should* score.
2. **Opponent's goalkeeper** — a keeper with high Goals Prevented steals goals from you.
3. **Duels won** — winning more physical battles gives a small edge.
4. **Home advantage** — applied automatically.
5. **Poisson math** — the expected-goal numbers are converted into the probability of
   every possible scoreline, which add up to the win/draw/loss percentages.

## 💪 Team strength index

Below the score matrix you'll find two split bars, recalculated live as you type.
They are **informational only** — they do not change the expected-goals or Poisson
results above; everything else works exactly as before.

- **Attack strength** — each team's `(xG + xGOT)` as a share of both teams' combined
  `(xG + xGOT)`, shown as a percentage. The two sides always add up to 100%.
- **Defense strength** — a 50/50 blend of each team's share of the combined
  Goals prevented and the combined Duels won. The two sides also add up to 100%.

Read the four numbers as the two matchups: home attack vs away defense, and
away attack vs home defense. If all inputs in a pair are zero, the bar falls back to 50/50.

## 🧪 Backtesting harness

Below the prediction card is a fully offline backtesting engine. It runs the **exact same
model math** as the live calculator (via a shared `predictMatch()` function) over a list of
past matches and reports how accurate the model really is — because you cannot improve what
you don't measure.

### Dataset format (CSV)

Paste CSV text, upload a `.csv` file, or build a dataset row-by-row with the *"log the match
currently in the form"* helper. Columns (header row required, any column order accepted):

| Column | Meaning |
|---|---|
| `home`, `away` | Team names (optional, for display) |
| `h_xg, h_xgot, h_xa, h_gp, h_dw` | The 5 home-team inputs, same as the form |
| `a_xg, a_xgot, a_xa, a_gp, a_dw` | The 5 away-team inputs |
| `hg`, `ag` | Actual full-time home / away goals (the truth used for scoring) |
| `odds_h, odds_d, odds_a` | Optional bookmaker decimal odds, for the market benchmark |

`fthg`/`ftag` are accepted as aliases for `hg`/`ag`. Rows with missing or non-numeric required
values are skipped with a count. The app ships with a clearly-labelled **synthetic sample
dataset** so the harness works out of the box — replace it with matches you log yourself.

### What the scores mean

- **1X2 pick accuracy** — how often the single highest-probability outcome actually happened.
- **Brier score** (0–2, lower better) — squared error of the three probabilities; a uniform
  1/3-each guess scores 0.667.
- **Log loss** (lower better) — punishes confident wrong predictions hard; uniform = 1.099.
- **RPS (Ranked Probability Score)** — like Brier but respects the home → draw → away ordering,
  so calling "home" when "away" won costs more than calling "draw".
- **Calibration table** — groups every predicted probability into 10% buckets and compares the
  average prediction against the observed frequency. A calibrated model shows matching numbers.
- **Over 2.5 / BTTS Brier & log loss** — the same scoring for the binary markets.
- **Bookmaker benchmark** — when odds are supplied, the margin (overround) is removed and the
  same scores are computed for market probabilities, showing exactly who is sharper.

### The honest ceiling

No model can be 100% right on single matches: football contains irreducible randomness (red
cards, deflections, referee decisions). Professional targets are **calibration** and slightly
beating the closing market over *thousands* of matches. Use the harness to track whether changes
to the model actually improve these scores out-of-sample rather than trusting vibes.

## 🚀 How to use

Just open `index.html` in any browser — no installation, no internet needed, zero dependencies.

Or use it online via GitHub Pages (if enabled): `https://oloyaisaac.github.io/match-predictor/`

## ⚠️ Disclaimer

Educational tool. Probabilities are estimates based on small samples (5-6 matches), not
guarantees. Always also check injuries, suspensions and team news. Bet responsibly or not at all.
