# End-to-end audit — match-predictor

Reviewed 2026-12-25, branch `arena/cfe7c0a5-match-predictor` at commit `988ec98`.
Scope: every file in the repository — `predictor.js`, `predictions.js`, `strategy.js`, `research.js`,
`basketball.js`, `live-data.js`, `football-charts*.js`, `ai-analyst*.js`, all four `api/*` functions,
`lib/rate-limit.js`, `scripts/*`, `migrations/*`, `index.html`, `strategy.html`, `research.html`,
`basketball.html`, `tests/*`, CI workflows, and the README's claims.

All 131 tests pass after `npm ci` (the one local failure before install was the missing
`playwright-core` browser dependency, an environment issue, not a project bug). The dev server
serves every page, degrades gracefully without credentials, and blocks path traversal.

---

## 1. Executive summary

This is an unusually honest project. There are **no "sure odds" or guaranteed-profit claims
anywhere** — I grepped every page and the README for them. The model math (Poisson +
Dixon–Coles, shrinkage, the price gate `needs = 1/p`, EV = p × odds − 1) is **correct**, the
saved-prediction pipeline is genuinely walk-forward-safe (server recomputes, calibration is
disabled and gated behind a prospective operator workflow), and the test suite asserts on real
numbers. The main football backtest (`scripts/backtest-odds.js`) has the right shape: rolling
features, history folded in *after* evaluation, era splits for the rho sweep.

The audit therefore found no critical correctness bug in the football model itself. The issues
that matter are:

1. **The price gate's verdict language overstates what the evidence supports** — the panel says
   "Play it" and "✓ worth it · +12%" per match, while the project's own 101,523-match backtest
   measured the model favourite at **−3.0% ROI** and the closest analogue of the value rule at
   **−6.0%**. The arithmetic is right; the *certainty framing* is not supported.
2. **The name-matching rule is looser than advertised** and can silently settle the wrong saved
   row or fill the wrong club's xG (e.g. *Inter* vs *Inter Miami*, *Arsenal* vs *Arsenal Tula*).
3. **Two validation-tool defects**: the odds backtest has a small intra-day lookahead and one
   mislabeled strategy row; the "as it stood" history panel leaks results settled *after* a
   prediction was saved.
4. **The basketball predictor is an unvalidated model with invented constants and zero input
   validation** (NaN propagates to "NaN%" probabilities), presented in the same UI language as
   the calibrated football model.

Everything else is minor: doc drift, a missing referenced report, no rate limit on two API
endpoints, and edge cases in the CSV/parse helpers.

---

## 2. Findings by priority

Severity: **critical** = must fix before the tool is trusted for its betting-decision purpose;
**major** = wrong or misleading output in realistic use; **minor** = correctness/consistency
nits, hardening, docs.

### Fix status (updated after implementation)

All 19 findings are implemented on this branch; the suite is 151 tests, all passing. New or
extended tests are named per finding. Constants and the betting-rule filters themselves were
left unchanged on purpose — the findings were about honesty and correctness around them, not
the constants. After implementation, BOTH backtest scripts were re-run end-to-end on the
documented jokecamp/FootballData mirror of football-data.co.uk (463 season files, 11 countries,
22 divisions, 2002–2021): 101,518 matches scored — the quoted numbers in the UI and README now
match that reproducible run exactly (favourite −3.0%, value rule −6.2%, market log loss 1.0128
vs model 1.0539, draw top pick 0.26%), and the new strategy-flag harness measured the page's
own flags at **−10.6% ± 0.9% over 103,036 flat bets** — the strongest possible confirmation of
M6's "never call these value" decision.

