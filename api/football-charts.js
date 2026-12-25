'use strict';
// Same-origin proxy for Football Charts' documented free REST API (results/fixtures only).
// The function exists so the browser never calls the provider directly: it fixes the path
// shape, forwards nothing but a whitelisted league/season, and rate limits per address.
const API = 'https://footballcharts-backend.onrender.com/api/v1';
const { sharedLimit } = require('../lib/rate-limit.js');

const patterns = { league: /^[a-z0-9-]{1,48}$/, season: /^\d{4}(?:-\d{4})?$/ };
const RATE = { max: 120, windowMs: 10 * 60 * 1000 };

// Per-process fixed window for local development; on Vercel with Supabase configured the
// shared database limiter is used and failures are closed (503), like the other endpoints.
const hits = new Map();
function localLimit(req, now = Date.now()) {
  const ip = String(req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || 'unknown').split(',')[0].trim().slice(0, 64);
  const recent = (hits.get(ip) || []).filter(t => now - t < RATE.windowMs);
  if (recent.length >= RATE.max) { hits.set(ip, recent); return Math.ceil((RATE.windowMs - (now - recent[0])) / 1000); }
  recent.push(now); hits.set(ip, recent);
  if (hits.size > 1000) for (const [k, v] of hits) if (!v.some(t => now - t < RATE.windowMs)) hits.delete(k);
  return 0;
}
async function limitRequest(req, env, fetcher) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const hasDb = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) && key.length >= 20;
  if (env.VERCEL && hasDb) {
    try { return { wait: await sharedLimit('charts', req, env, fetcher) }; }
    catch { return { unavailable: true }; }
  }
  return { wait: localLimit(req) };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'GET requests only.' }); }
  const { action, league, season } = req.query || {};
  let path;
  if (action === 'leagues') path = '/leagues/';
  else if (['fixtures', 'results'].includes(action) && typeof league === 'string' && patterns.league.test(league)) {
    if (season && !(typeof season === 'string' && patterns.season.test(season))) return res.status(400).json({ error: 'Invalid season.' });
    path = `/leagues/${encodeURIComponent(league)}/${action}/`;
  } else return res.status(400).json({ error: 'Use action=leagues, or action=fixtures/results with a valid league key.' });

  const limit = await limitRequest(req, process.env, globalThis.fetch);
  if (limit.unavailable) return res.status(503).json({ error: 'Rate limiting is unavailable. Please try again later.' });
  if (limit.wait) {
    res.setHeader('Retry-After', String(limit.wait));
    return res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
  }

  const upstream = new URL(API + path);
  if (season) upstream.searchParams.set('season', season);
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const response = await fetch(upstream, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    const text = await response.text();
    if (!response.ok) return res.status(response.status).json({ error: `Football Charts upstream returned ${response.status}.` });
    let data;
    try { data = JSON.parse(text); } catch { return res.status(502).json({ error: 'Football Charts returned invalid JSON.' }); }
    return res.status(200).json(data);
  } catch {
    return res.status(502).json({ error: 'Football Charts could not be reached. Please retry shortly.' });
  }
};
module.exports._reset = () => hits.clear();
