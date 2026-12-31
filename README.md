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

### Pasting the numbers instead of typing them

Each team card has a **📋 Paste this team's numbers** box. Copy the line you are looking at on
Sofascore — `xG 1.48 · xGOT 1.46 · xA 1.03 · Goals prevented 0.85 · Duels won 51.0`, or the raw
row from the lineups tab — paste it, and press the button (or Ctrl/Cmd + Enter). The five boxes
fill themselves and the prediction redraws.

Paste the **whole lineups block** — both teams, in one go — and both cards fill at once: the
text is cut at the two team names already typed into the page, and each half is parsed on its
own. One copy fills ten numbers.

It reads what is there and nothing else: a partial paste fills what it recognised and tells you
what is still to type; a line with no recognisable stat is refused rather than written into the
model. Comma decimals (`1,53`) and negative goals prevented (`-1.40`) are handled, and `xG` never
swallows `xGOT`. The parser is `Predictor.parseStats()` in `predictor.js`, so it is covered by the
test suite; one team at a time, since the first number of each kind on the line is the one that
counts.

### Is there an API for these five numbers?

Short answer: not a free, official one. This is worth knowing before buying anything.

- **Sofascore** has no public API, no developer portal and no key programme. The endpoints behind
  their app are internal, undocumented and protected, and automated access is against their Terms
  of Use — anything sold as "the Sofascore API" is an unlicensed third-party wrapper that breaks
  when they change the site. That is why this page reads the numbers off the page and pastes them,
  rather than pretending to have a feed.
- **FootyStats** (footystats.org/api) does sell an official key, but its data is goals, xG, BTTS,
  Over/Under, corners and cards — **not** xGOT, xA, goals prevented or duels won. Of the five
  inputs here it can supply xG, plus the league averages.
- The stats that match all five of these inputs (xGOT, xA, post-shot xG, goalkeeper goals
  prevented) come from licensed providers such as Opta/Stats Perform or Sportmonks, which are
  paid, contract-level services.

So the honest options are a paid licensed feed wired into the API, or the paste box above. The
paste box costs nothing and keeps the tool within the terms of the site it reads from.

**What about `api-anything`?** Tested (v0.7.0) and not used, for reasons that are worth writing down
because "just learn the site's API" comes up a lot:

- It is a **traffic recorder with a browser attached** — `playwright-core` plus `learn`/`capture`,
  driving a real Chromium while you are logged in, then replaying what it saw. Nothing about that
  reaches past the key: for FootyStats the endpoints are already documented and already called with
  plain `fetch`, and the gate is the paid subscription, not the plumbing.
- For Sofascore it would be the same bypass this page refuses to write, done by a third party on
  our behalf. It records the site's own internal calls — that is the thing their Terms of Use
  forbid, whoever presses the button.
- It cannot run where this app runs: `playwright-core` ships no browser (`Executable doesn't exist
  at ~/.cache/ms-playwright/chromium_headless_shell-…`), and its learned operations live in
  `~/.api-anything` on whichever machine did the learning. A serverless function has neither a
  browser nor that directory.

Where it *would* earn its place: a site with a legitimate free web UI, no docs, and an account you
hold — run `api-anything learn`, then `api-anything export <site>` / `client <site> --out code.js`,
and commit the plain `fetch` code it emits. That has to happen on your own machine, signed in as
you; paste the export here and it can be wired in like the FootyStats endpoint.

### ⬇ The FootyStats button

The page can take xG straight from FootyStats, which is the one licensed feed wired in so far.
Press **⬇ Fill xG from FootyStats**, above the team cards, and:

- both team names (and the match date, if you set one) are sent to this site's own
  `/api/footystats` endpoint;
- that endpoint runs on the server, holds `FOOTYSTATS_API_KEY`, looks the fixture up in that day's
  matches, and reads each club's last-6 xG average (`xg_for_avg_overall`, or the home/away split
  when *venue-specific mode* is ticked);
