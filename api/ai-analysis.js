'use strict';
// Independent AI opinion for the experimental match strategy.
//
// The browser sends only the strategy inputs. This function validates them, gives Google's
// Gemini API the raw match data (never the strategy model's results) and asks for the AI's
// own probabilities and reasoning. It then validates the answer and lines it up against the
// model, which is recomputed here with strategy.js. The API key stays on the server in the
// GEMINI_API_KEY environment variable.
const Strategy = require('../strategy.js');
const Predictor = require('../predictor.js');
const { sharedLimit } = require('../lib/rate-limit.js');
const agentRules = require('../lib/agent-rules.js');

const API = 'https://generativelanguage.googleapis.com/v1beta';

// Model IDs checked against Google's models, pricing and deprecations pages on 2026-11-15.
// All three are generally available, on the free tier, and have no shutdown date announced.
// They are tried in order, so a model that is missing, retired or out of quota for this
// key is skipped. Do not add gemini-2.5-*, gemini-2.0-* or gemini-1.5-* (deprecated or shut
// down), or gemini-4-carbon / gemini-4-argon (paid tier only).
//
// Order matters, and it is the small model first. A live probe on 2026-12-31 measured the free
// tier: gemini-4-hydrogen never answered inside 12s, gemini-3.8-flash returned 503 "high demand",
// and gemini-3.5-flash-lite answered in 4.0s. Leading with the big models meant every request
// spent most of its budget failing before reaching one that works. Lite is the model that is
// actually available; the larger ones stay as fallbacks when it fails.
const DEFAULT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'];
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{2,63}$/;

const GROUPS = [['Home win', 'Draw', 'Away win'], ['Over 2.5', 'Under 2.5'], ['BTTS yes', 'BTTS no']];
const OUTCOMES = GROUPS.flat();
// The reader can ask for one stage or for all three in sequence. Each stage is a separate
// generation; the client runs them in order and hands the earlier opinions to the later ones.
const STAGES = {
  teams: {
    label: 'Both teams',
    instruction: 'This is stage 1 of 3. Analyse both teams from their five numbers: attack, defence, how far the sample can be trusted, and what the matchup looks like. Do not discuss prices in this stage.'
  },
  odds: {
    label: 'The odds',
    instruction: 'This is stage 2 of 3. The prices the reader typed are in the data. Judge them against the model and against your own view from stage 1. Say for each typed price whether it is worth researching, and why.'
  },
  final: {
    label: 'Final recommendation',
    instruction: 'This is stage 3 of 3. Your own earlier opinions are below. Weigh them against the inputs and against the standing rules, then give your final recommendation: the one outcome you stand behind most and how strongly. Do not simply repeat stage 2.'
  }
};
const STAGE_KEYS = Object.keys(STAGES);
const PRIOR_LIMIT = 3, PRIOR_TEXT_LIMIT = 2000;

// The earlier opinions travel as text, so cap them and keep the stage labels to the known set.
function readPrior(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new HttpError(400, 'prior must be a list.');
  if (raw.length > PRIOR_LIMIT) throw new HttpError(400, 'Too many earlier opinions supplied.');
  const out = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') throw new HttpError(400, 'Each earlier opinion must be an object.');
    const stage = STAGE_KEYS.includes(entry.stage) ? entry.stage : null;
    const text = typeof entry.text === 'string' ? entry.text.trim() : '';
    if (!stage || !text) throw new HttpError(400, 'Each earlier opinion needs a known stage and some text.');
    out.push({ stage, label: STAGES[stage].label, text: text.slice(0, PRIOR_TEXT_LIMIT) });
  }
  return out;
}

// Which price-gate market each of the AI's outcomes belongs to. The server decides this, so a
// browser cannot label a long correct-score price as a 1x2 price to slip past the limits.
const MAIN_PRICE_MARKET = {
  home_win: '1x2', draw: '1x2', away_win: '1x2',
  over_2_5: 'goals', under_2_5: 'goals',
  btts_yes: 'btts', btts_no: 'btts'
};
const KEYS = ['home_win', 'draw', 'away_win', 'over_2_5', 'under_2_5', 'btts_yes', 'btts_no'];
const KEY_GROUPS = [KEYS.slice(0, 3), KEYS.slice(3, 5), KEYS.slice(5, 7)];
const QUALITY = ['weak', 'fair', 'good'];
const CONFIDENCE = ['low', 'medium', 'high'];
const SUM_TOLERANCE = 3; // percentage points a market may be off 100 before the answer is rejected

const TOTAL_BUDGET_MS = 110000;  // all model attempts together
const ATTEMPT_TIMEOUT_MS = 25000; // one model attempt: the free tier either answers in seconds or not at all
const RATE_LIMIT = { max: 8, windowMs: 10 * 60 * 1000 };
const CHECK_CACHE_MS = 5 * 60 * 1000;

