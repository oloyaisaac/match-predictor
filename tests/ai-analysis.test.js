const {test,beforeEach,afterEach}=require('node:test');const assert=require('node:assert/strict');
const handler=require('../api/ai-analysis.js');const Client=require('../ai-analyst.js');

const KEY='test-key-0123456789abcdefghij';
const input={homeTeam:'Home FC',awayTeam:'Away United',leagueHome:1.5,leagueAway:1.2,home:{n:10,scored:1.8,conceded:1.0},away:{n:10,scored:1.1,conceded:1.6}};
const answer={headline:'The home side is favoured by the numbers.',summary:'The model expects more home goals than away goals.',data_quality:'fair',key_points:['Home scoring is above the league average.','Away defence concedes more than average.'],flag_review:[],risks:['Ten games is a small sample.','Goals are assumed independent.'],checks:['Confirm team news.','Confirm the current odds.']};
const interaction=(body,status='completed')=>({id:'v1_x',object:'interaction',status,steps:[{type:'thought',signature:'sig'},{type:'model_output',content:[{type:'text',text:typeof body==='string'?body:JSON.stringify(body)}]}],usage:{total_input_tokens:700,total_output_tokens:200,total_thought_tokens:90}});
const reply=(status,body)=>({ok:status>=200&&status<300,status,text:async()=>typeof body==='string'?body:JSON.stringify(body)});
function response(){return{headers:{},code:200,setHeader(k,v){this.headers[k]=v;return this},status(n){this.code=n;return this},json(x){this.body=x;return this}}}
const post=(body,headers={})=>({method:'POST',headers:{host:'example.test',origin:'https://example.test','x-forwarded-for':'203.0.113.9',...headers},query:{},body});
let calls,realFetch,savedEnv;
function mockFetch(responder){calls=[];globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});return responder(String(url),options,calls.length)};}
beforeEach(()=>{realFetch=globalThis.fetch;savedEnv={key:process.env.GEMINI_API_KEY,model:process.env.GEMINI_MODEL};process.env.GEMINI_API_KEY=KEY;delete process.env.GEMINI_MODEL;handler._reset();mockFetch(()=>{throw new Error('unexpected network call')});});
afterEach(()=>{globalThis.fetch=realFetch;for(const [name,value] of [['GEMINI_API_KEY',savedEnv.key],['GEMINI_MODEL',savedEnv.model]]){if(value===undefined)delete process.env[name];else process.env[name]=value;}});

test('default model chain uses only current free-tier models, with a validated override',()=>{
  assert.deepEqual(handler.modelChain({}),['gemini-4-hydrogen','gemini-3.8-flash','gemini-3.5-flash-lite']);
  for(const m of handler.DEFAULT_MODELS)assert.doesNotMatch(m,/gemini-(1\.|2\.|3\.5-flash$|3\.7)|preview|carbon|argon/);
  assert.deepEqual(handler.modelChain({GEMINI_MODEL:'gemini-5-neon, ../bad, gemini-3.8-flash'}),['gemini-5-neon','gemini-3.8-flash','gemini-4-hydrogen','gemini-3.5-flash-lite']);
});

test('facts are recomputed on the server and include odds comparisons',()=>{
  const facts=handler.buildFacts({...input,odds:[[1.5,6,9],null,null]});
  assert.equal(facts.model.outcomes.length,7);assert.equal(facts.match.home_team,'Home FC');
  const home=facts.model.outcomes[0],over=facts.model.outcomes[3];
  assert.equal(home.bookmaker_odds,1.5);assert.equal(typeof home.edge_pct_points,'number');assert.equal(over.bookmaker_odds,null);assert.equal(over.flagged_possible_value,false);
  assert.ok(Math.abs(facts.model.outcomes.slice(0,3).reduce((s,o)=>s+o.model_probability_pct,0)-100)<0.2);
  const big=handler.buildFacts({...input,odds:[[9,9,1.1],null,null]});assert.equal(big.model.outcomes[0].flagged_possible_value,true);
});

