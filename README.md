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

## 🚀 How to use

Just open `index.html` in any browser — no installation, no internet needed, zero dependencies.

Or use it online via GitHub Pages (if enabled): `https://oloyaisaac.github.io/match-predictor/`

## ⚠️ Disclaimer

Educational tool. Probabilities are estimates based on small samples (5-6 matches), not
guarantees. Always also check injuries, suspensions and team news. Bet responsibly or not at all.