const percent = description => ({ type: 'number', minimum: 0, maximum: 100, description });
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['main_prediction', 'headline', 'opinion', 'model_view', 'probabilities', 'expected_goals', 'confidence', 'data_quality', 'reasoning', 'risks', 'checks'],
  properties: {
    main_prediction: {
      type: 'object', additionalProperties: false, required: ['outcome', 'reason'],
      description: 'Your main prediction for this match: the one outcome you stand behind most.',
      properties: {
        outcome: { type: 'string', enum: KEYS, description: 'The single outcome you predict. It must be the most likely outcome in its own market according to your probabilities.' },
        reason: { type: 'string', description: 'One or two short sentences saying why this is your main prediction.' }
      }
    },
    headline: { type: 'string', description: 'One short sentence stating which result you think is most likely and how strongly.' },
    opinion: { type: 'string', description: 'Two to four short sentences giving your own view of how this match is likely to go.' },
    model_view: { type: 'string', description: 'Two to four short sentences on the tool\'s statistical model: where you agree with its numbers, where you disagree and why. If it flags an outcome as possible value, say whether you find the flag believable.' },
    probabilities: {
      type: 'object', additionalProperties: false, required: KEYS,
      description: 'Your own probability for every outcome, in percent. home_win + draw + away_win = 100, over_2_5 + under_2_5 = 100, btts_yes + btts_no = 100.',
      properties: {
        home_win: percent('Home team wins.'), draw: percent('Match is drawn.'), away_win: percent('Away team wins.'),
        over_2_5: percent('Three or more goals in total.'), under_2_5: percent('Two or fewer goals in total.'),
        btts_yes: percent('Both teams score.'), btts_no: percent('At least one team does not score.')
      }
    },
    expected_goals: {
      type: 'object', additionalProperties: false, required: ['home', 'away'],
      description: 'The number of goals you expect each team to score on average.',
      properties: { home: { type: 'number', minimum: 0, maximum: 8 }, away: { type: 'number', minimum: 0, maximum: 8 } }
    },
    confidence: { type: 'string', enum: CONFIDENCE, description: 'How confident you are in your own view given this data.' },
    data_quality: { type: 'string', enum: QUALITY, description: 'How much the sample sizes and inputs can be trusted: weak, fair or good.' },
    reasoning: { type: 'array', minItems: 2, maxItems: 5, items: { type: 'string' }, description: 'Your reasons for this view, each tied to figures in the data.' },
    risks: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string' }, description: 'What could make your view wrong.' },
    checks: { type: 'array', minItems: 2, maxItems: 5, items: { type: 'string' }, description: 'Things the reader should verify themselves before kickoff.' }
  }
};

// The standing rules live in agent/rules/*.md and are loaded per request. The text that used to
// sit here is kept, as the fallback, in lib/agent-rules.js: if the folder is missing the
// service keeps working with the old instruction instead of failing.
const SYSTEM_INSTRUCTION = agentRules.systemInstruction();

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra || {}; }
}

const round = (value, places) => Number(value.toFixed(places));