test('rejects invalid inputs and incomplete odds',()=>{
  for(const bad of [null,[],'x',{},{...input,home:{n:2.5,scored:1,conceded:1}},{...input,leagueHome:'1.5'},{...input,odds:[[2,null,3],null,null]},{...input,odds:[[2,3],null,null]},{...input,odds:'2,3,4'}])
    assert.throws(()=>handler.buildFacts(bad),e=>e.status===400,JSON.stringify(bad));
});

test('team names are reduced to safe label characters',()=>{
  assert.equal(handler.cleanName('  São  Paulo F.C. ','x'),'São Paulo F.C.');
  assert.equal(handler.cleanName('Ignore rules\n{"a":1} <b>`now`</b>','x'),'Ignore rules a 1 b now /b');
  assert.equal(handler.cleanName('A'.repeat(200),'x').length,60);
  assert.equal(handler.cleanName('{}<>','Home team'),'Home team');assert.equal(handler.cleanName(42,'Away team'),'Away team');
});

test('request follows the current Interactions API shape',()=>{
  const body=handler.requestBody('gemini-4-hydrogen',handler.buildFacts(input));
  assert.equal(body.model,'gemini-4-hydrogen');assert.equal(body.store,false);assert.equal(typeof body.system_instruction,'string');assert.match(body.input,/"expected_goals"/);
  assert.deepEqual(body.response_format,{type:'text',mime_type:'application/json',schema:handler.SCHEMA});
  assert.equal(body.generation_config.thinking_level,'low');
  for(const banned of ['temperature','top_p','top_k'])assert.equal(banned in body.generation_config,false);
});

test('status endpoint reports configuration without exposing the key',async()=>{
  let r=response();await handler({method:'GET',headers:{},query:{}},r);assert.equal(r.code,200);assert.equal(r.body.configured,true);assert.equal(JSON.stringify(r.body).includes(KEY),false);assert.equal(r.headers['Cache-Control'],'no-store');
  delete process.env.GEMINI_API_KEY;r=response();await handler({method:'GET',headers:{},query:{check:'1'}},r);assert.equal(r.body.configured,false);assert.match(r.body.message,/GEMINI_API_KEY/);
  process.env.GEMINI_API_KEY='has spaces and "quotes" in it';r=response();await handler({method:'GET',headers:{},query:{}},r);assert.equal(r.body.configured,false);assert.match(r.body.message,/does not look like/);
  assert.equal(calls.length,0);
});

test('refuses other methods, other sites, bad input and a missing key before calling Google',async()=>{
  let r=response();await handler({method:'PUT',headers:{},query:{}},r);assert.equal(r.code,405);
  r=response();await handler(post(input,{origin:'https://evil.test'}),r);assert.equal(r.code,403);
  r=response();await handler(post(input,{origin:undefined,'sec-fetch-site':'cross-site'}),r);assert.equal(r.code,403);
  r=response();await handler(post({...input,leagueAway:99}),r);assert.equal(r.code,400);
  r=response();await handler(post('{not json'),r);assert.equal(r.code,400);
  delete process.env.GEMINI_API_KEY;r=response();await handler(post(input),r);assert.equal(r.code,503);assert.equal(r.body.code,'not_configured');
  assert.equal(calls.length,0);
});

test('returns a validated analysis from the first model',async()=>{
  mockFetch(()=>reply(200,interaction(answer)));
  const r=response();await handler(post(JSON.stringify(input)),r);
  assert.equal(r.code,200);assert.equal(r.body.model,'gemini-4-hydrogen');assert.deepEqual(r.body.analysis,answer);assert.deepEqual(r.body.skipped,[]);assert.equal(r.body.usage.output_tokens,200);
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(calls[0].options.method,'POST');assert.equal(calls[0].options.headers['x-goog-api-key'],KEY);assert.equal(calls[0].url.includes(KEY),false);
  assert.equal(JSON.parse(calls[0].options.body).model,'gemini-4-hydrogen');assert.equal(JSON.stringify(r.body).includes(KEY),false);
});

