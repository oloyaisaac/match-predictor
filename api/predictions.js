'use strict';
// Saved football predictions for the home-page calculator.
//
// POST   { deviceToken, homeTeam, awayTeam, matchDate?, league?, inputs }  -> save
// GET    ?limit=200                                                      -> list
// PATCH  { deviceToken, id, homeScore, awayScore }                       -> record the result
// DELETE ?id=123  (x-device-token header)                                -> remove your row
//
// The browser sends only the raw calculator inputs. The model is recomputed here with
// predictor.js, so a saved row can never disagree with what the page showed. Rows live in
// Supabase; the service key stays in this function's environment and never reaches the
// browser, and the function is the only thing with access to the table (RLS is on with no
// policies). A random per-device token decides who may edit or delete a row; anyone may read.
const crypto = require('node:crypto');
const Predictor = require('../predictor.js');
const { sharedLimit } = require('../lib/rate-limit.js');
const Predictions = require('../predictions.js');

const URL_ENV = 'SUPABASE_URL';
const KEY_ENV = 'SUPABASE_SERVICE_ROLE_KEY';
const TABLE = 'match_predictions';
const MAX_BODY = 8000;
const NAME_MAX = 60;
const LIST_DEFAULT = 200;
const SCORELINES_KEPT = 6;   // the scorelines a saved row remembers
const LIST_MAX = 500;
const TIMEOUT_MS = 10000;
const TOKEN = /^[A-Za-z0-9_-]{16,80}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const RATE = {
  read: { max: 120, windowMs: 10 * 60 * 1000 },
  write: { max: 30, windowMs: 10 * 60 * 1000 }
};
const CONFIG_HELP = 'Saving predictions is not switched on yet. Add SUPABASE_URL and '
  + 'SUPABASE_SERVICE_ROLE_KEY to the Vercel project (Settings > Environment Variables) and redeploy.';

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra || {}; }
}

function readConfig(env) {
  const url = String(env?.[URL_ENV] || '').trim().replace(/\/+$/, '');
  const key = String(env?.[KEY_ENV] || '').trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || key.length < 20) return null;
  return { url, key };
}

// Letters, digits and the punctuation that really appears in club names. Anything else is
// refused rather than silently mangled, so the stored name is always what was typed.
const NAME_CHARS = /[^\p{L}\p{N} .&'()/+-]/u;
function textProblem(name, label) {
  if (NAME_CHARS.test(name)) return `${label} contains characters that are not allowed. Use letters, numbers, spaces and . & ' ( ) / + -`;
  if (name.length > NAME_MAX) return `${label} must be ${NAME_MAX} characters or fewer.`;
  return '';
}

function cleanName(value, label) {
  if (typeof value !== 'string') throw new HttpError(400, `${label} is required.`);
  const name = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!name) throw new HttpError(400, `${label} is required (1-${NAME_MAX} characters).`);
  const problem = textProblem(name, label);
  if (problem) throw new HttpError(400, problem);
  return name;
}