// Team names are free text from the user, so keep only characters a club name needs.
function cleanName(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const name = value.normalize('NFKC').replace(/[^\p{L}\p{N} .&'()/-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return name || fallback;
}

// Validates the request and returns two things: `facts`, everything the AI is shown (the
// raw inputs plus the strategy model's full analysis, recomputed here so the browser cannot
// supply made-up results), and `model`, the same result in the form used to compare the
// AI's answer against it afterwards.
// Per-outcome price comparison for the main page. Unlike Strategy.compare this does not
// de-vig: the price gate lets a visitor type a price for one outcome and leave the rest of
// the market blank, so there is no complete book to take a margin out of. The market
// probability is therefore 1 / price, which is what the page's own "needs" column uses.
function pricedCompare(probabilities, odds, eligible) {
  if (odds.every(v => v === null)) return null;
  return odds.map((o, i) => {
    if (o === null) return null;
    if (typeof o !== 'number' || !Number.isFinite(o) || o <= 1 || o > 1000) throw new Error('Every typed price must be a decimal price greater than 1 and at most 1000.');
    const market = 1 / o, edge = probabilities[i] - market, ev = probabilities[i] * o - 1;
    return { market, edge, ev, flag: eligible && edge >= .05 && ev >= .05 };
  });
}

// The prices the visitor typed into the main page's price gate, checked against the same
// limits the page applies. Returns the seven-outcome odds (null where nothing was typed) and
// the prices that have no AI outcome to map to, which still travel to the AI as context.
function readMainPrices(raw) {
  const odds = KEYS.map(() => null), context = [];
  if (raw === undefined || raw === null) return { odds, context };
  if (!Array.isArray(raw)) throw new Error('prices must be a list.');
  if (raw.length > 40) throw new Error('Too many prices supplied.');
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') throw new Error('Each price must be an object.');
    const price = entry.price;
    const market = typeof entry.outcome === 'string' ? MAIN_PRICE_MARKET[entry.outcome] : undefined;
    if (market) {
      const error = Predictor.validatePrice(market, price);
      if (error) throw new Error(error);
      const index = KEYS.indexOf(entry.outcome);
      if (odds[index] !== null) throw new Error('Each outcome can carry only one price.');
      odds[index] = Number(price);
      continue;
    }
    // Not one of the seven outcomes the AI reports on: keep it as context only.
    const label = cleanName(entry.label, 'typed price');
    const contextMarket = typeof entry.market === 'string' && Predictor.PRICE_LIMITS[entry.market] ? entry.market : null;
    const error = contextMarket ? Predictor.validatePrice(contextMarket, price) : (typeof price !== 'number' || !Number.isFinite(price) || price <= 1 || price > 1000 ? 'Every typed price must be a decimal price greater than 1 and at most 1000.' : null);
    if (error) throw new Error(error);
    if (context.length >= 20) throw new Error('Too many prices supplied.');
    context.push({ label, market: contextMarket, price: Number(price) });
  }
  return { odds, context };
}

// Main predictor inputs: xG-based team stats, league baselines, venue mode and any prices the
// visitor typed into the price gate.
function buildMainCase(body) {
  const v = (group, key) => body[group]?.[key];
  const values = {
    lg_xg: v('league', 'xg'), lg_xgot: v('league', 'xgot'), lg_xa: v('league', 'xa'),
    lg_gp: v('league', 'gp'), lg_dw: v('league', 'dw'), lg_n: v('league', 'n'),
    h_xg: v('home', 'xg'), h_xgot: v('home', 'xgot'), h_xa: v('home', 'xa'),
    h_gp: v('home', 'gp'), h_dw: v('home', 'dw'),
    a_xg: v('away', 'xg'), a_xgot: v('away', 'xgot'), a_xa: v('away', 'xa'),
    a_gp: v('away', 'gp'), a_dw: v('away', 'dw'),
    venueSplit: body.venueSplit === true
  };
  const error = Predictor.validate(values);
  if (error) throw new HttpError(400, error);
  const result = Predictor.compute(values);
  if (result.error) throw new HttpError(400, result.error);
  const p = result.probabilities;
  const probabilities = [
    [p.home, p.draw, p.away],
    [p.over25, p.under25],
    [p.btts, 1 - p.btts]
  ];
  const raw = {
    model: 'main xG predictor',
    league_average: {
      xg: round(values.lg_xg, 2), xgot: round(values.lg_xgot, 2), xa: round(values.lg_xa, 2),
      goals_prevented: round(values.lg_gp, 2), duels_won: round(values.lg_dw, 2),
      matches_sampled: values.lg_n
    },
    home_team: {
      xg: round(values.h_xg, 2), xgot: round(values.h_xgot, 2), xa: round(values.h_xa, 2),
      goals_prevented: round(values.h_gp, 2), duels_won: round(values.h_dw, 2)
    },
    away_team: {
      xg: round(values.a_xg, 2), xgot: round(values.a_xgot, 2), xa: round(values.a_xa, 2),
      goals_prevented: round(values.a_gp, 2), duels_won: round(values.a_dw, 2)
    },
    venue_split: values.venueSplit
  };
  const modelOutcomes = [];
  const { odds, context } = readMainPrices(body.prices);
  const eligible = values.lg_n >= 5;
  const comparison = KEY_GROUPS.map((keys, i) => {
    const group = keys.map(key => odds[KEYS.indexOf(key)]);
    return group.every(v => v === null) ? null : pricedCompare(probabilities[i], group, eligible);
  });
  const pricedOutcomes = [];
  GROUPS.forEach((group, i) => group.forEach((name, j) => {
    const index = [0, 3, 5][i] + j;
    const c = comparison[i]?.[j], price = odds[index];
    const row = { outcome: name, model_probability_pct: round(probabilities[i][j] * 100, 1) };
    if (c) {
      pricedOutcomes.push({ outcome: KEYS[index], decimal_odds: price, market_probability_pct: round(c.market * 100, 1) });
      Object.assign(row, {
        market_probability_pct: round(c.market * 100, 1),
        model_edge_points: round(c.edge * 100, 1),
        model_expected_return_pct: round(c.ev * 100, 1),
        flagged_as_possible_value: c.flag
      });
    }
    modelOutcomes.push(row);
  }));
  if (pricedOutcomes.length || context.length) {
    raw.bookmaker_odds = {
      note: 'Prices typed by the visitor on the page. market_probability_pct is 1 / price. The visitor may have priced only some outcomes in a market, so no bookmaker margin is removed — these market probabilities are not de-vigged and overstate the true chance slightly.',
      outcomes: pricedOutcomes
    };
    if (context.length) raw.bookmaker_odds.other_prices_typed = context;
  } else {
    raw.bookmaker_odds = 'none supplied';
  }
  const facts = {
    match: { home_team: cleanName(body.homeTeam, 'Home team'), away_team: cleanName(body.awayTeam, 'Away team') },
    raw_data: raw,
    statistical_model_analysis: {
      method: 'Opponent-adjusted, shrinkage-corrected xG model. Raw per-match stats are shrunk toward league baselines, blended into attacking rates, divided by opponent defensive indices, and turned into scoreline probabilities.',
      expected_goals: { home: round(result.lambdaHome, 2), away: round(result.lambdaAway, 2) },
      outcomes: modelOutcomes,
      value_filter: pricedOutcomes.length
        ? `An outcome is flagged only when the league sample is at least 5 matches, the model is at least 5 points above the typed price's implied probability and the model return is at least 5%. Sample-size requirement met: ${eligible ? 'yes' : 'no'}.`
        : 'No prices were typed, so there is no market comparison and no value flags.'
    }
  };
  // Which stage of the chain this request is, and the earlier opinions it builds on.
  if(body.stage !== undefined && body.stage !== null){
    if(!STAGE_KEYS.includes(body.stage)) throw new HttpError(400, 'Unknown stage.');
    facts.stage = body.stage;
    facts.prior_opinions = readPrior(body.prior);
  }
  // The reader can ask about one team's five numbers specifically. The server decides what that
  // means, so a browser cannot ask for something the page does not offer.
  if(body.focus === 'home' || body.focus === 'away'){
    facts.focus = {
      team: facts.match[body.focus === 'home' ? 'home_team' : 'away_team'],
      side: body.focus,
      note: 'The reader pressed the AI button under this team\'s five inputs. Spend most of the reasoning on this team\'s attack, defence and data quality, and say plainly how much its numbers can be trusted.'
    };
  }
  return {
    facts,
    model: {
      result: { homeGoals: result.lambdaHome, awayGoals: result.lambdaAway, probabilities },
      odds: KEY_GROUPS.map(keys => keys.map(key => odds[KEYS.indexOf(key)])),
      comparison,
      compareGroup: pricedCompare,
      eligible
    }
  };
}

function buildCase(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Send the inputs as a JSON object.');
  if (body.mode === 'main') return buildMainCase(body);
  const side = s => ({ n: s?.n, scored: s?.scored, conceded: s?.conceded });
  const input = { leagueHome: body.leagueHome, leagueAway: body.leagueAway, home: side(body.home), away: side(body.away) };
  try {
    const result = Strategy.calculate(input);
    const eligible = input.home.n >= 5 && input.away.n >= 5;
    if (body.odds !== undefined && body.odds !== null && !(Array.isArray(body.odds) && body.odds.length === GROUPS.length)) throw new Error('Odds must be three market groups.');
    const odds = GROUPS.map((group, i) => {
      const raw = body.odds?.[i];
      if (raw === undefined || raw === null) return group.map(() => null);
      if (!Array.isArray(raw) || raw.length !== group.length) throw new Error('Each odds market must list every outcome.');
      return raw.map(v => (v === undefined ? null : v));
    });
    const comparison = odds.map((group, i) => Strategy.compare(result.probabilities[i], group, eligible));
    const raw = {
      league_average_goals_per_match: { home_teams: round(input.leagueHome, 2), away_teams: round(input.leagueAway, 2) },
      home_team_in_home_games: { games_sampled: input.home.n, scored_per_match: round(input.home.scored, 2), conceded_per_match: round(input.home.conceded, 2) },
      away_team_in_away_games: { games_sampled: input.away.n, scored_per_match: round(input.away.scored, 2), conceded_per_match: round(input.away.conceded, 2) }
    };
    const offered = [], modelOutcomes = [];
    GROUPS.forEach((group, i) => group.forEach((name, j) => {
      const c = comparison[i]?.[j], row = { outcome: name, model_probability_pct: round(result.probabilities[i][j] * 100, 1) };
      if (c) {
        offered.push({ outcome: name, decimal_odds: odds[i][j], market_probability_pct: round(c.market * 100, 1) });
        Object.assign(row, { market_probability_pct: round(c.market * 100, 1), model_edge_points: round(c.edge * 100, 1), model_expected_return_pct: round(c.ev * 100, 1), flagged_as_possible_value: c.flag });
      }
      modelOutcomes.push(row);
    }));
    raw.bookmaker_odds = offered.length ? { note: 'market_probability_pct is the probability implied by the odds after removing the bookmaker margin.', outcomes: offered } : 'none supplied';
    const facts = {
      match: { home_team: cleanName(body.homeTeam, 'Home team'), away_team: cleanName(body.awayTeam, 'Away team') },
      raw_data: raw,
      statistical_model_analysis: {
        method: 'Each team\'s scored and conceded rates are blended with ten matches of the league average, combined into expected goals, then turned into probabilities with an independent Poisson score model.',
        expected_goals: { home: round(result.homeGoals, 2), away: round(result.awayGoals, 2) },
        outcomes: modelOutcomes,
        value_filter: offered.length
          ? `An outcome is flagged only when both teams have at least 5 games, the model is at least 5 points above the market and the expected return is at least 5%. Sample-size requirement met: ${eligible ? 'yes' : 'no'}.`
          : 'No odds were supplied, so there is no market comparison and no value flags.'
      }
    };
    return { facts, model: { result, odds, comparison, eligible } };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, err.message);
  }
}