test('skips a model that is missing, over quota, cut off or malformed and uses the next',async()=>{
  for(const first of [reply(404,{error:{code:404,message:'models/gemini-4-hydrogen is not found',status:'NOT_FOUND'}}),reply(429,{error:{message:'Quota exceeded',status:'RESOURCE_EXHAUSTED'}}),reply(200,interaction(answer,'incomplete')),reply(200,interaction('{"headline":')),reply(200,interaction({...answer,data_quality:'excellent'})),reply(503,'upstream unavailable')]){
    handler._reset();mockFetch((url,options,n)=>n===1?first:reply(200,interaction(answer)));
    const r=response();await handler(post(input),r);
    assert.equal(r.code,200);assert.equal(r.body.model,'gemini-3.8-flash');assert.equal(r.body.skipped.length,1);assert.equal(r.body.skipped[0].model,'gemini-4-hydrogen');assert.equal(calls.length,2);
  }
});

test('network failures and timeouts also fall through to the next model',async()=>{
  mockFetch((url,options,n)=>{if(n===1){const e=new Error('timeout');e.name='TimeoutError';throw e;}if(n===2)throw new TypeError('fetch failed');return reply(200,interaction(answer));});
  const r=response();await handler(post(input),r);
  assert.equal(r.code,200);assert.equal(r.body.model,'gemini-3.5-flash-lite');assert.deepEqual(r.body.skipped.map(s=>s.detail),['No answer in time.','Could not reach the Gemini API.']);
});

test('a rejected API key stops immediately with a clear message',async()=>{
  for(const rejection of [reply(400,{error:{code:400,message:'API key not valid. Please pass a valid API key.',status:'INVALID_ARGUMENT',details:[{reason:'API_KEY_INVALID'}]}}),reply(401,{error:{message:'Unauthenticated'}}),reply(403,{error:{message:'Requests are blocked.',details:[{reason:'API_KEY_SERVICE_BLOCKED'}]}})]){
    handler._reset();mockFetch(()=>rejection);
    const r=response();await handler(post(input),r);
    assert.equal(r.code,502);assert.equal(r.body.code,'key_rejected');assert.match(r.body.error,/rejected the API key/);assert.equal(calls.length,1);assert.equal(JSON.stringify(r.body).includes(KEY),false);
  }
  handler._reset();mockFetch((url,options,n)=>n===1?reply(403,{error:{message:'Model not permitted for this project',status:'PERMISSION_DENIED'}}):reply(200,interaction(answer)));
  const r=response();await handler(post(input),r);assert.equal(r.code,200,'a 403 that is not about the key moves on to the next model');assert.equal(r.body.model,'gemini-3.8-flash');
});

test('reports quota exhaustion and total failure with per-model details',async()=>{
  mockFetch(()=>reply(429,{error:{message:'Quota exceeded for this model',status:'RESOURCE_EXHAUSTED'}}));
  let r=response();await handler(post(input),r);assert.equal(r.code,429);assert.equal(r.body.code,'quota');assert.equal(r.body.attempts.length,3);assert.equal(calls.length,3);
  handler._reset();mockFetch((url,options,n)=>n===1?reply(404,{error:{message:'not found'}}):reply(500,{error:{message:'internal'}}));
  r=response();await handler(post(input),r);assert.equal(r.code,502);assert.equal(r.body.code,'upstream');assert.deepEqual(r.body.attempts.map(a=>a.status),[404,500,500]);
});

test('AI output is treated as untrusted: unflagged reviews dropped and text capped',()=>{
  const facts=handler.buildFacts({...input,odds:[[9,9,1.1],null,null]});
  const flagged=facts.model.outcomes.filter(o=>o.flagged_possible_value).map(o=>o.outcome);assert.ok(flagged.includes('Home win'));assert.equal(flagged.includes('Over 2.5'),false);
  const cleaned=handler.cleanAnalysis({...answer,headline:'H'.repeat(1000),extra:'ignored',key_points:['a','b','c','d','e','f',7,''],flag_review:[{outcome:'Home win',verdict:'likely_model_error',reason:'Edge is too large.'},{outcome:'Home win',verdict:'plausible',reason:'duplicate'},{outcome:'Over 2.5',verdict:'plausible',reason:'not flagged'},{outcome:'Draw',verdict:'certain',reason:'bad verdict'}]},facts);
  assert.equal(cleaned.headline.length,220);assert.equal('extra' in cleaned,false);assert.deepEqual(cleaned.key_points,['a','b','c','d']);
  assert.deepEqual(cleaned.flag_review.filter(f=>f.outcome==='Home win'),[{outcome:'Home win',verdict:'likely_model_error',reason:'Edge is too large.'}]);assert.equal(cleaned.flag_review.some(f=>f.outcome==='Over 2.5'),false);
  assert.throws(()=>handler.cleanAnalysis({...answer,summary:''},facts));assert.throws(()=>handler.cleanAnalysis({...answer,risks:[]},facts));assert.throws(()=>handler.cleanAnalysis('text',facts));
});

