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

## 🚀 How to use

Just open `index.html` in any browser — no installation, no internet needed, zero dependencies.

Or use it online via GitHub Pages (if enabled): `https://oloyaisaac.github.io/match-predictor/`

## ⚠️ Disclaimer

Educational tool. Probabilities are estimates based on small samples (5-6 matches), not
guarantees. Always also check injuries, suspensions and team news. Bet responsibly or not at all.
