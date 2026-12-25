# Deployment & operations

Where the app runs, what is applied to the database, and the environment variables the
server expects. This file records the production state as of **2026-12-25**; when you change
any of it, update this file in the same change.

## Production topology

| Piece | Service | Notes |
|---|---|---|
| Web + APIs | Vercel project **`olo-match-predictor`** | production branch `main` of this repo; preview deploys per branch |
| Database | Supabase project linked via `SUPABASE_URL` | the project is named `bizflow-uganda-db` — the name is historical, it hosts this app |

The Vercel deployment is serverless: `index.html` and the other pages are static assets;
`/api/*` routes run as functions (`api/predictions.js`, `api/ai-analysis.js`,
`api/footystats.js`, `api/football-charts.js`). `VERCEL=1` switches the rate limiter to the
shared Supabase fixed window and makes it fail closed (503) when the limiter is unreachable.

## Database migrations applied

The Supabase migration history contains, in order:

| Migration | Matches repo file |
|---|---|
| `initial_schema` | — (Supabase default) |
| `create_match_predictions` | `migrations/001_match_predictions.sql` |
| `add_scorelines_to_match_predictions` / `match_predictor_scorelines` | `migrations/002_scorelines.sql` |
| `match_predictor_rate_limit_raw_forecasts` | `migrations/003_rate_limit_raw_forecasts.sql` |
| `rate_limit_scopes_004` (applied 2026-12-25) | `migrations/004_rate_limit_scopes.sql` |

**004 is applied.** It extends the `match_rate_limit` RPC with the `footystats` (30 per
10 min) and `charts` (120 per 10 min) scopes that `api/footystats.js` and
`api/football-charts.js` use. To verify on the live database:

```sql
select has_function_privilege('service_role', 'public.match_rate_limit(text,text)', 'EXECUTE') as ok,
       has_function_privilege('anon', 'public.match_rate_limit(text,text)', 'EXECUTE') as anon_must_be_false;
select public.match_rate_limit('footystats', repeat('0', 64));  -- returns 0 (allowed); delete the test row after
delete from public.match_rate_limits where client_hash = repeat('0', 64);
```

A fresh installation applies all four files in order (see README → *Saving predictions*).

## Environment variables (Vercel)

| Variable | Set | Purpose |
|---|---|---|
| `SUPABASE_URL` | yes | REST endpoint for predictions and the rate limiter |
| `SUPABASE_SERVICE_ROLE_KEY` | yes (sensitive) | server-only database access; the schema denies anonymous access |
| `GEMINI_API_KEY`, `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3` | yes (sensitive) | AI analyst, tried in order |
| `RATE_LIMIT_HMAC_SECRET` | yes (sensitive, added 2026-12-25) | 32-byte hex key for the limiter's HMAC digest, so the digest key is separate from the service-role key (`lib/rate-limit.js`) |
| `FOOTYSTATS_API_KEY` | **not set** | the FootyStats endpoint answers 503 `no_key` until it is |

Rotating `RATE_LIMIT_HMAC_SECRET` is always safe: existing limiter rows just stop matching
their key, which only resets everyone's window.

Changing any variable requires a **redeploy of the same commit** (Vercel → project →
Deployments → ⋯ → Redeploy) for functions to pick it up.

## Known failing PR check: `Vercel – bizflow-uganda-live`

This red check on every pull request is **not this app**. `bizflow-uganda-live` is a separate
Vercel project linked to this repository, but its Root Directory is set to `bizflow-uganda/`,
which does not exist here — the build log says so verbatim (`The specified Root Directory
"bizflow-uganda" does not exist`). Fix it once in Vercel → that project → Settings → Git:
disconnect it from this repo, or connect the repository that actually contains the
`bizflow-uganda` code. Nothing in this repository can fix or silence it.

## Reproducing the backtest numbers

The figures quoted in the README, the price-gate reality check and `strategy.html` come from
the jokecamp/FootballData mirror of football-data.co.uk (463 season files, 11 countries,
22 divisions, 2002–2021):

```bash
curl -sL -o fd.tgz https://codeload.github.com/jokecamp/FootballData/tar.gz/refs/heads/master
tar xzf fd.tgz
node scripts/backtest-odds.js --data FootballData-master/football-data.co.uk --json reports/odds-backtest.json --report reports/odds-backtest.md
node scripts/backtest-strategy.js --data FootballData-master/football-data.co.uk
```

Reference results (`backtest-odds.js`): 101,518 matches scored — model log loss 1.0539 vs
closing line 1.0128; model favourite −3.0% at best price; "value beats price by 5%" rule
−6.2%; draw is the top pick 0.26% of the time. `backtest-strategy.js` (the strategy page's
own model and filters): 152,052 matches evaluated, 103,036 flagged bets at −10.6% ± 0.9%.
Small drifts in the match count are expected when football-data.co.uk revises its files.