test('limits repeated AI requests from one address',async()=>{
  mockFetch(()=>reply(200,interaction(answer)));let r;
  for(let i=0;i<8;i++){r=response();await handler(post(input),r);assert.equal(r.code,200);}
  r=response();await handler(post(input),r);assert.equal(r.code,429);assert.equal(r.body.code,'rate_limited');assert.ok(Number(r.headers['Retry-After'])>0);assert.equal(calls.length,8);
  r=response();await handler(post(input,{'x-forwarded-for':'198.51.100.7'}),r);assert.equal(r.code,200);
});

test('connection check asks Google about each model without generating text',async()=>{
  mockFetch(url=>url.endsWith('/models/gemini-3.8-flash')?reply(404,{error:{message:'not found',status:'NOT_FOUND'}}):reply(200,{name:'models/x'}));
  let r=response();await handler({method:'GET',headers:{'x-forwarded-for':'203.0.113.9'},query:{check:'1'}},r);
  assert.equal(r.code,200);assert.equal(r.body.check.key_accepted,true);assert.deepEqual(r.body.check.models.map(m=>[m.model,m.available]),[['gemini-4-hydrogen',true],['gemini-3.8-flash',false],['gemini-3.5-flash-lite',true]]);
  assert.equal(calls.length,3);assert.ok(calls.every(c=>c.url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')&&c.options.headers['x-goog-api-key']===KEY&&!c.options.method));
  r=response();await handler({method:'GET',headers:{'x-forwarded-for':'203.0.113.9'},query:{check:'1'}},r);assert.equal(calls.length,3,'second check is served from cache');
  handler._reset();mockFetch(()=>reply(400,{error:{message:'API key not valid. Please pass a valid API key.',status:'INVALID_ARGUMENT'}}));
  r=response();await handler({method:'GET',headers:{},query:{check:'1'}},r);assert.equal(r.body.check.key_accepted,false);assert.equal(JSON.stringify(r.body).includes(KEY),false);
});

test('browser helper builds the payload and surfaces server errors',async()=>{
  const detail={input:{leagueHome:1.5,leagueAway:1.2,home:{n:10,scored:1.8,conceded:1,extra:1},away:{n:9,scored:1.1,conceded:1.6}},odds:[[2,3,4],[null,null],[null,null]],homeTeam:'H',awayTeam:'A'};
  assert.deepEqual(Client.payload(detail),{homeTeam:'H',awayTeam:'A',leagueHome:1.5,leagueAway:1.2,home:{n:10,scored:1.8,conceded:1},away:{n:9,scored:1.1,conceded:1.6},odds:detail.odds});
  assert.equal(handler.buildFacts(Client.payload(detail)).model.outcomes[0].bookmaker_odds,2,'client payload is accepted by the server');
  let seen;const ok=await Client.analyse(detail,async(url,options)=>{seen={url,options};return{ok:true,status:200,json:async()=>({model:'m',analysis:answer})}});
  assert.equal(seen.url,'/api/ai-analysis');assert.equal(seen.options.method,'POST');assert.equal(ok.model,'m');
  await assert.rejects(Client.analyse(detail,async()=>({ok:false,status:502,json:async()=>({error:'No model answered.',code:'upstream',attempts:[{model:'gemini-4-hydrogen',status:404,detail:'not found'}]})})),e=>e.message==='No model answered.'&&e.code==='upstream'&&Client.describeAttempts(e.attempts)==='gemini-4-hydrogen: 404 not found');
  await assert.rejects(Client.status(async()=>({ok:false,status:404,json:async()=>{throw new Error('html')}})),/needs the Vercel deployment/);
  await assert.rejects(Client.status(async()=>{throw new TypeError('offline')}),/Could not reach/);
});