function cleanOptionalText(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${label} must be text.`);
  const text = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const problem = textProblem(text, label);
  if (problem) throw new HttpError(400, problem);
  return text;
}

function cleanDate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !DATE.test(value)) throw new HttpError(400, 'Match date must look like 2026-11-26, or be left blank.');
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, 'That match date does not exist.');
  }
  return value;
}

// Only the fields the model reads, coerced from the JSON the page sends.
function readInputs(inputs) {
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) throw new HttpError(400, 'The calculator inputs are missing.');
  const values = {};
  for (const [id] of Predictor.FIELDS) {
    const raw = inputs[id];
    values[id] = typeof raw === 'number' ? raw : (typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN);
  }
  const error = Predictor.validate(values);
  if (error) throw new HttpError(400, error);
  // The venue mode is part of the prediction, not a display setting: it has to survive the
  // round trip so the server recomputes exactly the numbers the visitor saw.
  if (inputs.venueSplit === true) values.venueSplit = true;
  return values;
}

function readToken(value) {
  if (typeof value !== 'string' || !TOKEN.test(value)) {
    throw new HttpError(400, 'This browser is missing its save token. Reload the page and try again.');
  }
  return value;
}

function optionalToken(value) {
  return typeof value === 'string' && TOKEN.test(value) ? value : null;
}

function hash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

function fingerprint(home, away, matchDate, league, inputs) {
  return crypto.createHash('sha256').update(JSON.stringify(['football', home, away, matchDate, league, inputs])).digest('hex');
}

function positiveId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'A valid prediction id is required.');
  return id;
}

function readScore(value, label) {
  const score = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(score) || score < 0 || score > 99) throw new HttpError(400, `${label} must be a whole number between 0 and 99.`);
  return score;
}

function parseBody(req, maxLength) {
  let body = req.body;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    if (body.length > maxLength) throw new HttpError(413, 'Request is too large.');
    try { body = JSON.parse(body); } catch { throw new HttpError(400, 'Request body must be valid JSON.'); }
  }
  if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  return body;
}

let rateHits = new Map();
function rateLimited(kind, req, now) {
  const limit = RATE[kind];
  const ip = String(req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || 'unknown').split(',')[0].trim().slice(0, 64);
  const key = `${kind}:${ip}`;
  const recent = (rateHits.get(key) || []).filter(t => now - t < limit.windowMs);
  if (recent.length >= limit.max) {
    rateHits.set(key, recent);
    return Math.ceil((limit.windowMs - (now - recent[0])) / 1000);
  }
  recent.push(now);
  rateHits.set(key, recent);
  if (rateHits.size > 2000) for (const [k, v] of rateHits) if (!v.some(t => now - t < limit.windowMs)) rateHits.delete(k);
  return 0;
}

// Browsers send Origin on writes. Refuse other websites calling this endpoint from a visitor's browser.
function crossSite(req) {
  const origin = req.headers?.origin;
  if (!origin) return req.headers?.['sec-fetch-site'] === 'cross-site';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  try { return new URL(origin).host !== host; } catch { return true; }
}

// ctx carries the HTTP client, so the handler never has to mutate the response object.
function query(ctx, path, options, cfg) {
  return ctx.fetcher(`${cfg.url}/rest/v1/${path}`, {
    method: options.method || 'GET',
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(options.prefer ? { Prefer: options.prefer } : {})
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
}

async function rest(ctx, cfg, path, options = {}) {
  let response;
  try {
    response = await query(ctx, path, options, cfg);
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new HttpError(504, 'The database took too long to answer. Please try again.');
    }
    throw new HttpError(502, 'The database could not be reached. Please try again shortly.');
  }
  const text = await response.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch { data = null; } }
  if (!response.ok) {
    // PostgREST messages can name tables, columns and constraints, so the detail is logged
    // server-side only; clients get a short generic string per class of failure.
    console.error(`predictions: database ${response.status}:`, (typeof data?.message === 'string' ? data.message : text).slice(0, 500));
    if (response.status === 409) throw new HttpError(409, 'That match was saved at the same moment. Reload to see the stored copy.');
    throw new HttpError(502, 'The database refused the request. Please try again shortly.');
  }
  return data;
}

// camelCase, numbers coerced, owner hash and fingerprint kept out of the response.
function toPublic(row, ownerHash) {
  if (!row) return null;
  const probabilities = {};
  for (const market of Predictions.MARKETS) probabilities[market.key] = Number(row[market.column]);
  return {
    id: Number(row.id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    homeTeam: row.home_team,
    awayTeam: row.away_team,
    matchDate: row.match_date,
    league: row.league,
    expectedHome: Number(row.expected_home),
    expectedAway: Number(row.expected_away),
    // Rows saved before the column existed have none; the page derives them from the expected
    // goals in that case, so an old row still shows the score it was pointing at.
    scorelines: Array.isArray(row.scorelines) ? row.scorelines : null,
    probabilities,
    homeScore: row.home_score === null || row.home_score === undefined ? null : Number(row.home_score),
    awayScore: row.away_score === null || row.away_score === undefined ? null : Number(row.away_score),
    settledAt: row.settled_at || null,
    inputs: row.inputs,
    mine: ownerHash ? row.owner_hash === ownerHash : false
  };
}

function storedRow({ home, away, matchDate, league, inputs, model, ownerHash, probabilities }) {
  const p = probabilities || model.probabilities;
  const row = {
    home_team: home,
    away_team: away,
    match_date: matchDate,
    league,
    inputs,
    raw_probabilities: model.probabilities,
    expected_home: Number(model.lambdaHome.toFixed(2)),
    expected_away: Number(model.lambdaAway.toFixed(2)),
    scorelines: Array.isArray(model.grid)
      ? Predictor.topScorelines(model.grid, SCORELINES_KEPT)
        .map(spot => ({ home: spot.home, away: spot.away, p: Number(spot.p.toFixed(4)) }))
      : null,
    owner_hash: ownerHash,
    fingerprint: fingerprint(home, away, matchDate, league, inputs)
  };
  for (const market of Predictions.MARKETS) row[market.column] = Predictions.percent1(p[market.key]);
  return row;
}

function header(req, name) {
  return req.headers?.[name];
}

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).json(body);
}

// Publicly submitted results are not a trustworthy calibration set. Until a separately
// verified and out-of-sample-evaluated dataset is available, publish no correction.
// Keeping this deterministic also ensures every instance saves the displayed model.
async function calibrationFor() {
  return Predictions.fitCalibration([]);
}

async function productionLimit(scope, req, env, fetcher) {
  try { return await sharedLimit(scope, req, env, fetcher); }
  catch { throw new HttpError(503, 'Rate limiting is unavailable. Please try again later.'); }
}

function createHandler({ env = process.env, fetcher, now = Date.now } = {}) {
  return async function handler(req, res) {
    try {
      const cfg = readConfig(env);
      const method = String(req.method || 'GET').toUpperCase();
      const runtime = fetcher || (typeof fetch === 'function' ? fetch : null);
      if (!runtime) throw new HttpError(500, 'No HTTP client available for the database request.');
      const ctx = { fetcher: runtime };

      if (method === 'GET') {
        if (!cfg) return send(res, 200, { configured: false, message: CONFIG_HELP, predictions: [] });
        const wait = env.VERCEL ? await productionLimit('prediction_read', req, env, runtime) : rateLimited('read', req, now());
        if (wait) { res.setHeader('Retry-After', String(wait)); throw new HttpError(429, 'Too many requests. Please wait a minute.'); }
        const requested = Number.parseInt(req.query?.limit, 10);
        const limit = Number.isInteger(requested) ? Math.min(Math.max(requested, 1), LIST_MAX) : LIST_DEFAULT;
        const rows = await rest(ctx, cfg, `${TABLE}?select=*&order=created_at.desc&limit=${limit}`);
        const token = optionalToken(header(req, 'x-device-token'));
        let calibration = null;
        try { calibration = await calibrationFor(ctx, cfg); } catch { calibration = null; }
        return send(res, 200, {
          configured: true,
          minimum: 3,
          calibration,
          predictions: (Array.isArray(rows) ? rows : []).map(row => toPublic(row, token ? hash(token) : null))
        });
      }

      if (!['POST', 'PATCH', 'DELETE'].includes(method)) {
        res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
        throw new HttpError(405, 'GET, POST, PATCH or DELETE only.');
      }
      if (!cfg) throw new HttpError(503, CONFIG_HELP, { code: 'not_configured' });
      if (crossSite(req)) throw new HttpError(403, 'This endpoint only accepts requests from its own site.');
      const wait = env.VERCEL ? await productionLimit('prediction_write', req, env, runtime) : rateLimited('write', req, now());
      if (wait) { res.setHeader('Retry-After', String(wait)); throw new HttpError(429, 'Too many changes. Please wait a minute.'); }

      if (method === 'POST') {
        const body = parseBody(req, MAX_BODY);
        const token = readToken(body.deviceToken);
        const home = cleanName(body.homeTeam, 'Home team');
        const away = cleanName(body.awayTeam, 'Away team');
        const matchDate = cleanDate(body.matchDate);
        const league = cleanOptionalText(body.league, 'League');
        const inputs = readInputs(body.inputs);
        const model = Predictor.compute(inputs);
        if (model.error) throw new HttpError(400, model.error);

        const ownerHash = hash(token);
        let calibration = null;
        try { calibration = await calibrationFor(ctx, cfg); } catch { calibration = null; }
        const probabilities = Predictions.calibrated(model.probabilities, calibration);
        const row = storedRow({ home, away, matchDate, league, inputs, model, ownerHash, probabilities });

        // Saving the same match twice updates the existing row instead of adding a duplicate.
        const existing = await rest(ctx, cfg, `${TABLE}?select=id&owner_hash=eq.${ownerHash}&fingerprint=eq.${row.fingerprint}&limit=1`);
        if (Array.isArray(existing) && existing.length) {
          const updated = await rest(ctx, cfg, `${TABLE}?id=eq.${existing[0].id}&select=*`, {
            method: 'PATCH',
            body: { updated_at: new Date(now()).toISOString() },
            prefer: 'return=representation'
          });
          return send(res, 200, { configured: true, created: false, prediction: toPublic(updated?.[0], ownerHash) });
        }
        let inserted;
        try {
          inserted = await rest(ctx, cfg, `${TABLE}?select=*`, {
            method: 'POST', body: row, prefer: 'return=representation'
          });
        } catch (err) {
          if (!(err instanceof HttpError) || err.status !== 409) throw err;
          // Another request may have inserted the same fingerprint after our lookup.
          const winner = await rest(ctx, cfg, `${TABLE}?select=*&owner_hash=eq.${ownerHash}&fingerprint=eq.${row.fingerprint}&limit=1`);
          if (!Array.isArray(winner) || !winner.length) throw err;
          return send(res, 200, { configured: true, created: false, prediction: toPublic(winner[0], ownerHash) });
        }
        const saved = Array.isArray(inserted) ? inserted[0] : inserted;
        if (!saved) throw new HttpError(502, 'The database did not confirm the save. Please try again.');
        return send(res, 201, { configured: true, created: true, prediction: toPublic(saved, ownerHash) });
      }

      if (method === 'PATCH') {
        const body = parseBody(req, MAX_BODY);
        const token = readToken(body.deviceToken ?? header(req, 'x-device-token'));
        const id = positiveId(body.id);
        const homeScore = readScore(body.homeScore, 'Home score');
        const awayScore = readScore(body.awayScore, 'Away score');
        const stamp = new Date(now()).toISOString();
        const rows = await rest(ctx, cfg, `${TABLE}?id=eq.${id}&owner_hash=eq.${hash(token)}&select=*`, {
          method: 'PATCH',
          body: { home_score: homeScore, away_score: awayScore, settled_at: stamp, updated_at: stamp },
          prefer: 'return=representation'
        });
        if (!Array.isArray(rows) || !rows.length) throw new HttpError(404, 'That prediction was not found, or it was saved on another device.');
        return send(res, 200, { configured: true, prediction: toPublic(rows[0], hash(token)) });
      }

      // DELETE
      const id = positiveId(req.query?.id);
      const token = readToken(header(req, 'x-device-token'));
      const rows = await rest(ctx, cfg, `${TABLE}?id=eq.${id}&owner_hash=eq.${hash(token)}&select=id`, {
        method: 'DELETE',
        prefer: 'return=representation'
      });
      if (!Array.isArray(rows) || !rows.length) throw new HttpError(404, 'That prediction was not found, or it was saved on another device.');
      return send(res, 200, { configured: true, deleted: true, id });
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message, ...err.extra });
      console.error('predictions failed:', err?.message);
      return send(res, 500, { error: 'Saving the prediction failed unexpectedly.' });
    }
  };
}

const handler = createHandler();
module.exports = handler;
Object.assign(module.exports, {
  TABLE, CONFIG_HELP, createHandler, readConfig, cleanName, cleanDate, cleanOptionalText,
  readInputs, toPublic, storedRow, fingerprint, textProblem, calibrationFor,
  _reset() { rateHits = new Map(); }
});
