const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sharedLimit, vercelClient } = require('../lib/rate-limit.js');
const predictions = require('../api/predictions.js');
const cfg = { VERCEL: '1', SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'x'.repeat(40) };
const response = () => ({ headers:{}, setHeader(k,v){this.headers[k]=v}, status(n){this.code=n;return this}, json(body){this.body=body;return this} });

test('Vercel identity validates only platform header and ignores spoofed generic headers', () => {
  assert.equal(vercelClient({headers:{'x-vercel-forwarded-for':'203.0.113.1','x-forwarded-for':'1.1.1.1'}}), '203.0.113.1');
  assert.equal(vercelClient({headers:{'x-forwarded-for':'1.1.1.1'}}), null);
  assert.equal(vercelClient({headers:{'x-vercel-forwarded-for':'203.0.113.1, 1.1.1.1'}}), null);
});
test('shared limiter hashes addresses, validates result and fails closed', async () => {
  let request;
  const req = {headers:{'x-vercel-forwarded-for':'203.0.113.1'}};
  const fetcher = async (url, opts) => { request={url,opts}; return {ok:true,text:async()=> '17'}; };
  assert.equal(await sharedLimit('ai',req,cfg,fetcher),17);
  assert.equal(JSON.parse(request.opts.body).p_scope,'ai');
  assert.match(JSON.parse(request.opts.body).p_key,/^[0-9a-f]{64}$/);
  assert.ok(!request.opts.body.includes('203.0.113.1'));
  await assert.rejects(sharedLimit('ai',req,cfg,async()=>{throw Error('down')}),/unavailable/);
  await assert.rejects(sharedLimit('ai',{headers:{}},cfg,fetcher),/unavailable/);
});
test('prediction writes fail closed on production limiter errors and honor shared retry', async () => {
  const req={method:'POST',headers:{'x-vercel-forwarded-for':'203.0.113.1'},body:{},query:{}};
  for (const [result, status] of [['20',429],['invalid',503]]) {
    const handler=predictions.createHandler({env:cfg,fetcher:async()=>({ok:true,text:async()=>result})});
    const res=response();await handler(req,res);assert.equal(res.code,status);
    if(status===429)assert.equal(res.headers['Retry-After'],'20');
  }
});
test('AI on Vercel fails closed before contacting Gemini when its shared limiter is unavailable', async () => {
  const ai=require('../api/ai-analysis.js');
  const names=['VERCEL','SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','GEMINI_API_KEY'];
  const saved=Object.fromEntries(names.map(n=>[n,process.env[n]]));const oldFetch=globalThis.fetch;
  try {
    Object.assign(process.env,cfg,{GEMINI_API_KEY:'test-key-0123456789abcdefghij'});
    let calls=0;globalThis.fetch=async()=>{calls++;throw Error('database down')};
    const res=response();
    await ai({method:'POST',headers:{host:'example.test',origin:'https://example.test','x-vercel-forwarded-for':'203.0.113.1'},query:{},body:{leagueHome:1.5,leagueAway:1.2,home:{n:10,scored:1.8,conceded:1},away:{n:10,scored:1.1,conceded:1.6}}},res);
    assert.equal(res.code,503);assert.equal(res.body.code,'rate_limit_unavailable');assert.equal(calls,1);
  } finally {globalThis.fetch=oldFetch;for(const n of names){if(saved[n]===undefined)delete process.env[n];else process.env[n]=saved[n];}}
});
test('a dedicated HMAC secret overrides the service key without changing behaviour', () => {
  const { hmacSecret } = require('../lib/rate-limit.js');
  assert.equal(hmacSecret({ SUPABASE_SERVICE_ROLE_KEY: 'x'.repeat(40) }), 'x'.repeat(40), 'the service key remains the fallback');
  assert.equal(hmacSecret({ SUPABASE_SERVICE_ROLE_KEY: 'x'.repeat(40), RATE_LIMIT_HMAC_SECRET: 'dedicated-secret-0123456789' }), 'dedicated-secret-0123456789');
  assert.equal(hmacSecret({ SUPABASE_SERVICE_ROLE_KEY: 'x'.repeat(40), RATE_LIMIT_HMAC_SECRET: 'short' }), 'x'.repeat(40), 'a too-short dedicated secret is ignored');
});