function text(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}
function textList(value, max, maxLength) {
  if (!Array.isArray(value)) return [];
  return value.map(v => text(v, maxLength)).filter(Boolean).slice(0, max);
}

// The schema constrains the model, but its answer is still untrusted input: check every field.
function cleanAnalysis(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('The answer was not a JSON object.');
  const headline = text(raw.headline, 220), opinion = text(raw.opinion, 900), modelView = text(raw.model_view, 900);
  if (!headline || !opinion) throw new Error('The answer was missing its headline or opinion.');
  if (!modelView) throw new Error('The answer did not say what it thinks of the model.');
  if (!QUALITY.includes(raw.data_quality)) throw new Error('The answer had no valid data quality rating.');
  if (!CONFIDENCE.includes(raw.confidence)) throw new Error('The answer had no valid confidence rating.');
  const reasoning = textList(raw.reasoning, 5, 360), risks = textList(raw.risks, 4, 320), checks = textList(raw.checks, 5, 320);
  if (!reasoning.length || !risks.length || !checks.length) throw new Error('The answer was missing a required list.');
  const given = raw.probabilities || {}, probabilities = {};
  for (const group of KEY_GROUPS) {
    const values = group.map(key => given[key]);
    if (values.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100)) throw new Error('The answer had a missing or impossible probability.');
    const total = values.reduce((sum, v) => sum + v, 0);
    if (Math.abs(total - 100) > SUM_TOLERANCE) throw new Error(`The answer's probabilities for ${group.join(', ')} added up to ${round(total, 1)}%, not 100%.`);
    group.forEach((key, i) => { probabilities[key] = values[i] / total; }); // stored as fractions that sum to exactly 1
  }
  // The main prediction must agree with the AI's own numbers: it cannot be the less likely side of its market.
  const pick = raw.main_prediction || {}, pickReason = text(pick.reason, 400);
  if (!KEYS.includes(pick.outcome) || !pickReason) throw new Error('The answer had no valid main prediction.');
  const pickGroup = KEY_GROUPS.find(group => group.includes(pick.outcome));
  if (probabilities[pick.outcome] < Math.max(...pickGroup.map(key => probabilities[key])) - 1e-9) throw new Error('The main prediction was not the most likely outcome in its own market.');
  const goals = raw.expected_goals || {};
  for (const key of ['home', 'away']) if (typeof goals[key] !== 'number' || !Number.isFinite(goals[key]) || goals[key] < 0 || goals[key] > 8) throw new Error('The answer had no valid expected goals.');
  return { main_prediction: { outcome: pick.outcome, reason: pickReason }, headline, opinion, model_view: modelView, probabilities, expected_goals: { home: round(goals.home, 2), away: round(goals.away, 2) }, confidence: raw.confidence, data_quality: raw.data_quality, reasoning, risks, checks };
}

