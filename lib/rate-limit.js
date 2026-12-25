'use strict';
const crypto = require('node:crypto');
const net = require('node:net');

// Vercel's edge sets this address; never accept it on a self-hosted server.
// An upstream proxy is counted as the client unless Vercel Trusted Proxy is configured.
function vercelClient(req) {
  const ip = req.headers?.['x-vercel-forwarded-for'];
  return typeof ip === 'string' && net.isIP(ip.trim()) ? ip.trim().toLowerCase() : null;
}

// The digest is only a rate-limit key, but reusing the service-role secret for two purposes
// is poor hygiene: a dedicated secret is used when RATE_LIMIT_HMAC_SECRET is set, and the
// service key remains the fallback (the digest is stored nowhere but the limiter table).
function hmacSecret(env) {
  const dedicated = String(env.RATE_LIMIT_HMAC_SECRET || '').trim();
  if (dedicated.length >= 16) return dedicated;
  return String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

// Atomic database counter shared by all serverless instances. Failure is closed: callers
// must not fall back to the process-local limiter when the database is unavailable.
async function sharedLimit(scope, req, env, fetcher = fetch) {
  const ip = vercelClient(req);
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!ip || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || key.length < 20) {
    throw new Error('Rate limiting is unavailable.');
  }
  const digest = crypto.createHmac('sha256', hmacSecret(env)).update(ip).digest('hex');
  let response;
  try {
    response = await fetcher(`${url}/rest/v1/rpc/match_rate_limit`, {
      method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_scope: scope, p_key: digest }), signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) throw new Error('Rate limit database refused request');
    const value = JSON.parse(await response.text());
    if (!Number.isInteger(value) || value < 0 || value > 600) throw new Error('Invalid rate limit response');
    return value;
  } catch { throw new Error('Rate limiting is unavailable.'); }
}
module.exports = { sharedLimit, vercelClient, hmacSecret };