| ID | Fix | Verified by |
|----|-----|-------------|
| C1 | Verdicts are conditional ("✓ clears fair line · +12% **if right**"), "Play it" renamed to "Strongest price the model likes", and a reality check with the measured −3.0% / −6.0% / closing-line numbers sits inside the gate panel; strategy.html §4 quotes the same numbers; no gambling vocabulary left in UI copy | `tests/prediction.test.js` — verdict strings, gate_reality copy pinned; "Play it:" asserted absent |
| M1 | `teamsMatch` tightened to whole-line-or-token containment; `pairResults` prefers the unambiguous pairing, refuses a genuinely ambiguous paste (409-style `ambiguous` list) instead of guessing, and the reversed-paste goals swap works again (`straight.length ?`) | `tests/results.test.js` — ambiguous paste refused, unique pair settles, goals swapped on reversed paste; `tests/model.test.js` parseStatsForTeams containment cases |
| M2 | `scripts/backtest-odds.js` evaluates every match on a date against the pre-date state, then folds the whole day in (the same discipline as `research.js`) | `tests/backtest.test.js` — same-day row swap produces an identical report; verified on the real 101,518-match mirror run (grouping survives live data) |
| M3 | Over-row relabelled ("Over 2.5 in every priced match", "… only when the model prefers over", "Over 2.5 value (5% edge)") with the value variant actually filtered by the 5% edge | `tests/backtest.test.js` — new labels pinned, old label asserted absent |
| M4 | Detail history "as it stood": rows settled after the prediction's `createdAt` are excluded from the record shown on a saved prediction | `tests/prediction.test.js` — later-settled row excluded, included again once the prediction postdates it |
| M5 | `basketball.js` validates every side input (`validateSide`: finite, in STAT_RANGES, refusal messages `Home <field>` / `Away <field>`), league definitions carry attack/defence baselines, and both pages (`basketball.html`, plus the README section) state the constants are invented, not fitted | `tests/basketball.test.js` — refusal cases, baseline formula (20.0 for the NBA defence example), identical-sides home edge ≈ 0.63 matches the normal CDF |
| M6 | Strategy-lab flag column and shortlist copy no longer claim value ("a disagreement worth investigating, not evidence of an edge"), de-vig longshot bias footnoted, AI section says the flag rules are arbitrary and unvalidated applied to uncalibrated numbers; `scripts/backtest-strategy.js` added so the flags can be scored walk-forward against real prices | `tests/strategy.test.js` (pinned strings preserved) + `tests/strategy-backtest.test.js`; real mirror run: 152,052 matches evaluated, flags 103,036 bets at −10.6% ± 0.9% |
| M7 | FootyStats and Football Charts join the shared Supabase limiter via new scopes (`footystats`, `charts` in migration 004); on Vercel they fail closed (503) when the limiter is unavailable; the per-process fallback applies only when Supabase is not configured at all | `tests/rate-limit.test.js`, `tests/footystats.test.js` (fail-closed paths), `tests/football-charts-proxy.test.js` (contract preserved), `tests/sql/migrations-smoke.sql` |
| m1 | Rho-sweep renormalisation clamps negative cells to zero and rescales; result sums to 1 | `tests/model.test.js` — sweep over ρ −0.04/−0.10/−0.16 at λ 12/3: no negative cells, sum 1 ± 1e-9 |
| m2 | Stale numbers reconciled: draw-at-odds note says 0.26% / once in 400, default-card floors computed from the shipped model (1–1 needs 8.70, 2–2 15.67, X2 1.59), test count, 300-newest limit, `reports/` regeneration note, FootyStats sample wording — and every quoted backtest figure (101,518, −3.0%, −6.2%, log loss 1.0539/1.0128) now comes from the documented mirror command | `tests/model.test.js` + `tests/prediction.test.js` pins; README re-checked against the real run |
| m3 | `parseStatsForTeams` splits a two-team block by whole names, so a name contained in the other's no longer steals the wrong half | `tests/model.test.js` — "Manchester United / Manchester United Women" style containment |
| m4 | Supabase error text is no longer passed through; clients get a generic message, details stay server-side | `tests/predictions-api.test.js` — error bodies carry no upstream detail |
| m5 | `pickXg` no longer scans for lookalike fields: renamed `xg_for_avg` is accepted explicitly, and venue contradictions (an "overall" field whose values equal the split sides) are refused | `tests/footystats.test.js` — renamed-field and venue-contradiction cases |
| m6 | Typed gate prices are keyed to the match (`gateMatchKey`) and reset when the match changes | `tests/prediction.test.js` — price renders for the same match, gone after the teams change |
| m7 | Backtest CSV reading uses the quote-aware `Research.parseCSV` with a plain-split fallback; skip/parse errors are counted and reported instead of silently dropped | `tests/backtest.test.js` + end-to-end run on a synthetic football-data.co.uk-shaped CSV |
| m8 | `Predictions.calibrated()` skips the squash/logit/expit round-trip when a group's delta is zero, so extreme probabilities are no longer pulled inward without a correction | `tests/predictions.test.js` — 0.9995 survives a zero-delta calibration untouched; identities still hold under a real correction |
| m9 | The limiter's HMAC key can be a dedicated secret (`RATE_LIMIT_HMAC_SECRET` ≥ 16 chars) instead of reusing the service-role key | `tests/rate-limit.test.js` — dedicated secret overrides, short secret ignored, fallback intact |
| m10 | The venue checkbox hint no longer claims equal percentages; it names the direction and the ≈6% size of the double-count shift and says to halve, not zero | `tests/prediction.test.js` — hint text pinned |
| m11 | `strategy.js` and `research.js` truncation comments match what the code does (limits documented, not mysterious) | `tests/strategy.test.js` behaviour unchanged; comments reviewed |