// Lines the AI's own numbers up against the strategy model and the bookmaker, applying the
// same value filter to both. Everything here is arithmetic; none of it is written by the AI.
function compareViews(analysis, model) {
  const aiGroups = KEY_GROUPS.map(group => group.map(key => analysis.probabilities[key]));
  // The main page's prices are typed per outcome and may cover only part of a market, so it
  // compares per outcome; the strategy page still de-vigs complete books.
  const compareGroup = model.compareGroup || Strategy.compare;
  const aiComparison = aiGroups.map((group, i) => (model.comparison[i] ? compareGroup(group, model.odds[i], model.eligible) : null));
  const pp = value => round(value * 100, 1);
  const outcomes = [];
  GROUPS.forEach((group, i) => group.forEach((name, j) => {
    const m = model.comparison[i]?.[j], a = aiComparison[i]?.[j], ai = aiGroups[i][j], own = model.result.probabilities[i][j];
    outcomes.push({
      outcome: name, ai_pct: pp(ai), model_pct: pp(own), difference_pp: round(pp(ai) - pp(own), 1),
      market_pct: m ? pp(m.market) : null,
      ai_edge_pp: a ? pp(a.edge) : null, ai_return_pct: a ? pp(a.ev) : null, ai_flag: Boolean(a?.flag),
      model_edge_pp: m ? pp(m.edge) : null, model_flag: Boolean(m?.flag)
    });
  }));
  const top = key => outcomes.slice(0, 3).reduce((best, o) => (o[key] > best[key] ? o : best)).outcome;
  // How the model and the market see the AI's main prediction.
  const pickIndex = KEYS.indexOf(analysis.main_prediction.outcome), picked = outcomes[pickIndex];
  const market = GROUPS.findIndex(group => group.includes(picked.outcome)), rivals = outcomes.filter(o => GROUPS[market].includes(o.outcome));
  const modelTop = rivals.reduce((best, o) => (o.model_pct > best.model_pct ? o : best));
  const groupStart = [0, 3, 5][market];
  // The probability-only flags always apply; the market ones only when this outcome was priced.
  const pickedRisk = Strategy.riskFlags({
    probability: picked.ai_pct / 100,
    market: picked.market_pct === null ? undefined : picked.market_pct / 100,
    odds: picked.market_pct === null ? undefined : model.odds[market][pickIndex - groupStart],
    eligible: model.eligible
  });
  return {
    main_prediction: {
      outcome: picked.outcome, ai_pct: picked.ai_pct, model_pct: picked.model_pct, market_pct: picked.market_pct,
      model_agrees: picked.model_pct >= modelTop.model_pct, model_top: modelTop.outcome, ai_flag: picked.ai_flag,
      risk_flags: pickedRisk
    },
    outcomes,
    most_likely_result: { ai: top('ai_pct'), model: top('model_pct') },
    expected_goals: { ai: analysis.expected_goals, model: { home: round(model.result.homeGoals, 2), away: round(model.result.awayGoals, 2) } },
    sample_filter_met: model.eligible
  };
}

