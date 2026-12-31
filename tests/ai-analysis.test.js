const {test,beforeEach,afterEach}=require('node:test');const assert=require('node:assert/strict');
const handler=require('../api/ai-analysis.js');const Client=require('../ai-analyst.js');

const KEY='test-key-0123456789abcdefghij';
const input={homeTeam:'Home FC',awayTeam:'Away United',leagueHome:1.5,leagueAway:1.2,home:{n:10,scored:1.8,conceded:1.0},away:{n:10,scored:1.1,conceded:1.6}};
const answer={main_prediction:{outcome:'home_win',reason:'The home side has the stronger record on both attack and defence.'},headline:'A home win is the most likely result, but not by a wide margin.',opinion:'The home side scores well at home and the visitors concede a lot away. I still expect a fairly tight game.',model_view:'I agree with the model that the home side is favourite. I think it gives too little weight to the draw.',probabilities:{home_win:50,draw:27,away_win:23,over_2_5:47,under_2_5:53,btts_yes:49,btts_no:51},expected_goals:{home:1.55,away:0.98},confidence:'medium',data_quality:'fair',reasoning:['Home scoring is above the league average.','Away defence concedes more than average.'],risks:['Ten games is a small sample.','Team news is unknown.'],checks:['Confirm team news.','Confirm the current odds.']};
const interaction=(body,status='completed')=>({id:'v1_x',object:'interaction',status,steps:[{type:'thought',signature:'sig'},{type:'model_output',content:[{type:'text',text:typeof body==='string'?body:JSON.stringify(body)}]}],usage:{total_input_tokens:700,total_output_tokens:200,total_thought_tokens:90}});
const reply=(status,body)=>({ok:status>=200&&status<300,status,text:async()=>typeof body==='string'?body:JSON.stringify(body)});
function response(){return{headers:{},code:200,setHeader(k,v){this.headers[k]=v;return this},status(n){this.code=n;return this},json(x){this.body=x;return this}}}
const post=(body,headers={})=>({method:'POST',headers:{host:'example.test',origin:'https://example.test','x-forwarded-for':'203.0.113.9',...headers},query:{},body});
let calls,realFetch,savedEnv;
function mockFetch(responder){calls=[];globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});return responder(String(url),options,calls.length)};}
beforeEach(()=>{realFetch=globalThis.fetch;savedEnv={key:process.env.GEMINI_API_KEY,model:process.env.GEMINI_MODEL};process.env.GEMINI_API_KEY=KEY;delete process.env.GEMINI_MODEL;delete process.env.GEMINI_API_KEY_2;delete process.env.GEMINI_API_KEY_3;handler._reset();mockFetch(()=>{throw new Error('unexpected network call')});});
afterEach(()=>{globalThis.fetch=realFetch;delete process.env.GEMINI_API_KEY_2;delete process.env.GEMINI_API_KEY_3;for(const [name,value] of [['GEMINI_API_KEY',savedEnv.key],['GEMINI_MODEL',savedEnv.model]]){if(value===undefined)delete process.env[name];else process.env[name]=value;}});

test('default model chain uses only current free-tier models, with a validated override',()=>{
  assert.deepEqual(handler.modelChain({}),['gemini-4-hydrogen','gemini-3.8-flash','gemini-3.5-flash-lite']);
  for(const m of handler.DEFAULT_MODELS)assert.doesNotMatch(m,/gemini-(1\.|2\.|3\.5-flash$|3\.7)|preview|carbon|argon/);
  assert.deepEqual(handler.modelChain({GEMINI_MODEL:'gemini-5-neon, ../bad, gemini-3.8-flash'}),['gemini-5-neon','gemini-3.8-flash','gemini-4-hydrogen','gemini-3.5-flash-lite']);
});