### CRITICAL

#### C1. The price gate presents model-relative EV as if it were a measured edge
- **Where:** `index.html` `refreshGate()` (line ~770: "Play it: …"), `gateVerdictCell()`
  (line ~733: "✓ worth it · +12%"), backed by `Predictor.gate()` in `predictor.js`.
- **Problem:** The arithmetic is correct — a bet at price `o` on probability `p` has EV
  `p·o − 1`, and `pass = o ≥ 1/p`. But the verdict is conditional on *the model's probability
  being right*. The project's own backtest (README §"Does any of this beat the market?") says
  the model favourite lost **−3.0%** at the best price and the "value beats price by 5%" rule
  lost **−6.0%** against 101,523 real closing prices, and the closing line beats the model on
  log loss (1.0128 vs 1.0544). So a green "+12%" on tonight's match is an *assertion the
  project's own evidence contradicts on average*. The panel's in-page notes discuss bookmaker
  margins but never repeat the backtest result; the disclaimers live at the page bottom.
  This is the one place where the product implies a certainty ("Play it") that none of the
  validation supports.
- **Why it matters:** This is the panel users act on. A user who never reads the README sees a
  green verdict computed from probabilities that, historically, underperform the market they
  are compared against. That is exactly the "implies certainty where none exists" pattern.
- **Fix (concrete):**
  1. Reword the verdicts to be conditional: "If the model's 11.2% is right, this price pays
     +12% — the model's own record vs closing prices is −3%, so treat it as a filter, not a
     signal."
  2. Add the measured numbers to the panel note (they are already known constants):
     "In 101,523 backtested matches this model's picks returned −3.0% at best price."
  3. Consider renaming "Play it" to "Strongest price the model likes" and "✓ worth it" to
     "✓ price clears the model's fair line".

### MAJOR

#### M1. `teamsMatch()` substring rule matches different clubs — wrong scores and wrong xG
- **Where:** `predictor.js` `teamsMatch()` line ~387 (`x.includes(y) || y.includes(x)`),
  used by `pairResults()` (settle-a-matchday flow) and `api/footystats.js` `findMatch()`.
- **Problem:** Verified by execution: `teamsMatch('Inter','Inter Miami') → true`,
  `('Arsenal','Arsenal Tula') → true`, `('United','Leeds United') → true`. Realistic
  collisions exist (*Sporting* vs *Sporting Gijón / Sporting Cristal / Sporting CP*; *Inter*
  in Serie A vs Inter Miami in Leagues Cup weeks). Concrete failure paths:
  - A pasted line "Inter Miami 2-0 X" settles the saved row "Inter vs X" (straight match on the
    first `find()`), writing a wrong score into the record that later feeds the
    "same percentage, last time" panels.
  - The FootyStats button can fill xG from the wrong club's fixture: `findMatch` returns the
    *first* fixture that matches in either orientation — no ambiguity check.
  The README explicitly stakes this function's design on strictness ("a wrong fixture would
  silently fill the card with another club's xG, which is worse than no answer").
- **Fix:** Keep the substring rule only when it is *unambiguous within the candidate set*:
  in `findMatch`, collect all matches and return `null` (or a `ambiguous` flag the page can
  report) when more than one fixture matches either orientation; in `pairResults`, require the
  full pairing (home AND away) to be unique across the loaded rows — if two rows match one
  pasted line, push it to a new `plan.ambiguous` list and report it by name. Also require a
  minimum word overlap for the substring branch (e.g. substring match only when the shorter
  name has ≥ 1 non-stopword word of length ≥ 4, or when the extra tokens are known suffix
  tokens: `ud`, `fc`, city names).