- the two xG boxes fill, **`Matches sampled`** is set from the sample the feed returned (5, 6 or 10
  — the nearest to the model's 6), and
  the prediction redraws.

What it will not do is pretend. xGOT, xA, goals prevented and duels won are not in FootyStats, so
they are named in the message ("Still to type: xGOT, xA, goals prevented, duels won") and left
exactly as they were. With no key configured the button says so and tells you where to put it —
`FOOTYSTATS_API_KEY` in Vercel → Settings → Environment Variables — rather than failing silently.
An unreachable API and a fixture that is not there are reported as different things.

Two details worth knowing:

- Names are matched strictly on purpose. `Levante` finds `Levante UD`, and `H.Be'er Sheva` finds
  `Hapoel Be'er Sheva`, but `Manchester United` never pairs with `Manchester City` — a wrong
  fixture would silently fill the card with another club's xG, which is worse than no answer.
- Responses are cached for five minutes inside the function, because the cheapest FootyStats
  plans allow 180 requests an hour.

**If you would rather not pay:** nothing breaks and nothing else in the tool is gated. The paste
box fills all five inputs, and the matchday paste above settles the saved list, so the whole
workflow — inputs and results — costs nothing and needs no account. The FootyStats button is the
only paid part, and it buys two of the ten numbers per match. Leave `FOOTYSTATS_API_KEY` unset and
the button simply explains that.

**What FootyStats costs:** their tutorial says API access needs a subscription starting at
**£29.99 per month**; the package comparison lists tiers by request limit (180 / 1,800 / 3,600 /
4,500 per hour) and by how many leagues you can select, and you pick your leagues in the account
page. Every endpoint can be tried first with `key=example`, which serves English Premier League
2018/19 data — enough to see the field names before paying.

**Can the page fetch the numbers itself?** No — and it deliberately never tries. Fetching them
means calling Sofascore's internal endpoints from a server: undocumented, protected against
automated access, against their terms, and revocable at any moment without notice — a dependency
that would take the whole page down with it. `index.html` makes no request to Sofascore at all,
which is also why it works offline; the numbers arrive because you copied them.

## 🏟️ Home advantage

Automatic — you don't enter anything. **Home ×1.14, away ×0.86**, from the measured split of
~240,000 matches: home sides average 1.50 goals and away sides 1.14 against a per-team average
of 1.32. The two factors average to exactly 1, so a league of average teams still scores
exactly the league total you typed in — the old ×1.12/×0.95 pair quietly added 3.5% to every
match, which is why Over 2.5 and BTTS used to run hot.

## 🧠 How the model thinks (plain words)

1. **Shrink the sample** — every entered stat is pulled toward the league average, because
   5–6 matches of xG is a noisy sample (xG only stabilises after ~20 matches).
2. **Attack** — shrunk xG (55%), xGOT (25%) and xA (20%) estimate how many goals a team *should*
   score, scaled so an average attack reproduces the league average it is judged against.
3. **Opponent's defense** — each team's shrunk Goals prevented forms a defensive index
   (1.00 = league average); the opponent's attack is divided by that index. It is deliberately
   weak: at most ±15%, because that is all the signal the saved history shows in it.
4. **Home advantage** — applied automatically.
5. **Poisson math with the low-score correction** — the expected-goal numbers become the
   probability of every scoreline. The four low scores are nudged by the Dixon–Coles correction,
   because independent Poisson under-prices 0-0 and 1-1 by 1–3 points, and the matrix is
   renormalised. Every market is then read off that one matrix. The size of that nudge is −0.04,
   chosen by sweeping it against 101,518 priced matches rather than taking the textbook −0.10 —
   see *"Does any of this beat the market?"* below.
6. **The record card is descriptive** — self-reported scores do not change the model.

## 🎚️ Two ways in: overall averages or venue form

The numbers you type decide the accuracy far more than any weight in the model, so there are
two ways to enter them:

- **Overall averages (default).** The team's overall xG, xGOT, xA, goals prevented and duels
  won, over its last ~6 matches home and away. The model adds the measured home advantage itself
  (×1.14 / ×0.86).
- **Venue-specific (tick the box).** The home team's **home** games and the away team's **away**
  games — the venue filter on Sofascore. That information is real and the model throws it away
  when you mix venues, so in this mode the boost is folded into the league baseline instead of
  being applied on top: an average home side is judged against 1.14 × the league average, an
  average away side against 0.86 ×, and neither is boosted a second time.

The two descriptions of the same average team produce **exactly the same expected goals**
(tested), so switching mode never silently inflates or deflates a prediction — it only decides
whether the venue form you entered is used or averaged away. The mode travels with the saved
record, so the server recomputes exactly the numbers that were on screen.

## ⚠️ Check these inputs

Under the prediction, the page lists anything about the numbers that looks like a data-entry
mistake — never blocking the calculation, because only you can see the page you copied from:

- a league average xG that is really a **whole-match total** (2.7 when it should be ~1.35);
- xGOT entered **above** xG, or xA far from its usual 70–80% of xG (the boxes are easy to swap);
- **both goals prevented left at 0**, which is the empty box rather than a stat;
- the same team pasted into both columns, or a duel count outside the usual 30–70;
- a sample of fewer than four matches, where the model leans almost entirely on the league average.

Each warning names the field and the reason. The prediction still runs — but you now know why it
might be wrong.

## 🎯 What these exact prices have been worth

Above the prediction, each of the nine markets is matched against the saved history in
**5-point bands**: if today's Over 2.5 is 57%, the panel shows every settled match that was
quoted 55–60%, how many there were, and how many actually came in. A band with fewer than three
settled matches says so rather than pretending. This is the honest answer to "can I trust this
number?", and it is where the model's weak spots show up first: a price that keeps coming in
far below what it claims is not an opportunity.

## ✅ What to do with this match (the price gate)

Directly under the six scorelines sits the panel that turns them into a conditional price
check. Every row — the six correct scores first, then both sides of ten grouped markets
(1X2, double chance, Over/Under 2.5 and BTTS) — is shown with three numbers: the model's
percentage, **Needs**, and a box for the price you can actually get.

**Needs is 100 ÷ the percentage**, and it is the only arithmetic that decides whether a price
passes the model's conditional price test. An 11.2% scoreline needs **8.93 or better**; at 6.00
the same bet loses roughly a third of the stake on every ticket, *if the model's 11.2% is
right*. Type the price you can get and the row turns green (`✓ passes the model’s price test ·
+12% if right`) or red (`✗ does not pass · −33% if right`). The **Supplied-price comparison**
below the tables ranks only the valid prices you entered by model return; it does not fetch or
discover live odds. The banner names the strongest supplied price that passes the model's test,
or says that no supplied price passes.

Price boxes use broad market-specific input limits to catch obvious typos: 1X2 prices must be
1.05–1000, correct scores 2–1000, and double chance, goals and BTTS 1.01–1000. These are input
sanity checks, not a live-odds validator and not evidence that a particular price is fair.

A price can pass the model’s break-even line and still be a high-variance research lead. The
panel therefore adds **research flags** for outcomes that are less likely than not, priced at
4.00 or longer, or where the model probability is at least 15 percentage points above the
market-implied probability. These flags do not change the arithmetic; they stop a green price
test from being read as a low-risk pick. The strategy page and AI opinion use the same
guardrails.

The main predictor has **three ways to ask the AI**, and they send the same request with a
different focus:

- a **floating button**, fixed to the right under the research menu so it stays in place however
  far the page is scrolled — this one asks about the match as a whole;
- a button **under the home team's five inputs** — this one asks the AI to lead with that team's
  numbers;
- a button **under the away team's five inputs** — the same, for the away side;
- **Analyse both teams** and **Analyse the odds** — each runs one stage of the chain below.

The floating button runs **all three stages in order**, and each stage is handed the opinions
before it:

1. **Both teams** — attack, defence and how far the sample can be trusted. No prices yet.
2. **The odds** — the typed prices, judged against the model and against stage 1.
3. **Final recommendation** — the standing rules, the inputs, and the AI's own two earlier
   opinions, weighed into one answer.

The earlier opinions travel as text and are labelled as the assistant's own reasoning, not as
data, so a later stage cannot treat them as evidence. They are capped in length so a long answer
cannot swamp the next stage. Each stage is a separate generation, so the chain costs three times
the quota of one opinion — the two stage buttons exist so a reader can ask for one stage alone.

The focus is decided on the server from a fixed `home`/`away` value, so a browser cannot ask for
anything the page does not offer. The panel title names the team the question was about. Clicking it asks the AI for its own
view using the xG inputs currently on the page **and the prices typed into the price gate**. The
AI returns its own main prediction, probabilities, reasons and checks; the page compares those
numbers with the model and with the typed prices, and keeps the research flags visible. It is a
second opinion, not a betting recommendation.

Because the gate lets a visitor price one outcome and leave the rest of a market blank, the
comparison uses `1 / price` as the market probability rather than de-vigging a complete book —
the same convention as the page's own "needs" column. Prices for markets the AI does not report
on (double chance, correct score) still travel to the AI as context, labelled, so it knows they
were typed but does not invent a probability for them.

Every verdict is deliberately conditional, because the model's percentages are estimates and
the model's own record against real prices is negative: a **reality check sits inside the
panel** — over 101,518 backtested matches against real closing prices, this model's picks
returned −3.0% at the best available price, its "beats-the-price" picks −6.2%, and the closing
line out-predicted it. A green verdict means the supplied price passes the model's conditional price
test — a filter for checking the match further, **never proof of an edge**.

Why the panel exists: the model's top three scorelines landed in **29.1%** of the saved matches
against the 28.2% it claimed, so the percentages are honest — but correct-score is the
widest-margin market in football (20–30%, against 3–5% on a goals line), and the margin is loaded
hardest onto the popular scores, which are exactly the ones at the top of the list. The panel's
own note says the same thing on every match: the six together cover about half the outcomes, the
first one is worth about one match in eight, and the grouped markets below are where a playable
price usually is.

The arithmetic lives in `predictor.js` as `fairPrice(p)` and `gate(p, price)`, so the page, the
tests and any future caller agree on it.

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
league averages using signed deviations. Goals prevented carries the signal; Duels won is a
possession/volume stat that showed **no** relationship with goals conceded in the saved
history (correlation −0.07 for goals prevented, +0.10 for duels), so it only nudges the
index now:

```
gp_deviation = asinh((shrunk_GP − avg_GP) ÷ max(avg_GP, 1))
duel_deviation = asinh((shrunk_duels − avg_duels) ÷ max(avg_duels, 1))
def_index = 1 + 0.15 × tanh(0.85 × gp_deviation + 0.15 × duel_deviation)
```

The index stays between 0.85 and 1.15: strong enough to matter, small enough that a noisy
goalkeeper stat cannot rewrite a prediction. Very small changes can still be hidden by rounding; the index is shown to four decimal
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

## 💾 Saving a prediction & the percentage history

A percentage like "Over 2.5: 80.5%" used to disappear the moment you changed a number. **Save prediction**
(in the Prediction card) stores the match in Supabase, keeps every number, and later records what actually
happened — so the next time 80.5% appears you can see how the last 80.5% went.

### What one saved row contains

- the two team names, plus an optional match date and league;
- all 16 inputs (10 team stats, 5 league averages, the matches sampled);
- both expected-goal values;
- the **six most likely scorelines** with their probabilities, so an old row can always show the
  score it was pointing at;
- the nine percentages the page shows: home / draw / away, 1X, X2, 12, over 2.5, under 2.5, both teams to score;
- once the match is played, the real score and the time it was entered — and therefore a hit or a miss
  for every one of those markets.

Rows saved before the scoreline column existed have none stored: the page derives them from
the row's own stored expected goals with the same matrix, so no saved match is ever blank there.

The browser sends only the raw inputs. `api/predictions.js` recomputes the model with `predictor.js`
(the same file the page uses) before storing anything, so a saved row can never hold percentages the page
did not show. Saving the identical prediction twice updates the existing row instead of duplicating it.

### The saved list

One row per saved match: date, the two teams, the 1X2 pick, Over/Under 2.5, BTTS, the **most
likely scorelines** (top two, with their percentages), the real score once you enter it, and a
tick or cross per market group. “▸ Inputs, prediction & history” opens the full record,
including the six most likely scorelines.

### The point: "the same percentage, last time"

At the **top of the Prediction card**, directly under the save bar, sits **🔁 Same percentage, last time**.
For each of the nine markets it finds the settled predictions whose stored percentage is **exactly** the
number this match shows (80.5% matches 80.5%, not 80.4%) and lists them:

- every matching match as its own chip — **team names, the real score and ✓ or ✗** for that market, newest
  first — so "Mantova 2–1 Palermo ✓" is the actual result, not an estimate;
- up to four results inline; any further ones sit behind a "+N earlier matches" toggle;
- how many settled matches had that percentage, how many hit, how many missed;
- the hit rate — but only from **3 similar matches**. Below that it says how many are recorded and "need 3",
  because one lucky match is not a rate;
- today's percentage repeated in the row, so the panel reads on its own above the prediction.

Markets with no exact match yet are listed in one muted line under the rows ("No settled match yet has had
exactly: Draw 23.9% · X2 66.9% …") rather than nine empty rows.

If Over 2.5 has been at 80.5% four times and only two came in, that is worth knowing before trusting
today's 80.5%. It is your own record, not a calibration curve: exact matching is strict (a 0.1-point
difference is a different bucket) and a handful of matches proves very little.

### Opening a saved prediction

Under each match in the saved table is **“▸ Inputs, prediction & history”**. It opens the full record:

- **📝 The inputs that produced it** — each team's xG, xGOT, xA, goals prevented and duels won, the five
  league averages and the matches sampled, laid out side by side so you can see exactly what went in.
- **📊 What it predicted** — both expected-goal values and all nine percentages, each marked ✓ or ✗ against
  the real score once you have entered it.
- **🔁 What these same percentages had done before this match** — only matches saved *before* it are counted,
  so this is the record exactly as it stood when the prediction was made, not one that later results have
  rewritten. Each row shows the chips (team names, score, ✓/✗) and, from three matches, the hit rate.

Clicking any result chip in the top panel opens the saved prediction it describes, so you can jump from
"Over 2.5 was 80.5% and lost" to the inputs behind that match. Scores typed into an unsettled row are kept
if you open another row while deciding.

### What went right and what went wrong

Type the real score into the saved table and the model's pick in each group — 1X2 winner, over/under 2.5,
both teams to score — is marked ✓ or ✗. The line above the table totals it, for example:
"12 settled of 19 saved · 1X2 winner right 7/12 (58%) · Over/Under 2.5 right 8/12 (67%) · Both teams to score
right 6/12 (50%)". Unsettled rows are listed but never counted.

### The model's record card

Under the saved list, **“📋 The model's own record card”** scores the model against every
settled prediction in the table: for each of the nine markets it shows how many matches were
saved, the average percentage it said, the percentage that actually happened, and the gap.

The card is descriptive only. Self-reported results are not verified and **do not feed
back into predictions**. Automatic calibration is disabled until a separately curated,
verified set of unique fixtures and raw (uncorrected) forecasts has been evaluated
walk-forward on held-out matches. Until then the page and API use the uncorrected model.
Previously saved corrected forecasts remain historical records; they must not be used as raw inputs.

New saved predictions retain the model's raw fractions in `raw_probabilities`; older rows
without that field remain unknown rather than being guessed. To evaluate a curated dataset,
run `node scripts/evaluate-calibration.js verified-fixtures.json`. The JSON array must contain
one unique `fixtureId` per match, `forecastAt`, `kickoffAt` and `verifiedAt` UTC timestamps,
`resultSource`, integer `homeScore`/`awayScore`, and `rawProbabilities` with `over25` and
`btts` as fractions. Forecasts must predate kickoff and result verification must follow it.
A trusted operator must independently verify source provenance and fixture identity: a source
label alone is not proof. The script reports walk-forward Brier scores using only results
verified before each forecast; it never enables calibration. Review sufficient representative
out-of-sample results and provenance before implementing an approval/activation process.

#### Recommended: prospective operator-led collection

Use `scripts/calibration-ledger.js` from a trusted machine with a correct UTC clock. It
recomputes the raw model from the supplied inputs, records the model file hash, and refuses
a forecast at or after kickoff. Record one forecast per stable, independently checked fixture
ID. For example, put this request in `calibration-data/forecast.json` (use the actual fixture
identifier, source, future UTC kickoff and pre-match values):

```json
{
  "fixtureId": "official-competition:fixture-id", "homeTeam": "Home", "awayTeam": "Away",
  "fixtureSource": "official fixture URL or citation", "kickoffAt": "2030-01-02T15:00:00Z",
  "inputs": { "h_xg": 1.48, "h_xgot": 1.46, "h_xa": 1.03, "h_gp": 0.85, "h_dw": 51,
    "a_xg": 2.16, "a_xgot": 2.16, "a_xa": 1.53, "a_gp": 2.17, "a_dw": 45.2,
    "lg_xg": 1.35, "lg_xgot": 1.3, "lg_xa": 1.1, "lg_gp": 1, "lg_dw": 50, "lg_n": 6 }
}
```

```sh
mkdir -p calibration-data
node scripts/calibration-ledger.js forecast calibration-data/ledger.jsonl calibration-data/forecast.json
# After the match, independently verify the final score and source, then create result.json:
# {"fixtureId":"official-competition:fixture-id","homeScore":1,"awayScore":2,
#  "resultSource":"official final-result URL or citation"}
node scripts/calibration-ledger.js result calibration-data/ledger.jsonl calibration-data/result.json
node scripts/calibration-ledger.js export calibration-data/ledger.jsonl > calibration-data/verified.json
node scripts/evaluate-calibration.js calibration-data/verified.json
```

The result command records the time the operator enters the score; it does **not** retrieve
or independently verify scores. A citation, fixture name or timestamp can be wrong: the
operator must check the official source, final status, fixture identity and score and retain
an audit trail. Protect and back up the ledger in access-controlled, tamper-evident storage;
a local append-only convention is not a cryptographic guarantee. `calibration-data/` is
ignored by Git. Include all preselected fixtures, not just favourable results, and handle
postponements and abandoned matches explicitly in the audit rather than inventing scores.
The script refuses duplicate fixture IDs and duplicate result entries. It cannot detect the
same match filed under different IDs. A stale `.lock` after a crash needs manual review.
This collection workflow does not change or enable production calibration.

### Does any of this beat the market? (the odds backtest)

Run over **101,518 matches** in 22 divisions across 11 countries, 2002–2021, against the real
closing prices in football-data.co.uk's free season files — `scripts/backtest-odds.js`, and
`reports/odds-backtest.md` for the full write-up (run the script with
`--report reports/odds-backtest.md` and it writes exactly what it prints to that file; the
`reports/` folder is ignored by Git, so regenerate it there if you want the numbers behind
this section). The model runs through the same
`Predictor.compute()` the page uses, fed goals in place of xG because nobody has xG for 2002.

| | Model | Closing line |
|---|---|---|
| Log loss | 1.0539 | **1.0128** |
| Top pick lands | 45.9% | **49.4%** |

- Every betting strategy tested lost money: the model favourite −3.0% at the best price, the
  "value beats price by 5%" rule −6.2% (−9.5% on draws alone), Over 2.5 −2.5%.
- **Shopping for the price is the only thing that measured positive:** the same picks paid −5.4% at
  Bet365, −5.3% at the market average, and −1.8% at the best price across bookmakers. About 3.5
  points, on 101,518 bets.
- The three-way probabilities are well calibrated (home said 44.6% and happened 44.9%, draw 26.8%/26.8%,
  away 28.6%/28.3%); goal totals are unbiased on average but compressed at the tails (called 27% for
  Over 2.5, happened 40%).
- Correct-score prices are not in those files, so the scoreline gate itself is arithmetic, not
  backtested. What the backtest does support is the habit behind it: never take a short price.
- **The draw is almost never the pick, and that is arithmetic:** it is the model's top choice in
  **0.26%** of 101,518 matches (the closing line does it 0.39%). A draw is rarely the single most
  likely result in football. When a result *was* a draw the model had picked home 85% of the time.
  The page states where the draw stands under the three bars: the gap, the fair price, and a flag
  on draw-heavy reads (30%+, where draws actually came in 29.5% over 12,278 matches).
- **The draw was miscalibrated and is now fixed.** It used to read 28.2% where 26.8% happened; the
  low-score correction was −0.10 and is now **−0.04**, chosen by sweeping it against all 101,518
  matches: better log loss and draw Brier on both halves of the sample, in 18 of 22 divisions, and
  the draw now reads 26.8% against 26.8% actual. The four divisions that prefer the old value are
  the genuine grinds (Serie B, Ligue 2, Segunda, Serie A) — a league-aware value would need more
  evidence than this sample gives. On the current default card the floors are: **1–1 needs 8.70**;
  2–2 needs 15.67; X2 needs 1.59.

### Settling a matchday from one paste

Recording results one row at a time is the last piece of typing the tool asks for, so the saved
list takes a paste: **📋 Paste the matchday's scores and settle several rows at once**. One score
per line, in any of the shapes people copy —

```
Mantova 2-1 Palermo
Levante v Racing 1 - 1
13/12 Besiktas 3:0 Antalyaspor (FT)
```

— and every line is paired with a saved row this browser owns. What it will and won't do:

- a line pasted the **other way round** (`Palermo 1-3 Mantova`) still settles the row, with the
  goals swapped to match the row's home/away;
- a row that **already has a score** is reported, not overwritten;
- a row saved from **another browser** is reported, not written to — the server refuses those
  anyway, so the page says so up front;
- a line with **no saved row** is named (with its score) rather than silently dropped;
- club names are matched by the same strict rule the FootyStats lookup uses, so a near-miss like
  `Manchester City` never lands in a `Manchester United` row.

The status line ends up like *"Recorded 2 scores. 1 already settled (Levante v Racing). 1 saved
from another browser (OFI v Anderlecht). 1 with no saved row (Arsenal 3–1 Chelsea)."*

### Who can do what

There is no login. Everyone can read the list and its track record, and anyone can save. Each browser
receives a random token (in `localStorage`) the first time it saves; only that browser may enter a result
or delete the rows it created. Clearing site data or switching device loses those rights — the rows stay
readable, and everything saved is public, so do not put anything private in a team name or league.

### Where it lives

Rows are stored in Supabase (project `bizflow-uganda-db`, table `public.match_predictions`) and are reached
only through `api/predictions.js`. The table has row-level security enabled with no policies, and
`anon`/`authenticated` are revoked, so the browser cannot query it directly: every read and write goes
through the function.

Set these on the Vercel project (Production, Preview and Development), then redeploy:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | the project's service-role key |

The service key stays in the function's environment and never reaches the browser; never commit it.
Without both variables the page predicts exactly as before and the save button says saving is not
configured.

For a fresh database apply [`migrations/001_match_predictions.sql`](migrations/001_match_predictions.sql)
with the Supabase SQL editor or migration tooling, followed by `002_scorelines.sql`,
`003_rate_limit_raw_forecasts.sql` and `004_rate_limit_scopes.sql`. For an existing installation
apply 002, 003 and 004.
Back up the database before applying migrations. The schema denies direct anonymous access;
the server uses the service-role key.

### Limits worth knowing

- The page loads the 300 newest saved rows (500 at most); the history panel only compares what it loaded.
- On Vercel, AI, prediction, FootyStats and Football Charts endpoints use a shared Supabase
  fixed-window limiter (8 AI, 30 prediction writes, 120 prediction reads, 30 FootyStats lookups,
  120 Football Charts requests per IP per 10 minutes). Vercel supplies
  `x-vercel-forwarded-for`; only a valid single address is accepted. An unavailable limiter
  fails closed with 503 (the FootyStats and Football Charts endpoints fall back to a
  per-process window only when Supabase is not configured at all). Vercel must be the trusted
  edge; an upstream proxy may make many users share its address. Off Vercel the
  development-only limiter is per-process and must not be used as a production security
  boundary. The database stores an HMAC of the address, not the address itself (set the
  optional `RATE_LIMIT_HMAC_SECRET` environment variable to keep that digest key separate from
  the service-role key); expired rows are cleaned opportunistically. Fixed windows allow
  bursts across window boundaries and IP-based limits are not a substitute for authentication.
- Percentages are rounded to one decimal before they are compared, which is exactly the number on screen.
- Team names accept letters, numbers, spaces and `. & ' ( ) / + -` (60 characters); dates must be real
  calendar dates (`2026-11-26`).

## 🚀 How to use

Just open `index.html` in any browser — no installation, no internet needed for predicting, zero dependencies.
Saving predictions is the one part that needs the deployed site: the save API and the database are not
reachable from a `file://` page, so the button explains that instead of failing silently.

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

176 tests across twenty-three files. The page-level ones load `index.html` and check what
it draws: the default prediction sums to 100%, invalid inputs hide the results and
recover, the scoreline tails are included, team names are escaped, negative
goals-prevented values still produce valid bars, the defensive index responds in
both directions and equals 1.00 at league-average inputs, goals prevented accepts
its full −50–50 range, the price gate draws six scores plus both sides of ten grouped
markets with `needs = 1 / p` on every row and never claims a bet is good (the reality
check and the conditional verdict strings are pinned), the supplied-price comparison
updates, rejects invalid inputs, and keeps research flags on risky passes, the floating AI
button is present, carries the class that makes it float, and is wired to the main-input AI
endpoint, the prices typed into the price gate are sent to the AI and compared per outcome, the
analyst's standing rules in `agent/rules/` load in order and still carry the guardrails, a team
button asks about that team only, typed gate prices do not carry into a different
match, the "as it stood" history excludes matches settled after the
prediction was saved, a pasted Sofascore line is parsed into the five
numbers (including `xG` vs `xGOT`, decimal commas, a negative goals prevented, and a
two-team block split by the team names — including a name that contains the other's),
a pasted matchday that matches two saved rows is refused rather than guessed, and the
FootyStats endpoint answers correctly with no key, with a bad request, with a fixture
that is not there, with an ambiguous fixture, with an API that is down, and from its
own five-minute cache. Two further tests guard the promises in
this README: that `index.html` references no external resource, and that it keeps a
single inline `<script>` (the form the harness can evaluate).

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

## Experimental strategy lab

The corner menu links to a separate, browser-only historical backtest; it does not replace
the original predictor. Upload historical CSV files as described in the lab. It tests an
independent goal-rate Poisson baseline using only prior dates, with 1X2, total goals and
BTTS probability scores and simulated bets when compatible odds are present. No live feed,
payment system, validated betting edge or commercial data license is included. The lab
explains the warm-up, assumptions, missing odds, and risks. Verify data-provider terms
before using any data commercially; a free download is not necessarily licensed for resale.

The football model itself lives in `predictor.js`; `index.html` uses it for the display and
`api/predictions.js` uses it to recompute a saved prediction. Market and result maths shared by the
page and the API live in `predictions.js`.

Run `npm ci` and then `npm test` (Node 20.11 or newer; Linux is required for the bundled Chromium test). CI also applies all migrations to a clean PostgreSQL database. For local development run
`npm run dev` and open `http://localhost:3000` (set `PORT` to change it). This is a
minimal development server, not a production server. It serves the static pages and
same-origin `/api/*` handlers. Without credentials the calculator works and optional
services report that they are not configured. To exercise integrations, set
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, or
`FOOTYSTATS_API_KEY` in the shell before starting it; use separate development
resources and never commit secrets. Check `/api/predictions` for configuration and
run `npm test` for the local HTTP smoke test. Vercel remains the production runtime;
[DEPLOYMENT.md](DEPLOYMENT.md) records what is deployed where, which migrations and
environment variables are live, and how to reproduce the backtest numbers.

## Experimental match strategy

The corner menu also links to a separate upcoming-match strategy. Enter league home/away
scoring averages, each team's venue-specific goals scored and conceded per game, and
optionally complete sets of decimal bookmaker odds. A shrinkage-based goal model estimates
1X2, over/under 2.5 and BTTS, and compares its probabilities against margin-adjusted odds.
The experimental strategy uses Football Charts' documented free REST API through a constrained same-origin Vercel function to load competition seasons and upcoming fixtures, then computes venue-specific team goal rates and league goal baselines from completed results. It requires no API key and caches provider responses briefly. Odds remain manual. The provider's free tier is for personal/research use, requires attribution, and does not grant resale rights; do not use its data in a commercial product without permission. The strategy also has a separate ESPN public-scoreboard display for live status; ESPN's endpoint is unofficial and undocumented. Neither feed makes the model an in-play predictor. Confirm provider terms and match data before use.
The model and its fixed opportunity filters are experimental, uncalibrated, and not proof
of profitability. It does not replace or change the original calculator.

## The analyst's standing rules (`agent/`)

The AI's instructions are not buried in JavaScript. They live as markdown in **`agent/rules/`**,
one file per subject, and `lib/agent-rules.js` reads them in filename order and sends them as the
system instruction on every request.

```
agent/rules/01-identity-and-limits.md   who it is, and the hard limits
agent/rules/02-how-the-model-works.md   the pipeline, the constants, and what it cannot see
agent/rules/03-markets.md               the seven outcomes and the consistency rules
agent/rules/04-odds.md                  how to read typed prices (1 / price, no de-vig)
agent/rules/05-data-quality.md          when a sample is too thin to support a view
agent/rules/06-risk-and-language.md     the four research flags and the words to avoid
agent/rules/07-output-contract.md       the JSON it must return, and the style
```

Why this shape:

- **It is editable by anyone.** Changing how the analyst behaves is a text edit, reviewed like
  any other change, not a code change.
- **It is testable.** `tests/agent-rules.test.js` checks the folder loads in order, that the
  guardrails the tool depends on are still present, and that a missing folder falls back to the
  built-in instruction instead of breaking the service.
- **It is explicit about the model.** The rules state the real constants (prior weight 8,
  defensive limit ±15%, attack blend 0.55/0.25/0.20, home 1.14 / away 0.86, Dixon-Coles
  −0.04) so the analyst reasons about the model rather than guessing at it.
- **It cannot silently vanish.** `vercel.json` ships `agent/**` with the AI function, because a
  serverless bundler cannot trace a directory that is read with `fs.readdirSync`.

### What the saved predictions already taught it

`agent/rules/08-measured-lessons.md` holds lessons measured on the tool's **own 133 settled
predictions** (2026-11-26 to 2026-12-27), each with its sample size:

- **Over 2.5 and BTTS in the 50–60% band are closer to a coin flip.** Quoted 52.9% against 44.2%
  actual on 43 matches, and 53.9% against 44.4% on 54. In the 60–70% band the same markets were
  accurate.
- **The model over-predicts goals**: 3.25 expected against 2.98 scored across 133 matches.
- **Home wins are quoted slightly high** (46.6% against 44.4%) and away wins slightly low (30.7%
  against 33.1%); the draw was accurate.

The supporting notes, with the full tables, are in `agent/notes/`. Four fixtures were saved twice
in that period, so the effective sample is 129 matches, not 133 — recorded in a note so the next
analysis does not count a duplicated fixture as two observations.

### Teaching it from settled matches

`agent/notes/` is the learning loop. After a match is settled, a note records what the tool said,
what happened and what it means. A lesson is only promoted into `rules/` once the **same** pattern
has been observed at least three times and is not explainable by chance — one match is noise, and
a rule built on one match is how a model starts fitting noise. `notes/README.md` has the bar and
`notes/_template.md` the shape.

To see exactly what the analyst will be told:

```bash
node -e "console.log(require('./lib/agent-rules.js').systemInstruction())"
```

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

### Checking that it actually works

`GET /api/ai-analysis` reports whether a key is configured. Adding `?check=1` asks Google which
models each key can see — that spends **no** generation quota, so it proves the key and the model
names are right, but not that an answer can be produced. Adding `&generate=1` spends one tiny
generation and reports the raw outcome:

```bash
curl 'https://olo-match-predictor.vercel.app/api/ai-analysis?check=1&generate=1'
```

Read `check.generation`: `ok: true` means the whole path works. `ok: false` with a status and a
detail is the actual Google error — a quota message, a rejected key, or a model that stopped
early. That is the difference between "the connection is fine" and "the connection is fine but
Google will not answer".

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
| 1 | `gemini-3.5-flash-lite` | Fastest and cheapest, and the one the free tier actually answers with |
| 2 | `gemini-3.8-flash` | Previous generation, on the free tier, no shutdown date |
| 3 | `gemini-4-hydrogen` | Newest general model, on the free tier, no shutdown date |

The order is measured, not assumed. A live probe on 2026-12-31 against the free tier returned:
`gemini-4-hydrogen` never answered within 12 seconds, `gemini-3.8-flash` answered `503 high
demand`, and `gemini-3.5-flash-lite` answered in 4.0 seconds. Leading with the large models meant
a request could spend its whole budget failing before reaching one that works, so the model that
is reliably available comes first and the larger ones are the fallback.

To use a different model without changing code, set an optional `GEMINI_MODEL` environment
variable (comma-separated IDs are tried first, then the list above). Deliberately not used:
`gemini-4-carbon` and `gemini-4-argon` (paid tier only), the `gemini-2.5` family
(deprecated; rerouted from 1 December 2026), `gemini-2.0` and older (shut down), and
preview models. Requests use the current Interactions API with a JSON schema; sampling
settings such as temperature are not sent because Gemini 4 models no longer accept them.

On Google's free tier, content sent to the API may be used to improve Google's products,
and live web search ("grounding") is not available; both change on the paid tier.