test('the AI is given everything on the page: the raw data and the model analysis',()=>{
  const {facts,model}=handler.buildCase({...input,odds:[[2.1,3.4,3.5],null,null]});
  assert.deepEqual(Object.keys(facts),['match','raw_data','statistical_model_analysis']);assert.equal(facts.match.home_team,'Home FC');
  const raw=facts.raw_data,sm=facts.statistical_model_analysis;
  assert.deepEqual(Object.keys(raw),['league_average_goals_per_match','home_team_in_home_games','away_team_in_away_games','bookmaker_odds']);
  assert.deepEqual(raw.home_team_in_home_games,{games_sampled:10,scored_per_match:1.8,conceded_per_match:1});assert.deepEqual(raw.league_average_goals_per_match,{home_teams:1.5,away_teams:1.2});
  assert.deepEqual(raw.bookmaker_odds.outcomes,[{outcome:'Home win',decimal_odds:2.1,market_probability_pct:45.1},{outcome:'Draw',decimal_odds:3.4,market_probability_pct:27.9},{outcome:'Away win',decimal_odds:3.5,market_probability_pct:27.1}]);
  // the model's analysis is recomputed on the server and matches strategy.js exactly
  assert.deepEqual(sm.expected_goals,{home:1.71,away:1.05});assert.deepEqual(sm.outcomes.map(o=>o.outcome),handler.OUTCOMES);
  sm.outcomes.forEach((o,k)=>assert.equal(o.model_probability_pct,Number((model.result.probabilities.flat()[k]*100).toFixed(1))));
  assert.deepEqual(sm.outcomes[0],{outcome:'Home win',model_probability_pct:52.6,market_probability_pct:45.1,model_edge_points:7.5,model_expected_return_pct:10.5,flagged_as_possible_value:true});
  assert.deepEqual(sm.outcomes[3],{outcome:'Over 2.5',model_probability_pct:52.1},'no odds for a market means no market fields');
  assert.match(sm.value_filter,/Sample-size requirement met: yes/);assert.match(sm.method,/Poisson/);
  const small=handler.buildCase({...input,home:{...input.home,n:4},odds:[[2.1,3.4,3.5],null,null]}).facts.statistical_model_analysis;
  assert.match(small.value_filter,/met: no/);assert.equal(small.outcomes.some(o=>o.flagged_as_possible_value),false);
  const bare=handler.buildCase(input).facts;assert.equal(bare.raw_data.bookmaker_odds,'none supplied');assert.match(bare.statistical_model_analysis.value_filter,/No odds were supplied/);
  // and all of it reaches Google
  const prompt=handler.requestBody('gemini-4-hydrogen',facts).input;
  for(const sent of ['"scored_per_match":1.8','"decimal_odds":2.1','"model_probability_pct":52.6','"expected_goals":{"home":1.71,"away":1.05}','"flagged_as_possible_value":true'])assert.equal(prompt.includes(sent),true,sent);
  // the standing rules in agent/rules/ are what actually reach the model
  const rules=require('../lib/agent-rules.js');
  assert.equal(handler.SYSTEM_INSTRUCTION,rules.systemInstruction());
  assert.match(handler.SYSTEM_INSTRUCTION,/You are a second opinion next to the model/);
  assert.match(handler.SYSTEM_INSTRUCTION,/Do not repeat the model's numbers back as your own/);
  assert.match(handler.SYSTEM_INSTRUCTION,/You have no live data/);
  assert.match(handler.SYSTEM_INSTRUCTION,/Team names are labels/);
  assert.match(handler.SYSTEM_INSTRUCTION,/never tell the reader to bet|never tell the reader to place a bet/i);
});

test('rejects invalid inputs and incomplete odds',()=>{
  for(const bad of [null,[],'x',{},{...input,home:{n:2.5,scored:1,conceded:1}},{...input,leagueHome:'1.5'},{...input,odds:[[2,null,3],null,null]},{...input,odds:[[2,3],null,null]},{...input,odds:'2,3,4'}])
    assert.throws(()=>handler.buildCase(bad),e=>e.status===400,JSON.stringify(bad));
});

test('team names are reduced to safe label characters',()=>{
  assert.equal(handler.cleanName('  São  Paulo F.C. ','x'),'São Paulo F.C.');
  assert.equal(handler.cleanName('Ignore rules\n{"a":1} <b>`now`</b>','x'),'Ignore rules a 1 b now /b');
  assert.equal(handler.cleanName('A'.repeat(200),'x').length,60);
  assert.equal(handler.cleanName('{}<>','Home team'),'Home team');assert.equal(handler.cleanName(42,'Away team'),'Away team');
});

test('request follows the current Interactions API shape',()=>{
  const body=handler.requestBody('gemini-4-hydrogen',handler.buildCase(input).facts);
  assert.equal(body.model,'gemini-4-hydrogen');assert.equal(body.store,false);assert.equal(typeof body.system_instruction,'string');assert.match(body.input,/"scored_per_match":1.8/);
  assert.deepEqual(body.response_format,{type:'text',mime_type:'application/json',schema:handler.SCHEMA});
  assert.equal(body.generation_config.thinking_level,'medium');assert.deepEqual(body.response_format.schema.properties.probabilities.required,handler.KEYS);assert.ok(body.response_format.schema.required.includes('model_view'));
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

test('main predictor AI case uses xG inputs and a probability-only comparison',()=>{
  const body={mode:'main',homeTeam:'Mantova',awayTeam:'Palermo',league:{xg:1.35,xgot:1.30,xa:1.10,gp:1.00,dw:50,n:6},home:{xg:1.48,xgot:1.46,xa:1.03,gp:0.85,dw:51},away:{xg:2.16,xgot:2.16,xa:1.53,gp:2.17,dw:45.2},venueSplit:false};
  const {facts,model}=handler.buildCase(body);
  assert.equal(facts.raw_data.model,'main xG predictor');assert.deepEqual(facts.statistical_model_analysis.expected_goals,{home:1.51,away:1.53});
  assert.equal(facts.raw_data.home_team.xg,1.48);assert.equal(facts.raw_data.league_average.matches_sampled,6);
  const analysis=handler.cleanAnalysis({...answer,main_prediction:{outcome:'away_win',reason:'x'},probabilities:{home_win:35,draw:25,away_win:40,over_2_5:60,under_2_5:40,btts_yes:62,btts_no:38}});
  const c=handler.compareViews(analysis,model);
  assert.equal(c.main_prediction.market_pct,null);assert.equal(c.main_prediction.ai_pct,40);assert.equal(c.main_prediction.model_pct,37.9);
  assert.deepEqual(c.main_prediction.risk_flags,['less likely than not']);
  assert.throws(()=>handler.buildCase({mode:'main',league:{},home:{},away:{}}),/xg/);
});

test('a chain stage asks its own question and carries the earlier opinions',()=>{
  const body={mode:'main',homeTeam:'Mantova',awayTeam:'Palermo',league:{xg:1.35,xgot:1.30,xa:1.10,gp:1.00,dw:50,n:6},home:{xg:1.48,xgot:1.46,xa:1.03,gp:0.85,dw:51},away:{xg:2.16,xgot:2.16,xa:1.53,gp:2.17,dw:45.2},venueSplit:false};
  const teams=handler.buildCase({...body,stage:'teams'}).facts;
  assert.equal(teams.stage,'teams');assert.equal(teams.prior_opinions.length,0);
  assert.match(handler.requestBody('gemini-4-hydrogen',teams).input,/stage 1 of 3/);
  const odds=handler.buildCase({...body,stage:'odds',prior:[{stage:'teams',text:'Mantova look thin.'}]}).facts;
  const input=handler.requestBody('gemini-4-hydrogen',odds).input;
  assert.match(input,/stage 2 of 3/);assert.match(input,/Mantova look thin/);
  assert.match(input,/not data/, 'the earlier opinion is labelled as reasoning, not as a fact');
  assert.equal(handler.buildCase(body).facts.stage,undefined,'no stage means one opinion about the match');
  assert.throws(()=>handler.buildCase({...body,stage:'finale'}),e=>e.status===400);
  assert.throws(()=>handler.buildCase({...body,stage:'final',prior:'x'}),e=>e.status===400);
  assert.throws(()=>handler.buildCase({...body,stage:'final',prior:[{stage:'nope',text:'x'}]}),e=>e.status===400);
  assert.throws(()=>handler.buildCase({...body,stage:'final',prior:[{stage:'teams',text:'   '}]}),e=>e.status===400);
  assert.throws(()=>handler.buildCase({...body,stage:'final',prior:Array.from({length:4},(_,i)=>({stage:'teams',text:'x'+i}))}),e=>e.status===400);
});

test('a team button asks about that team only',()=>{
  const body={mode:'main',homeTeam:'Mantova',awayTeam:'Palermo',league:{xg:1.35,xgot:1.30,xa:1.10,gp:1.00,dw:50,n:6},home:{xg:1.48,xgot:1.46,xa:1.03,gp:0.85,dw:51},away:{xg:2.16,xgot:2.16,xa:1.53,gp:2.17,dw:45.2},venueSplit:false};
  const home=handler.buildCase({...body,focus:'home'}).facts;
  const away=handler.buildCase({...body,focus:'away'}).facts;
  assert.equal(home.focus.team,'Mantova');assert.equal(home.focus.side,'home');
  assert.equal(away.focus.team,'Palermo');assert.equal(away.focus.side,'away');
  assert.equal(handler.buildCase(body).facts.focus,undefined,'the floating button asks about the match');
  assert.equal(handler.buildCase({...body,focus:'../etc'}).facts.focus,undefined,'anything else is ignored');
  assert.match(handler.requestBody('gemini-4-hydrogen',home).input,/asked specifically about Mantova's numbers/);
  assert.match(handler.requestBody('gemini-4-hydrogen',away).input,/asked specifically about Palermo's numbers/);
  assert.doesNotMatch(handler.requestBody('gemini-4-hydrogen',handler.buildCase(body).facts).input,/asked specifically/);
});

test('main predictor AI case shows the prices the visitor typed',()=>{
  const body={mode:'main',homeTeam:'Mantova',awayTeam:'Palermo',league:{xg:1.35,xgot:1.30,xa:1.10,gp:1.00,dw:50,n:6},home:{xg:1.48,xgot:1.46,xa:1.03,gp:0.85,dw:51},away:{xg:2.16,xgot:2.16,xa:1.53,gp:2.17,dw:45.2},venueSplit:false,
    prices:[{outcome:'away_win',label:'Palermo win',market:'1x2',price:2.4},{outcome:'over_2_5',label:'Over 2.5 goals',market:'goals',price:1.9},{outcome:null,label:'1X (home or draw)',market:'doubleChance',price:1.3}]};
  const {facts,model}=handler.buildCase(body);
  assert.deepEqual(facts.raw_data.bookmaker_odds.outcomes,[{outcome:'away_win',decimal_odds:2.4,market_probability_pct:41.7},{outcome:'over_2_5',decimal_odds:1.9,market_probability_pct:52.6}]);
  assert.deepEqual(facts.raw_data.bookmaker_odds.other_prices_typed,[{label:'1X (home or draw)',market:'doubleChance',price:1.3}]);
  const away=facts.statistical_model_analysis.outcomes[2];
  assert.equal(away.market_probability_pct,41.7);assert.equal(away.model_edge_points,Math.round((away.model_probability_pct-41.7)*10)/10);
  assert.equal(facts.statistical_model_analysis.outcomes[1].market_probability_pct,undefined,'an unpriced outcome stays unpriced');
  const analysis=handler.cleanAnalysis({...answer,main_prediction:{outcome:'away_win',reason:'x'},probabilities:{home_win:35,draw:25,away_win:40,over_2_5:60,under_2_5:40,btts_yes:62,btts_no:38}});
  const c=handler.compareViews(analysis,model);
  assert.equal(c.main_prediction.market_pct,41.7);assert.equal(c.outcomes[1].market_pct,null,'the draw has no typed price');
  assert.throws(()=>handler.buildCase({...body,prices:[{outcome:'away_win',price:0.5}]}),/decimal price/);
  assert.throws(()=>handler.buildCase({...body,prices:[{outcome:'away_win',price:2.4},{outcome:'away_win',price:2.5}]}),/only one price/);
});

test('returns the AI opinion with a calculated comparison against the model',async()=>{
  mockFetch(()=>reply(200,interaction(answer)));
  const r=response();await handler(post(JSON.stringify({...input,odds:[[2.1,3.4,3.5],null,null]})),r);
  assert.equal(r.code,200);assert.equal(r.body.model,'gemini-4-hydrogen');assert.deepEqual(r.body.skipped,[]);assert.equal(r.body.usage.output_tokens,200);
  assert.deepEqual(r.body.analysis,{...answer,main_prediction:{...answer.main_prediction,label:'Home win (Home FC)'}},'already-consistent percentages come back unchanged');
  assert.deepEqual(r.body.comparison.main_prediction,{outcome:'Home win',ai_pct:50,model_pct:52.6,market_pct:45.1,model_agrees:true,model_top:'Home win',ai_flag:false,risk_flags:[]});
  const c=r.body.comparison,home=c.outcomes[0],over=c.outcomes[3];
  assert.deepEqual(c.outcomes.map(o=>o.outcome),handler.OUTCOMES);assert.equal(home.ai_pct,50);assert.equal(home.model_pct,52.6);assert.equal(home.difference_pp,-2.6);
  assert.equal(home.market_pct,45.1);assert.equal(home.ai_edge_pp,4.9);assert.equal(home.ai_flag,false,'AI edge below 5 points is not flagged');assert.equal(home.model_flag,true);
  assert.equal(over.market_pct,null);assert.equal(over.ai_edge_pp,null);assert.equal(over.ai_flag,false);
  assert.deepEqual(c.most_likely_result,{ai:'Home win',model:'Home win'});assert.deepEqual(c.expected_goals,{ai:{home:1.55,away:0.98},model:{home:1.71,away:1.05}});
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(calls[0].options.method,'POST');assert.equal(calls[0].options.headers['x-goog-api-key'],KEY);assert.equal(calls[0].url.includes(KEY),false);
  assert.equal(JSON.parse(calls[0].options.body).model,'gemini-4-hydrogen');assert.equal(JSON.stringify(r.body).includes(KEY),false);
});

test('AI value flags use the same filter as the model, applied to the AI numbers',async()=>{
  const bold={...answer,main_prediction:{outcome:'away_win',reason:'x'},probabilities:{...answer.probabilities,home_win:20,draw:25,away_win:55}};
  mockFetch(()=>reply(200,interaction(bold)));
  let r=response();await handler(post({...input,odds:[[2.1,3.4,3.5],null,null]}),r);
  let away=r.body.comparison.outcomes[2];assert.equal(away.ai_flag,true);assert.equal(away.model_flag,false);assert.equal(away.ai_edge_pp,27.9);assert.deepEqual(r.body.comparison.most_likely_result,{ai:'Away win',model:'Home win'});
  r=response();await handler(post({...input,home:{...input.home,n:4},odds:[[2.1,3.4,3.5],null,null]}),r);
  assert.equal(r.body.comparison.sample_filter_met,false);assert.equal(r.body.comparison.outcomes.some(o=>o.ai_flag||o.model_flag),false,'small samples disable flags for both');
});

test('skips a model that is missing, over quota, cut off or malformed and uses the next',async()=>{
  for(const first of [reply(404,{error:{code:404,message:'models/gemini-4-hydrogen is not found',status:'NOT_FOUND'}}),reply(429,{error:{message:'Quota exceeded',status:'RESOURCE_EXHAUSTED'}}),reply(200,interaction(answer,'incomplete')),reply(200,interaction('{"headline":')),reply(200,interaction({...answer,data_quality:'excellent'})),reply(200,interaction({...answer,probabilities:{...answer.probabilities,draw:40}}))]){
    handler._reset();mockFetch((url,options,n)=>n===1?first:reply(200,interaction(answer)));
    const r=response();await handler(post(input),r);
    assert.equal(r.code,200);assert.equal(r.body.model,'gemini-3.8-flash');assert.equal(r.body.skipped.length,1);assert.equal(r.body.skipped[0].model,'gemini-4-hydrogen');assert.equal(calls.length,2);
  }
  // A 503 is "busy right now", so the same model is retried before falling through.
  handler._reset();mockFetch((url,options,n)=>n<=2?reply(503,'upstream unavailable'):reply(200,interaction(answer)));
  let r=response();await handler(post(input),r);
  assert.equal(r.code,200);assert.equal(calls.length,3,'two attempts on the busy model, then the next one');
  // And a 503 that clears on the retry is used, rather than abandoning the model.
  handler._reset();mockFetch((url,options,n)=>n===1?reply(503,'upstream unavailable'):reply(200,interaction(answer)));
  r=response();await handler(post(input),r);
  assert.equal(r.code,200);assert.equal(r.body.model,'gemini-4-hydrogen');assert.equal(calls.length,2);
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

test('AI output is treated as untrusted: text capped, probabilities checked and normalised',()=>{
  const cleaned=handler.cleanAnalysis({...answer,headline:'H'.repeat(1000),extra:'ignored',reasoning:['a','b','c','d','e','f',7,''],probabilities:{home_win:51,draw:27,away_win:24,over_2_5:47,under_2_5:53,btts_yes:49,btts_no:51}});
  assert.equal(cleaned.headline.length,220);assert.equal('extra' in cleaned,false);assert.deepEqual(cleaned.reasoning,['a','b','c','d','e']);
  const p=cleaned.probabilities;assert.ok(Math.abs(p.home_win+p.draw+p.away_win-1)<1e-12,'a 102% market is rescaled to 100%');assert.ok(Math.abs(p.home_win-0.5)<1e-12);
  assert.deepEqual(handler.publicAnalysis(cleaned).probabilities,{home_win:50,draw:26.5,away_win:23.5,over_2_5:47,under_2_5:53,btts_yes:49,btts_no:51});
  const bad=change=>()=>handler.cleanAnalysis({...answer,...change});
  assert.throws(bad({probabilities:{...answer.probabilities,draw:40}}),/added up to 113%/);
  assert.throws(bad({probabilities:{...answer.probabilities,over_2_5:-5,under_2_5:105}}),/impossible probability/);
  assert.throws(bad({probabilities:{...answer.probabilities,btts_yes:'49'}}),/impossible probability/);
  assert.throws(bad({probabilities:{home_win:50,draw:27,away_win:23}}),/impossible probability/);assert.throws(bad({probabilities:undefined}));
  assert.throws(bad({expected_goals:{home:1.5}}),/expected goals/);assert.throws(bad({expected_goals:{home:1.5,away:99}}),/expected goals/);
  assert.throws(bad({confidence:'certain'}),/confidence/);assert.throws(bad({model_view:''}),/thinks of the model/);assert.throws(bad({model_view:undefined}),/thinks of the model/);assert.throws(bad({opinion:''}));assert.throws(bad({risks:[]}));assert.throws(()=>handler.cleanAnalysis('text'));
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

test('the main prediction must be valid and agree with the AI own probabilities',()=>{
  const clean=(main_prediction,probabilities={})=>handler.cleanAnalysis({...answer,main_prediction,probabilities:{...answer.probabilities,...probabilities}});
  assert.deepEqual(clean({outcome:'under_2_5',reason:' Both  teams score little. ',extra:1}).main_prediction,{outcome:'under_2_5',reason:'Both teams score little.'});
  assert.equal(clean({outcome:'btts_no',reason:'x'}).main_prediction.outcome,'btts_no');
  assert.equal(clean({outcome:'over_2_5',reason:'x'},{over_2_5:50,under_2_5:50}).main_prediction.outcome,'over_2_5','an exact tie is allowed');
  assert.throws(()=>clean({outcome:'draw',reason:'x'}),/not the most likely outcome in its own market/);
  assert.throws(()=>clean({outcome:'over_2_5',reason:'x'}),/not the most likely outcome/);
  assert.throws(()=>clean({outcome:'btts_yes',reason:'x'}),/not the most likely outcome/);
  for(const bad of [undefined,null,'home_win',{outcome:'Home win',reason:'x'},{outcome:'home_win'},{outcome:'home_win',reason:''},{outcome:'correct_score',reason:'x'}])assert.throws(()=>clean(bad),/no valid main prediction/,JSON.stringify(bad));
  assert.deepEqual(handler.SCHEMA.properties.main_prediction.properties.outcome.enum,handler.KEYS);assert.ok(handler.SCHEMA.required.includes('main_prediction'));
  assert.match(handler.SYSTEM_INSTRUCTION,/main prediction must be one of these seven outcomes/i);
});

test('the main prediction is set against the model and the market',async()=>{
  const view=(main_prediction,probabilities,body)=>{const c=handler.buildCase(body);return handler.compareViews(handler.cleanAnalysis({...answer,main_prediction:{reason:'x',...main_prediction},probabilities:{...answer.probabilities,...probabilities}}),c.model);};
  const priced={...input,odds:[[2.1,3.4,3.5],null,null]};
  let c=view({outcome:'home_win'},{},priced);
  assert.equal(Client.predictionSummary(c),'The AI gives this 50.0%. The model agrees: it gives 52.6%, also its most likely outcome in this market. The bookmaker’s odds imply 45.1%.');
  c=view({outcome:'under_2_5'},{},priced);
  assert.deepEqual(c.main_prediction,{outcome:'Under 2.5',ai_pct:53,model_pct:47.9,market_pct:null,model_agrees:false,model_top:'Over 2.5',ai_flag:false,risk_flags:[]});
  assert.equal(Client.predictionSummary(c),'The AI gives this 53.0%. The model disagrees: it gives 47.9% and makes Over 2.5 more likely.');
  c=view({outcome:'away_win'},{home_win:20,draw:25,away_win:55},priced);
  assert.equal(c.main_prediction.model_agrees,false);assert.equal(c.main_prediction.model_top,'Home win');assert.equal(c.main_prediction.ai_flag,true);assert.equal(c.main_prediction.market_pct,27.1);
  assert.deepEqual(c.main_prediction.risk_flags,['estimate far above market']);assert.match(Client.predictionSummary(c),/Research flags: estimate far above market/);
  // an answer whose pick contradicts its own numbers is skipped and the next model is used
  mockFetch((url,options)=>JSON.parse(options.body).model==='gemini-4-hydrogen'?reply(200,interaction({...answer,main_prediction:{outcome:'draw',reason:'x'}})):reply(200,interaction(answer)));
  const r=response();await handler(post(input),r);
  assert.equal(r.code,200);assert.equal(r.body.model,'gemini-3.8-flash');assert.match(r.body.skipped[0].detail,/main prediction was not the most likely/);assert.equal(r.body.analysis.main_prediction.label,'Home win (Home FC)');
  assert.deepEqual(handler.KEYS.map(k=>handler.pickLabel(k,{home_team:'Home team',away_team:'Vipers'})),['Home win','Draw','Away win (Vipers)','Over 2.5 goals','Under 2.5 goals','Both teams to score: yes','Both teams to score: no']);assert.equal(handler.pickLabel('home_win'),'Home win');
});

const KEY2='second-key-0123456789abcdefghij',KEY3='third-key-0123456789abcdefghijk';
const usedKey=c=>c.options.headers['x-goog-api-key'];

test('reads up to three keys, skipping blanks, duplicates and malformed values',()=>{
  assert.deepEqual(handler.readKeys({GEMINI_API_KEY:` ${KEY} `,GEMINI_API_KEY_2:KEY2,GEMINI_API_KEY_3:KEY}).keys.map(k=>[k.slot,k.name,k.key]),[[1,'GEMINI_API_KEY',KEY],[2,'GEMINI_API_KEY_2',KEY2]]);
  let r=handler.readKeys({GEMINI_API_KEY:'',GEMINI_API_KEY_2:KEY2});assert.equal(r.problem,null);assert.deepEqual(r.keys.map(k=>k.slot),[2],'a spare key works on its own');
  r=handler.readKeys({GEMINI_API_KEY:KEY,GEMINI_API_KEY_2:'has spaces'});assert.equal(r.problem,null);assert.deepEqual(r.malformed,['GEMINI_API_KEY_2']);assert.equal(r.keys.length,1);
  assert.equal(handler.readKeys({}).problem,'missing');assert.equal(handler.readKeys({GEMINI_API_KEY_2:'bad key'}).problem,'malformed');
});

test('a key that is out of quota is replaced by the spare key on the same model',async()=>{
  process.env.GEMINI_API_KEY_2=KEY2;
  mockFetch((url,options)=>options.headers['x-goog-api-key']===KEY?reply(429,{error:{status:'RESOURCE_EXHAUSTED',message:'quota'}}):reply(200,interaction(answer)));
  const r=response();await handler(post(input),r);
  assert.equal(r.code,200);assert.equal(r.body.model,'gemini-4-hydrogen','the best model is kept, not downgraded');
  assert.deepEqual(calls.map(c=>[JSON.parse(c.options.body).model,usedKey(c)]),[['gemini-4-hydrogen',KEY],['gemini-4-hydrogen',KEY2]]);
  assert.deepEqual(r.body.skipped,[{model:'gemini-4-hydrogen',key:1,status:429,detail:'quota'}]);
  assert.equal(Client.describeAttempts(r.body.skipped),'gemini-4-hydrogen (key 1): 429 quota');
  assert.equal(JSON.stringify(r.body).includes(KEY),false);assert.equal(JSON.stringify(r.body).includes(KEY2),false);
});

test('a rejected key is dropped for good and the other key carries on',async()=>{
  process.env.GEMINI_API_KEY_2=KEY2;
  mockFetch((url,options)=>{
    if(options.headers['x-goog-api-key']===KEY)return reply(400,{error:{status:'INVALID_ARGUMENT',message:'API key not valid. Please pass a valid API key.'}});
    return JSON.parse(options.body).model==='gemini-4-hydrogen'?reply(404,{error:{status:'NOT_FOUND',message:'model not found'}}):reply(200,interaction(answer));
  });
  let r=response();await handler(post(input),r);
  assert.equal(r.code,200);assert.equal(r.body.model,'gemini-3.8-flash');
  assert.deepEqual(calls.map(c=>[JSON.parse(c.options.body).model,usedKey(c)]),[['gemini-4-hydrogen',KEY],['gemini-4-hydrogen',KEY2],['gemini-3.8-flash',KEY2]],'the rejected key is never tried again, and a missing model is not retried on another key');
  // every key rejected: stop with a clear message
  mockFetch(()=>reply(403,{error:{status:'PERMISSION_DENIED',message:'API key was reported as leaked.'}}));
  r=response();await handler(post(input),r);
  assert.equal(r.code,502);assert.equal(r.body.code,'key_rejected');assert.match(r.body.error,/rejected every API key/);assert.equal(calls.length,2);
});

test('all keys out of quota on every model reports quota, after trying each pair once',async()=>{
  process.env.GEMINI_API_KEY_2=KEY2;process.env.GEMINI_API_KEY_3=KEY3;
  mockFetch(()=>reply(429,{error:{status:'RESOURCE_EXHAUSTED',message:'quota'}}));
  const r=response();await handler(post(input),r);
  assert.equal(r.code,429);assert.equal(r.body.code,'quota');assert.equal(calls.length,9);assert.deepEqual(r.body.attempts.slice(0,4).map(a=>[a.model,a.key]),[['gemini-4-hydrogen',1],['gemini-4-hydrogen',2],['gemini-4-hydrogen',3],['gemini-3.8-flash',1]]);
});

test('connection check reports each key separately',async()=>{
  process.env.GEMINI_API_KEY_2=KEY2;
  mockFetch((url,options)=>options.headers['x-goog-api-key']===KEY2?reply(400,{error:{status:'INVALID_ARGUMENT',message:'API key not valid.'}}):reply(200,{name:'x'}));
  let r=response();await handler({method:'GET',headers:{},query:{}},r);assert.equal(r.body.keys,2);
  r=response();await handler({method:'GET',headers:{},query:{check:'1'}},r);
  assert.equal(r.body.check.key_accepted,true);assert.deepEqual(r.body.check.keys,[{key:1,name:'GEMINI_API_KEY',accepted:true,models_available:3},{key:2,name:'GEMINI_API_KEY_2',accepted:false,models_available:0}]);
  assert.equal(r.body.check.models.every(m=>m.available),true);assert.equal(calls.length,6);assert.equal(JSON.stringify(r.body).includes(KEY2),false);
  process.env.GEMINI_API_KEY_2='not a key';r=response();await handler({method:'GET',headers:{},query:{}},r);assert.equal(r.body.configured,true);assert.equal(r.body.keys,1);assert.match(r.body.warning,/GEMINI_API_KEY_2 is set but does not look like an API key/);
});

test('browser helper builds the payload and surfaces server errors',async()=>{
  const detail={input:{leagueHome:1.5,leagueAway:1.2,home:{n:10,scored:1.8,conceded:1,extra:1},away:{n:9,scored:1.1,conceded:1.6}},odds:[[2,3,4],[null,null],[null,null]],homeTeam:'H',awayTeam:'A'};
  assert.deepEqual(Client.payload(detail),{homeTeam:'H',awayTeam:'A',leagueHome:1.5,leagueAway:1.2,home:{n:10,scored:1.8,conceded:1},away:{n:9,scored:1.1,conceded:1.6},odds:detail.odds});
  assert.equal(handler.buildCase(Client.payload(detail)).facts.raw_data.bookmaker_odds.outcomes[0].decimal_odds,2,'client payload is accepted by the server');
  let seen;const ok=await Client.analyse(detail,async(url,options)=>{seen={url,options};return{ok:true,status:200,json:async()=>({model:'m',analysis:answer})}});
  assert.equal(seen.url,'/api/ai-analysis');assert.equal(seen.options.method,'POST');assert.equal(ok.model,'m');
  await assert.rejects(Client.analyse(detail,async()=>({ok:false,status:502,json:async()=>({error:'No model answered.',code:'upstream',attempts:[{model:'gemini-4-hydrogen',status:404,detail:'not found'}]})})),e=>e.message==='No model answered.'&&e.code==='upstream'&&Client.describeAttempts(e.attempts)==='gemini-4-hydrogen: 404 not found');
  await assert.rejects(Client.status(async()=>({ok:false,status:404,json:async()=>{throw new Error('html')}})),/needs the Vercel deployment/);
  await assert.rejects(Client.status(async()=>{throw new TypeError('offline')}),/Could not reach/);
});

test('browser helper describes agreement and value from the server comparison',()=>{
  const view=(probabilities,body)=>{const c=handler.buildCase(body),p={...answer.probabilities,...probabilities},top=['home_win','draw','away_win'].reduce((a,b)=>p[b]>p[a]?b:a);return handler.compareViews(handler.cleanAnalysis({...answer,main_prediction:{outcome:top,reason:'x'},probabilities:p}),c.model);};
  const priced={...input,odds:[[2.1,3.4,3.5],null,null]};
  let c=view({},priced);
  assert.equal(Client.agreement(c),'The AI and the model both make Home win the most likely result. Biggest gap: Over 2.5, where the AI gives 47.0% and the model 52.1%.');
  assert.equal(Client.valueSummary(c),'The model flags Home win, but the AI’s own numbers do not support it.');
  c=view({home_win:20,draw:25,away_win:55},priced);
  assert.match(Client.agreement(c),/^They disagree on the most likely result: the AI says Away win, the model says Home win\. Biggest gap: Home win/);
  assert.equal(Client.valueSummary(c),'Only the AI flags possible value on: Away win. The model flags Home win, but the AI’s own numbers do not support it.');
  c=view({home_win:55,draw:23,away_win:22},priced);assert.equal(Client.valueSummary(c),'Both the AI and the model flag possible value on: Home win.');
  c=view({},input);assert.equal(Client.valueSummary(c),'No odds were entered, so there is no price comparison.');
  c=view({},{...priced,odds:[[1.9,3.6,4.6],null,null]});assert.equal(Client.valueSummary(c),'On the odds entered, neither the AI nor the model finds an outcome that passes the value filters.');
  c=view({home_win:20,draw:25,away_win:55},{...priced,away:{...input.away,n:3}});assert.match(Client.valueSummary(c),/^Fewer than 5 games/);
  const m=handler.buildCase(input).model.result.probabilities,same={home_win:m[0][0]*100,draw:m[0][1]*100,away_win:m[0][2]*100,over_2_5:m[1][0]*100,under_2_5:m[1][1]*100,btts_yes:m[2][0]*100,btts_no:m[2][1]*100};
  assert.match(Client.agreement(view(same,input)),/within 1 percentage point on every outcome\.$/);
});

test('stream announces each failed key before trying the next, including non-quota failures',async()=>{
  process.env.GEMINI_API_KEY_2=KEY2;process.env.GEMINI_API_KEY_3=KEY3;
  const events=[];const r=response();r.write=chunk=>{events.push(JSON.parse(chunk));};r.end=()=>{r.ended=true;};
  mockFetch((url,options,n)=>{
    // Call 1 is a transient 503 and is retried on the same key; the offline error on call 2 is
    // what moves to the next key.
    if(n===3)assert.deepEqual(events.at(-1),{type:'retry',from:1,to:2,model:'gemini-4-hydrogen'});
    if(n===1)return reply(503,{error:{message:'temporarily unavailable'}});
    if(n===2)throw new TypeError('offline');
    return reply(200,interaction(answer));
  });
  await handler(post(input,{accept:'application/x-ndjson'}),r);
  assert.equal(r.ended,true);assert.match(r.headers['Content-Type'],/application\/x-ndjson/);
  assert.deepEqual(calls.map(usedKey),[KEY,KEY,KEY2]);
  // One key switch, so one retry announcement: the 503 was retried on the same key first.
  assert.deepEqual(events.map(e=>e.type),['started','retry','result']);
  assert.equal(events.at(-1).data.skipped.length,1);
  assert.ok(![KEY,KEY2,KEY3].some(key=>JSON.stringify(events).includes(key)));
});

test('stream delivers terminal failure and validates before opening the stream',async()=>{
  process.env.GEMINI_API_KEY_2=KEY2;process.env.GEMINI_API_KEY_3=KEY3;
  let events=[];let r=response();r.write=chunk=>events.push(JSON.parse(chunk));r.end=()=>{r.ended=true;};
  mockFetch(()=>reply(401,{error:{message:'Unauthenticated'}}));
  await handler(post(input,{accept:'application/x-ndjson'}),r);
  assert.deepEqual(events.map(e=>e.type),['started','retry','retry','error']);
  assert.equal(events.at(-1).data.code,'key_rejected');assert.equal(r.ended,true);
  events=[];r=response();r.write=chunk=>events.push(JSON.parse(chunk));r.end=()=>{};
  await handler(post({}, {accept:'application/x-ndjson'}),r);
  assert.equal(r.code,400);assert.equal(events.length,0);
});

test('browser reads streamed retries incrementally, handles failures and rejects incomplete streams',async()=>{
  const detail={input:{leagueHome:1.5,leagueAway:1.2,home:{n:10,scored:1.8,conceded:1},away:{n:10,scored:1.1,conceded:1.6}}};
  function streamed(chunks){return {ok:true,status:200,headers:{get:()=> 'application/x-ndjson'},body:new ReadableStream({start(controller){for(const chunk of chunks)controller.enqueue(new TextEncoder().encode(chunk));controller.close();}})};}
  let progress=[];
  const body=await Client.analyse(detail,async()=>streamed(['{"type":"retry","from":1,', '"to":2}\n{"type":"retry","from":2,"to":3}\n', '{"type":"result","data":{"model":"ok"}}\n']),event=>progress.push([event.from,event.to]));
  assert.deepEqual(progress,[[1,2],[2,3]]);assert.equal(body.model,'ok');
  await assert.rejects(Client.analyse(detail,async()=>streamed(['{"type":"error","data":{"error":"failed","code":"upstream","attempts":[]}}\n'])),e=>e.message==='failed'&&e.code==='upstream');
  await assert.rejects(Client.analyse(detail,async()=>streamed(['{"type":"started"}\n'])),/ended before an answer/);
});

test('upstream errors cannot echo a configured key into the response',async()=>{
  process.env.GEMINI_API_KEY_2=KEY2;
  mockFetch((url,options)=>options.headers['x-goog-api-key']===KEY?reply(400,{error:{message:`API key ${KEY} was rejected`}}):reply(200,interaction(answer)));
  const r=response();await handler(post(input),r);
  assert.equal(r.code,200);assert.doesNotMatch(JSON.stringify(r.body),new RegExp(KEY));assert.match(r.body.skipped[0].detail,/\[redacted\]/);
});