#### M2. The odds backtest has an intra-day information ordering the script's own claim forbids
- **Where:** `scripts/backtest-odds.js` line ~164 (`matches.sort((a,b) => a.date - b.date)`)
  and the sequential feature/evaluation loop (~line 185–210).
- **Problem:** Matches are processed one at a time; each match's rolling window is built from
  history *including earlier same-day matches* (file order, not kickoff order), before its own
  result is folded in. The comment says "built only from what was known before each kickoff" —
  that is not guaranteed within a day (a late kickoff's features can include an earlier
  fixture's final score that had not been played yet, or vice versa, depending on CSV order).
  The in-browser lab (`research.js`) handles this correctly by evaluating all same-date
  matches before updating any stats, and even has a test pinning it
  (`tests/research.test.js` "same-day fixtures do not affect each other"); `backtest-odds.js`
  does not. Materiality is probably small (only same-day pairs inside a 6-match window), but
  it invalidates the strict no-lookahead claim for the headline numbers.
- **Fix:** Group matches by date exactly like `research.js`: evaluate every match of a date
  using the pre-date snapshot, then fold all of that date's results in. Add the same
  order-independence test (`shuffled same-day input → identical output`) to
  `tests/backtest.test.js`.

#### M3. `overModel` strategy row in the backtest is mislabeled and unfiltered
- **Where:** `scripts/backtest-odds.js` line ~316 (`bets.overModel.push(overBet)` is
  unconditional) vs the printed label at line ~361: "Over 2.5 when model says over".
- **Problem:** `overModel` receives a bet for **every** match with an Over 2.5 price, not only
  when `p.over25 > 0.5`. `overValue` (computed at line ~318, `p.over25 > 0.5`) is never
  printed at all. Anyone reading the report draws the wrong conclusion about what "Over 2.5
  −2.5%" measured. A validation tool must label its strategies exactly.
- **Fix:** Print three rows with exact labels: "Over 2.5 in every match (no model filter)" →
  `overModel`; "Over 2.5 whenever the model prefers over" → `overValue`; "Over 2.5 value
  (5% edge)" → `valueOver`. Add a test asserting the label/bucket correspondence.

#### M4. "What these same percentages had done before this match" leaks later-settled results
- **Where:** `index.html` `detailHistory()` line ~1131:
  `state.rows.filter(other => Number(other.id) < Number(row.id))`.
- **Problem:** The panel promises "the record exactly as it stood when the prediction was
  made, not one that later results have rewritten". Filtering by `id < row.id` guarantees the
  *rows existed*, but includes rows whose scores were **entered after** this prediction was
  saved. A match saved before, settled after, contributes a "✓/✗" the user could not have
  known at save time — hindsight contamination in a panel specifically designed to avoid it.
- **Fix:** `id`-filter plus `settledAt`-filter: count an earlier row only when
  `other.settledAt && new Date(other.settledAt) < new Date(row.createdAt)`; say "settled
  before this prediction" in the header. Rows without `settledAt` are already excluded by
  `isSettled`. Trivial to implement and to test (`predictions.js` + a page test).

#### M5. Basketball predictor: no input validation, invented constants, no validation at all
- **Where:** `basketball.js` (`calculateFromLineupLeaders`, `EXPANSION_FACTORS`), `basketball.html`.
- **Problem:**
  - **No validation.** `basketball.html` reads inputs with `Number(el.value) || 0`, and
    `basketball.js` never checks them. Verified by execution: one `NaN` input (a cleared box
    that contained text, or `Number('')` fallbacks elsewhere) propagates to
    `homeWinProb: NaN`; the page then renders "NaN%" bars. Negative "sums" are also accepted
    silently.
  - **Invented, uncalibrated constants.** `ptsMultiplier 1.45`, `benchPtsShare 32.0`,
    `flowDiff × 0.35`, `(defPower − avgDefPower)/100` with a **league-agnostic** `avgDefPower`
    (stl 4 / blk 3 / reb 26 — NBA-ish; EuroLeague teams average ~34 rebounds, so EuroLeague
    defensive factors are biased downward). The shrinkage call hardcodes
    `shrink(raw, baseline, 15, 6)` regardless of how many games the user's numbers cover.
  - **No backtest.** The football pages got a 101k-match validation; basketball got none, yet
    it outputs "cover probability" and "fair odds" for spreads and totals in the same UI
    grammar as the validated football tool, with only a footer disclaimer.
- **Why it matters:** This is the least-supported model in the repo and the one most likely to
  be mistaken for the validated one.
- **Fix:** (a) Validate/range-check all 16 inputs in `calculateFromLineupLeaders` (throw with
  the field name, mirroring `strategy.js`'s `check()` pattern) and render an error instead of
  NaN. (b) Add the sampled-games count as an input and use it for `n` in `shrink`. (c) Make
  `avgDefPower` league-specific from `leagueReb/leagueAst` and add stl/blk baselines to
  `EXPANSION_FACTORS`. (d) Add a "not backtested — do not use for wagers" banner inside the
  results card, and/or a `scripts/backtest-basketball.js` harness before trusting it.

#### M6. Strategy-lab value flags are unvalidated and inherit the de-vig bias; the AI repeats them
- **Where:** `strategy.js` `compare()` line ~24 (`flag = eligible && edge≥.05 && ev≥.05`),
  `strategy.html` section 4 (green "Possible value", ranked shortlist), `ai-analyst-ui.js`
  (AI filter column applies the same flags).
- **Problem:**
  1. The **strategy model itself has never been backtested** — `research.js` implements an
     almost identical goals-based Poisson baseline *and* the harness to test it, but
     `strategy.js`'s venue-specific shrink model with the 5pp/5% filters is not wired into any
     walk-forward evaluation. The project's own football backtest measured the closest
     analogue ("value beats price by 5%") at **−6.0% ROI**, yet the page flags outcomes as
     "Possible value" in green with a ranked shortlist. The disclaimers ("cautious, arbitrary
     filters—not proof of an edge") are correct but the visual emphasis contradicts them.
  2. **Proportional de-vigging** (`market = (1/o)/Σ(1/o)`) is the method most exposed to the
     favourite–longshot bias: it removes margin evenly, so longshot "market probabilities" are
     overstated and favourite probabilities understated. An "edge" measured against a
     longshot-biased line is systematically overstated for longshots — the cheapest market
     segment to "beat" on paper. Both `strategy.js` and `research.js` use it; the backtest
     report and the model-vs-market Brier comparison inherit it.
  3. The AI opinion section applies the same filters to the AI's numbers and displays an
     "AI filter" column — layering one unvalidated signal on another looks like
     cross-validation but is not (the AI has seen the model's numbers).
- **Fix:** (a) Wire `strategy.js` into `research.js`'s walk-forward harness (or a script) and
  print the measured ROI next to the filter description; if it is negative, say so on the
  page. (b) Use a stronger de-vig (Shin or power/odds-ratio method) or at least document the
  bias and avoid flagging longshots on proportional de-vig. (c) Rename the flag column
  ("Model disagrees with market by ≥5 pts") and drop the green styling, or gate it behind the
  same measured-ROI caveat as C1. (d) In the AI table, label the AI filter as "same arbitrary
  filter applied to uncalibrated AI numbers".

#### M7. `/api/footystats` and `/api/football-charts` have no rate limiting
- **Where:** `api/footystats.js` (no limiter; each cache-miss costs 3 upstream requests:
  fixture + 2 `lastx`), `api/football-charts.js` (pure proxy).
- **Problem:** README documents limits for AI (8/10min) and predictions (30 writes, 120 reads),
  but these two endpoints are open. A script can burn the FootyStats paid quota (180 req/h on
  the cheap plan) in ~15 minutes of misses, or hammer the Football Charts upstream through
  your function. The predictions endpoint's DB limiter (`match_rate_limit`) already supports
  arbitrary scopes.
- **Fix:** Add a `footystats` scope (e.g. 30/10min) and a `charts` scope to
  `migrations/003…`'s `v_max` case and call `sharedLimit` in both handlers (fail-closed 503 on
  limiter errors, matching the other endpoints). Update the README limits table.

### MINOR

#### m1. Negative scoreline probabilities possible in the rho sweep
`Predictor.scoreMatrix` tau: with ρ = −0.10 or −0.16 (the sweep grid) and λ > 10, τ(0,1) =
1 + λρ < 0. Verified: λ=(12,3), ρ=−0.10 → one cell ≈ −1.8e-7. The shipped default −0.04 is
safe for the λ ≤ 20 cap (τ ≥ 0.2). Fix: in the sweep, clamp τ cells at ≥ 0 (or guard
|ρ| ≤ 1/λmax) so sweep comparisons at extreme λ aren't polluted; add a comment.

#### m2. Stale numbers between docs, comments and the UI
- `predictor.js` `drawNote` comment says the draw was the model's top pick in **0.84%** of
  101,523 matches; README says **0.26%** and the UI string says "once in 400" (0.25%). One of
  them is from an older run (likely pre-rho-change). 
- README's default-card floors ("1–1 needs 8.42; 2–2 needs 16.23; X2 needs 1.64") do not match
  what the current defaults produce (computed: 1–1 → 11.49% → **8.70**; 2–2 → 6.38% →
  **15.67**; X2 → **1.59**). Regenerate from the current `defaults` and add a test that pins
  the six default scorelines so this can't drift again.
- README: "118 tests across seven files" — actual **131 tests across 19 files**; "loads the 200
  newest saved rows" — `loadPredictions()` requests `limit=300`; "Matches sampled is set to 6"
  — the page sets `body.sample`, which `pickSample` may resolve to 5 or 10.
- README §backtest references `reports/odds-backtest.md` for "the full write-up", but
  `.gitignore` excludes `reports/` and the file is not in the repository — the write-up is
  unreproducible from the repo as shipped.

#### m3. `parseStatsForTeams` misattributes when one team name contains the other
`source.search()` finds the *first* occurrence, so with home "Manchester United" and away
"United", the away spot lands inside the home name and the slice boundaries swap the sides.
Fix: find the away spot at an index outside the home match (search again after the first
match's end), or require whole-word non-overlapping positions.

#### m4. Supabase error text is passed through to clients
`api/predictions.js` `rest()`: on non-OK responses the DB `message` (sliced to 200 chars) is
returned to the browser; PostgREST messages can name tables/columns/constraints. Map known
statuses (400/409/…) to short user-facing strings and log the detail server-side instead.

#### m5. `pickXg`'s last-resort field scan can pick a wrong field
The fallback accepts any stats key matching `/xg_for/i` + `/avg/i` when the four known fields
are absent — e.g. a visited/venue variant could silently fill. Restrict the fallback to a
curated list (or at least exclude `_home/_away/_visited_` when they contradict the requested
venue) and surface the chosen field name in the UI (it already returns `fields` — show it).

#### m6. Gate prices silently transfer across matches
`gatePrices` in `index.html` is keyed by scoreline-generic keys (`score_1_1`, `ou_over`, …)
and survives recomputes, so a price typed for match A's 1–1 is auto-applied to match B's 1–1
the moment a new match is analysed. Either key by match (a hash of the inputs) or clear
`gatePrices` when the teams change; at minimum show which price is pre-filled.

#### m7. Backtest CSV/parse nits
`parseDate` contains a duplicated dead regex line; `readCsv` splits on commas without quote
support (football-data files are unquoted today, but `research.js`'s `parseCSV` already
handles quotes — reuse it); `loadMatches` dedupes by date|home|away without the division, so
two divisions sharing a club name on the same day would silently drop one (rare).

#### m8. Calibration round-trip squash
`Predictions.calibrated()` squashes p into [0.002, 0.998] before applying a zero delta, so
probabilities < 0.2% or > 99.8% shift slightly even with calibration disabled (page and store
stay consistent with each other, so no mismatch — but the displayed number is not exactly the
model's). Skip the squash when `delta === 0`.

#### m9. HMAC key reuse in the rate limiter
`lib/rate-limit.js` HMACs the client IP with `SUPABASE_SERVICE_ROLE_KEY` as the key. Harmless
today (the digest is only a rate-limit key), but a dedicated secret (or a random per-project
salt in an env var) avoids reusing one secret for two purposes.

#### m10. Mode-mixing hint
Entering overall averages while "venue-specific" is ticked shifts λ by ~6% (verified: average
team, overall inputs in split mode → 1.4425/1.2595 vs 1.5390/1.1610). The sanity panel cannot
detect this reliably, but a one-line hint under the venue checkbox ("tick only if both
records are venue-filtered") would prevent the most common misuse.

#### m11. Strategy/research truncation
`strategy.js` and `research.js` sum the Poisson grid to i,j ≤ 30 without renormalising. For
λ ≤ 5 the tail mass beyond 30 is < 1e-15, so the 1X2 row can miss 1.0 by ~1e-16 — harmless,
but renormalising (as `predictor.js` does) would make the invariants exact and the existing
`1e-10` tests permanent.

---

## 3. The betting logic, examined skeptically

**Probability and EV arithmetic — correct.** `gate()`/`fairPrice()` implement `needs = 1/p`
and `EV = p·o − 1` exactly; the tests pin them. The strategy `compare()` EV is likewise
correct against the *offered* odds, with the flag requiring both a ≥5-point edge over the
de-vigged market and ≥5% EV. The Dixon–Coles sign convention is internally consistent
(ρ = −0.04 boosts 0-0/1-1 and trims 1-0/0-1), the matrix is renormalised, and all markets are
read off one matrix so they cannot contradict each other (tested to 1e-9).

**No false certainty in the copy — except the gate (C1).** The README, strategy and research
pages consistently say "not proof of profitability", "arbitrary filters", "not betting
advice". The single exception is the per-match "Play it / ✓ worth it" framing (see C1) —
that's where the product's own evidence (negative ROI on every model strategy tested, closing
line wins on log loss) should be printed next to the verdict.

**Backtest methodology — mostly sound, three gaps.**
- *Lookahead:* features are rolling, history folds in after evaluation, rho was swept with an
  early/late era split and a by-division check — good practice. Gaps: intra-day ordering (M2)
  and the fact that ρ = −0.04, the weights and DEF_RANGE were selected on the same 101,523
  matches that produce the headline scores (the era split mitigates but does not eliminate
  this in-sample optimism — the honest reading is "model ≈ market − margin", which is what the
  README reports).
- *Survivorship/selection:* rows without prices are skipped; both model and market are scored
  on the same subset, so the *comparison* is fair, but ROI is measured only where prices
  exist, and "best closing price across bookmakers" is optimistic — a real bettor cannot always
  get the max price at close, and closing prices themselves are the hardest to beat. The
  README states the shopping result (−1.8% best vs −5.3% average) honestly; add a line that
  best-of-N closing prices is an upper bound on achievable odds.
- *Overfitting:* the value filters (5pp/5%) are fixed, not optimised — good. The draw-note
  statistics (29.6% of 12,272 draws ≥30%) and the scoreline record (29.1% vs 28.2%) come from
  the self-reported Supabase history, which the project itself declines to use for
  calibration — treat those as anecdotal, and the README mostly does.

**Risks the project under-weights in the UI (they're in the README, not on the screens):**
- **Variance:** flat-stake ROI of −3% on 101k bets has a tight CI, but a user betting a few
  matches a week sees ±30% swings over months; the gate's "+12%" says nothing about the
  distribution. A per-bet staking/ruin note (even a static one) belongs in the gate panel.
- **Bankroll exposure:** there is deliberately no staking logic — good — but nothing on the
  page warns that positive-EV-looking flags cluster (many bets on the same day) and that
  correct-score markets carry the widest margin. The scorelist note covers margins; add a
  bankroll line.
- **Model error:** the five inputs are 5–6-match samples; shrinkage with k = 8 keeps ~57%
  weight on the league average at n = 6 — the model is mostly league-average + venue. That is
  the right instinct, but it also means the gate's fine-grained percentages (e.g. 11.2% vs
  11.5%) are mostly noise; the UI could round or band them more aggressively.

**What would make the betting layer trustworthy:** walk-forward validation of the *exact*
strategy model against closing prices with per-strategy ROI and CIs (the harness exists in
`research.js` — it just isn't pointed at `strategy.js`), a Kelly-fraction *explanation*
(not implementation), and the conditional framing of C1.

---

## 4. What is done well (keep these)

- One model file (`predictor.js`) shared by page and API — saved rows can never disagree with
  the screen; the server recomputes and stores `raw_probabilities`.
- Automatic calibration is disabled and gated behind a prospective, tamper-aware operator
  ledger (`calibration-ledger.js` refuses forecasts at/after kickoff, dedupes fixtures,
  hashes the model file; `evaluate-calibration.js` is a genuine walk-forward that never
  enables itself). Most projects get this wrong; this one didn't.
- Tests assert on rendered numbers, invariants (1X2 + X2 + 12 = 2, over + under = 1), exact
  walk-forward behaviour, XSS escaping, CSRF/origin rules, rate-limit SQL, and the README's
  own promises (self-contained `index.html`).
- Honest copy: provider-terms warnings on every data source, "unofficial endpoint" labels for
  ESPN, the AI section states its numbers are uncalibrated and that agreement with the model
  is weak evidence.
- Graceful degradation everywhere: unconfigured Supabase/Gemini/FootyStats produce readable
  messages, not stack traces; fail-closed rate limiting on Vercel.

---

## 5. Missing or unverifiable items, and assumptions made

- `reports/odds-backtest.md` is referenced by the README but absent (gitignored). The
  101,523-match figures, the "18 of 22 divisions" sweep and the draw statistics could not be
  re-derived here (no football-data dataset in the repo; the download command is documented
  but was not run — the mirror is outside this sandbox's network allowlist). I verified the
  *script logic* instead.
- The saved-history statistics in the README (29.1% vs 28.2%, BTTS ~6 points high,
  correlation −0.07/+0.10, 12,272 draw-heavy matches) come from the production Supabase table,
  which is not in the repo and is self-reported by design. Unverifiable; the README says so.
- External services (FootyStats field names, Football Charts payload shapes, ESPN scoreboard,
  Gemini `gemini-4-hydrogen`/`gemini-3.8-flash`/`gemini-3.5-flash-lite` and the
  `v1beta/interactions` API shape, "checked 2026-11-15") could not be reached from this
  sandbox. The handlers' validation and fallback behaviour was reviewed statically and is
  defensive; if a model ID or field name is wrong, the failure mode is a clear 502/404 to the
  user, not silent corruption.
- Assumption: the production Supabase matches `migrations/001–003` (CI applies them to a clean
  Postgres, so the SQL is coherent; the live project state can't be inspected from here).
- Assumption: CI on GitHub Actions passes as configured (locally: 131/131 tests, migrations
  smoke SQL present, self-contained-HTML check passes).

---

## 6. Areas of expertise worth bringing to this project

| Area | Why it matters here |
|---|---|
| **Quantitative analysis / market microstructure** | De-vigging method choice (proportional vs Shin/power), closing-line efficiency, price-shopping realism, favourite–longshot bias — the "edge" arithmetic is only as honest as the market baseline it is measured against (M6). |
| **Statistics & calibration** | Brier/log-loss methodology, shrinkage priors, walk-forward vs in-sample parameter tuning, calibration evaluation design (the ledger is already close to best practice — a statistician should bless the activation criteria). |
| **Probability modelling** | Poisson/Dixon–Coles validity ranges (tau negativity at extreme λ, m1), independence assumptions, the normal approximation in `basketball.js`, and whether a bivariate-Poisson or dynamic-rho upgrade is justified. |
| **Risk & bankroll management** | Variance of flat-stake strategies, drawdown expectations, bet clustering, and the framing of EV claims (C1) — the tool shows probabilities but no exposure guidance. |
| **Sports-analytics domain knowledge** | What Sofascore's xGOT/xA/goals-prevented/duels-won actually measure and their scales; venue-split semantics; whether FootyStats `xg_for_avg_*` windows match the "last 6" claim. |
| **Software engineering (serverless)** | Vercel function limits/timeouts, the 110s AI budget vs platform caps, cache behaviour, idempotent writes, migration discipline — largely correct already; reviewer for M7 and the dev/prod limiter split. |
| **Web security & privacy** | RLS/service-role discipline, origin checks, token design, IP handling and HMAC reuse (m9), error-message leakage (m4) — a security review of the two unthrottled endpoints and the data stored per row. |
| **Data licensing / provider terms** | The project is careful, but this must be kept current: football-data's non-commercial terms, FootyStats tiers, Football Charts attribution requirement, ESPN's unofficial endpoint. |
| **Experimental design / ML validation** | Prospective data collection, pre-registration of filters, era/league splits, and the discipline of reporting negative results (the −6% value rule) next to any future flag UI. |
| **UX writing for risk** | The single highest-leverage fix: turn "Play it / ✓ worth it" into conditional, evidence-carrying language without losing the tool's decisiveness. |