// What the browser receives: percentages rather than fractions.
// Wording for the main prediction box. Team names are added only when the user supplied them.
function pickLabel(outcome, match) {
  const named = (label, name, fallback) => (name && name !== fallback ? `${label} (${name})` : label);
  return {
    home_win: named('Home win', match?.home_team, 'Home team'), draw: 'Draw', away_win: named('Away win', match?.away_team, 'Away team'),
    over_2_5: 'Over 2.5 goals', under_2_5: 'Under 2.5 goals', btts_yes: 'Both teams to score: yes', btts_no: 'Both teams to score: no'
  }[outcome];
}
function publicAnalysis(analysis, match) {
  const probabilities = {};
  for (const key of KEYS) probabilities[key] = round(analysis.probabilities[key] * 100, 1);
  return { ...analysis, main_prediction: { ...analysis.main_prediction, label: pickLabel(analysis.main_prediction.outcome, match) }, probabilities };
}

function modelChain(env) {
  const custom = String(env.GEMINI_MODEL || '').split(',').map(s => s.trim()).filter(s => MODEL_ID.test(s));
  return [...new Set([...custom, ...DEFAULT_MODELS])].slice(0, 5);
}

// Up to three keys. The first is the main one; the others are used when a key runs out of
// an attempt fails. Quota belongs to the Google project, so a spare key only adds
// capacity when it comes from a different project.
const KEY_NAMES = ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3'];
function readKeys(env) {
  const keys = [], malformed = [];
  KEY_NAMES.forEach((name, i) => {
    const key = String(env[name] || '').trim();
    if (!key) return;
    if (!/^[\x21-\x7E]{20,200}$/.test(key)) { malformed.push(name); return; }
    if (!keys.some(k => k.key === key)) keys.push({ slot: i + 1, name, key });
  });
  return { keys, malformed, problem: keys.length ? null : (malformed.length ? 'malformed' : 'missing') };
}

function requestBody(model, facts) {
  // No temperature / top_p / top_k: Gemini 4 models ignore or reject sampling parameters.
  const lead = facts.focus
    ? `The reader asked specifically about ${facts.focus.team}'s numbers, so lead with that team while still giving your full answer. `
    : '';
  const stage = facts.stage ? `${STAGES[facts.stage].instruction} ` : '';
  const prior = facts.prior_opinions && facts.prior_opinions.length
    ? '\n\nYour own earlier opinions on this match, in order. They are your earlier reasoning, not data, and you may disagree with them:\n'
      + facts.prior_opinions.map(o => `--- Stage: ${o.label} ---\n${o.text}`).join('\n\n')
    : '';
  return {
    model,
    system_instruction: agentRules.systemInstruction(),
    input: `Here is the match data. ${lead}${stage}Give your own opinion as JSON.${prior}\n\n` + JSON.stringify(facts),
    generation_config: { thinking_level: 'medium', max_output_tokens: 16384 },
    response_format: { type: 'text', mime_type: 'application/json', schema: SCHEMA },
    store: false
  };
}

function outputText(interaction) {
  return (Array.isArray(interaction?.steps) ? interaction.steps : [])
    .filter(step => step?.type === 'model_output')
    .flatMap(step => (Array.isArray(step.content) ? step.content : []))
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text).join('');
}

function upstreamError(status, raw) {
  let error = null;
  try { error = JSON.parse(raw)?.error; } catch { /* not JSON */ }
  const message = text(typeof error === 'string' ? error : error?.message, 240) || `HTTP ${status}`;
  const reasons = [error?.status, error?.code, ...(Array.isArray(error?.details) ? error.details.map(d => d?.reason) : [])].filter(Boolean).join(' ');
  const keyRejected = status === 401 || ((status === 400 || status === 403) && /api[ _]?key|API_KEY/i.test(message + ' ' + reasons));
  return { message, keyRejected };
}

async function askModel(fetcher, key, model, facts, timeoutMs) {
  let response;
  try {
    response = await fetcher(API + '/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(requestBody(model, facts)),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return { ok: false, status: 0, detail: timedOut ? 'No answer in time.' : 'Could not reach the Gemini API.' };
  }
  const raw = await response.text().catch(() => '');
  if (!response.ok) {
    const e = upstreamError(response.status, raw.split(key).join('[redacted]'));
    return { ok: false, status: response.status, detail: e.message, keyRejected: e.keyRejected };
  }
  try {
    const interaction = JSON.parse(raw);
    if (interaction.status !== 'completed') throw new Error(`The model stopped with status "${text(String(interaction.status), 40)}".`);
    const analysis = cleanAnalysis(JSON.parse(outputText(interaction)));
    const usage = interaction.usage || {};
    return { ok: true, status: 200, analysis, usage: { input_tokens: Number(usage.total_input_tokens) || 0, output_tokens: Number(usage.total_output_tokens) || 0, thought_tokens: Number(usage.total_thought_tokens) || 0 } };
  } catch (err) {
    return { ok: false, status: 200, detail: err instanceof SyntaxError ? 'The answer was not valid JSON.' : err.message };
  }
}

async function analyse(facts, { keys, models, fetcher, now = Date.now, onProgress = () => {} }) {
  const deadline = now() + TOTAL_BUDGET_MS, attempts = [], usable = keys.slice(), many = keys.length > 1;
  for (const model of models) {
    for (let i = 0; i < usable.length;) {
      const remaining = deadline - now();
      if (remaining < 4000) break;
      const k = usable[i];
      // Reserve time for the remaining keys, including after a slow timeout.
      let r = await askModel(fetcher, k.key, model, facts, Math.min(ATTEMPT_TIMEOUT_MS, Math.floor(remaining / (usable.length - i))));
      // A 503 is Google saying "busy right now", not "this key or model is broken". Retrying the
      // same pair briefly is what turns a transient spike into a successful answer.
      for (let attempt = 0; r.status === 503 && attempt < 2 && deadline - now() >= 4000; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        r = await askModel(fetcher, k.key, model, facts, Math.min(ATTEMPT_TIMEOUT_MS, Math.floor((deadline - now()) / (usable.length - i))));
      }
      if (r.ok) return { model, key: k.slot, analysis: r.analysis, usage: r.usage, attempts };
      attempts.push(many ? { model, key: k.slot, status: r.status, detail: r.detail } : { model, status: r.status, detail: r.detail });
      if (r.keyRejected) {
        // A rejected key is useless for every model: drop it and carry on with the others.
        usable.splice(i, 1);
        if (!usable.length) throw new HttpError(502, many ? 'Google rejected every API key. Check the GEMINI_API_KEY variables in the Vercel project settings.' : 'Google rejected the API key. Check GEMINI_API_KEY in the Vercel project settings.', { code: 'key_rejected', attempts });
      } else {
        i++;
      }
      // Emit only when there is enough time to actually start the next key.
      if (i < usable.length && deadline - now() >= 4000) onProgress({ from: k.slot, to: usable[i].slot, model });
    }
  }
  const allQuota = attempts.length > 0 && attempts.every(a => a.status === 429);
  const allBusy = attempts.length > 0 && attempts.every(a => a.status === 503);
  throw new HttpError(allQuota ? 429 : 502,
    allQuota ? 'The Gemini API quota is used up for now. Try again later.'
      : allBusy ? 'Google’s models are busy right now (503). This is on Google’s side, not yours, and it usually clears within a few minutes — please try again shortly.'
      : 'No Gemini model returned a usable answer. See the attempts for details.',
    { code: allQuota ? 'quota' : allBusy ? 'busy' : 'upstream', attempts });
}

// Best-effort limiter. Each warm server instance counts separately, so this slows abuse
// rather than preventing it; Google's own per-project quota is the hard limit.
const hits = new Map();
function rateLimited(req, now) {
  const ip = String(req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || 'unknown').split(',')[0].trim().slice(0, 64);
  const recent = (hits.get(ip) || []).filter(t => now - t < RATE_LIMIT.windowMs);
  if (recent.length >= RATE_LIMIT.max) { hits.set(ip, recent); return Math.ceil((RATE_LIMIT.windowMs - (now - recent[0])) / 1000); }
  recent.push(now); hits.set(ip, recent);
  if (hits.size > 1000) for (const [k, v] of hits) if (!v.some(t => now - t < RATE_LIMIT.windowMs)) hits.delete(k);
  return 0;
}

// Browsers send Origin on POST. Refuse other websites calling this endpoint from a visitor's browser.
function crossSite(req) {
  const origin = req.headers?.origin;
  if (!origin) return req.headers?.['sec-fetch-site'] === 'cross-site';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  try { return new URL(origin).host !== host; } catch { return true; }
}

function parseBody(req) {
  let body = req.body;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    if (body.length > 4000) throw new HttpError(413, 'Request is too large.');
    try { body = JSON.parse(body); } catch { throw new HttpError(400, 'Request body must be valid JSON.'); }
  }
  return body;
}

const KEY_HELP = {
  missing: 'AI analysis is not switched on yet. Add a GEMINI_API_KEY environment variable to the Vercel project and redeploy.',
  malformed: 'GEMINI_API_KEY is set but does not look like an API key. Paste it again without spaces or quotes and redeploy.'
};

// Asks Google which of our models each key can see. Uses no generation quota.
let checkCache = null;
async function checkModels(keys, models, fetcher, now) {
  const signature = keys.map(k => k.key).join() + '|' + models.join();
  if (checkCache && now - checkCache.at < CHECK_CACHE_MS && checkCache.signature === signature) return checkCache.result;
  const perKey = await Promise.all(keys.map(async k => {
    const rows = await Promise.all(models.map(async model => {
      try {
        const response = await fetcher(`${API}/models/${encodeURIComponent(model)}`, { headers: { 'x-goog-api-key': k.key }, signal: AbortSignal.timeout(10000) });
        if (response.ok) return { model, available: true, status: 200 };
        const raw = await response.text().catch(() => '');
        const e = upstreamError(response.status, raw.split(k.key).join('[redacted]'));
        return { model, available: false, status: response.status, detail: e.message, keyRejected: e.keyRejected };
      } catch { return { model, available: false, status: 0, detail: 'Could not reach the Gemini API.' }; }
    }));
    const accepted = !rows.some(r => r.keyRejected) && rows.some(r => r.status !== 0);
    return { key: k.slot, name: k.name, accepted, reached: rows.every(r => r.status !== 0), models: rows.map(({ keyRejected: _ignored, ...row }) => row) };
  }));
  // `key_accepted` and `models` describe the first working key (the one requests start with).
  const lead = perKey.find(k => k.accepted) || perKey[0];
  const result = {
    key_accepted: perKey.some(k => k.accepted), models: lead.models,
    keys: perKey.map(k => ({ key: k.key, name: k.name, accepted: k.accepted, models_available: k.models.filter(m => m.available).length })),
    checked_at: new Date(now).toISOString()
  };
  if (perKey.every(k => k.reached)) checkCache = { at: now, signature, result };
  return result;
}

// One real generation against the first working key, with a short timeout. The model check above
// only lists models, which spends no generation quota, so it cannot tell whether an answer can
// actually be produced. This can, and it reports the raw outcome instead of a generic failure.
async function probeGeneration(keys, models, fetcher) {
  const facts = {
    match: { home_team: 'Probe home', away_team: 'Probe away' },
    raw_data: { note: 'A one-line connection probe, not a real match.' },
    statistical_model_analysis: {
      method: 'None. This is a connection probe.',
      expected_goals: { home: 1.2, away: 1.1 },
      outcomes: OUTCOMES.map(o => ({ outcome: o, model_probability_pct: 14.3 })),
      value_filter: 'No prices supplied.'
    }
  };
  const key = keys.find(k => k.key);
  if (!key) return { ok: false, detail: 'No API key is configured.' };
  // Every model, because one model being busy says nothing about the others.
  const results = [];
  for (const model of models) {
    const started = Date.now();
    const r = await askModel(fetcher, key.key, model, facts, 12000);
    results.push({ model, ok: r.ok, status: r.status, detail: r.detail || null, ms: Date.now() - started });
  }
  return { ok: results.some(r => r.ok), attempts: results };
}

async function productionLimit(req, env, fetcher) {
  try { return await sharedLimit('ai', req, env, fetcher); }
  catch { throw new HttpError(503, 'Rate limiting is unavailable. Please try again later.', { code: 'rate_limit_unavailable' }); }
}

async function handler(req, res) {
  let streaming = false;
  const sendEvent = event => res.write(JSON.stringify(event) + '\n');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const env = process.env, fetcher = globalThis.fetch, now = Date.now();
  const models = modelChain(env), { keys, malformed, problem } = readKeys(env);
  try {
    if (req.method === 'GET') {
      const base = { configured: !problem, models, keys: keys.length };
      if (problem) base.message = KEY_HELP[problem];
      else if (malformed.length) base.warning = `${malformed.join(', ')} is set but does not look like an API key, so it is ignored.`;
      if (!req.query?.check || problem) return res.status(200).json(base);
      const wait = env.VERCEL ? await productionLimit(req, env, fetcher) : rateLimited(req, now);
      if (wait) { res.setHeader('Retry-After', String(wait)); throw new HttpError(429, 'Too many requests. Please wait a few minutes.'); }
      const check = await checkModels(keys, models, fetcher, now);
      // `generate=1` spends one generation and reports whether an answer can actually be made.
      if (req.query?.generate === '1' && !problem) {
        try { check.generation = await probeGeneration(keys, models, fetcher); }
        catch (err) { check.generation = { ok: false, detail: err.message }; }
      }
      return res.status(200).json({ ...base, check });
    }
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); throw new HttpError(405, 'GET or POST requests only.'); }
    if (crossSite(req)) throw new HttpError(403, 'This endpoint only accepts requests from its own site.');
    const { facts, model } = buildCase(parseBody(req));
    if (problem) throw new HttpError(503, KEY_HELP[problem], { code: 'not_configured' });
    const wait = env.VERCEL ? await productionLimit(req, env, fetcher) : rateLimited(req, now);
    if (wait) { res.setHeader('Retry-After', String(wait)); throw new HttpError(429, 'Too many AI requests. Please wait a few minutes.', { code: 'rate_limited' }); }
    // Opt-in streaming keeps the existing JSON API intact for other clients. Validation and
    // rate-limit errors remain normal HTTP errors before any response is sent.
    streaming = /application\/x-ndjson/i.test(req.headers?.accept || '') && typeof res.write === 'function';
    if (streaming) {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('X-Accel-Buffering', 'no');
      sendEvent({ type: 'started' });
    }
    const result = await analyse(facts, { keys, models, fetcher, onProgress: event => { if (streaming) sendEvent({ type: 'retry', ...event }); } });
    const body = { model: result.model, analysis: publicAnalysis(result.analysis, facts.match), comparison: compareViews(result.analysis, model), usage: result.usage, skipped: result.attempts };
    if (streaming) { sendEvent({ type: 'result', data: body }); return res.end(); }
    return res.status(200).json(body);
  } catch (err) {
    if (streaming) {
      const body = err instanceof HttpError ? { error: err.message, ...err.extra } : { error: 'The AI analysis failed unexpectedly.' };
      sendEvent({ type: 'error', data: body });
      return res.end();
    }
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
    console.error('ai-analysis failed:', err?.message);
    return res.status(500).json({ error: 'The AI analysis failed unexpectedly.' });
  }
}

module.exports = handler;
Object.assign(module.exports, { DEFAULT_MODELS, OUTCOMES, KEYS, SCHEMA, SYSTEM_INSTRUCTION, buildCase, cleanAnalysis, compareViews, publicAnalysis, pickLabel, cleanName, modelChain, KEY_NAMES, readKeys, requestBody, outputText, upstreamError, analyse, _reset() { hits.clear(); checkCache = null; agentRules._reset(); } });
