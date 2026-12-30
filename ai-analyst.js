(function(root){
'use strict';
// Browser-side helper for the AI's own opinion. It talks only to this site's own
// /api/ai-analysis function; the Gemini API key never reaches the browser.
const ENDPOINT='/api/ai-analysis';
const QUALITY_LABEL={weak:'Weak data',fair:'Fair data',good:'Good data'};
const CONFIDENCE_LABEL={low:'Low confidence',medium:'Medium confidence',high:'High confidence'};
function payload(detail){
  const x=detail.input;
  return {homeTeam:detail.homeTeam||'',awayTeam:detail.awayTeam||'',leagueHome:x.leagueHome,leagueAway:x.leagueAway,
    home:{n:x.home.n,scored:x.home.scored,conceded:x.home.conceded},away:{n:x.away.n,scored:x.away.scored,conceded:x.away.conceded},odds:detail.odds};
}
function serviceError(body,status){
  const error=new Error(body.error||`The AI service failed (${status}).`);error.code=body.code;error.attempts=Array.isArray(body.attempts)?body.attempts:[];return error;
}
async function call(url,options,fetcher,onProgress){
  let response;
  try{response=await (fetcher||fetch)(url,options);}
  catch(err){throw new Error(err&&err.name==='TimeoutError'?'The AI took too long to answer. Try again.':'Could not reach the AI service. Check your connection.');}
  const contentType=response.headers&&response.headers.get('content-type')||'';
  if(response.ok&&contentType.includes('application/x-ndjson')&&response.body){
    const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',result;
    function receive(line){
      if(!line.trim())return;
      const event=JSON.parse(line);
      if(event.type==='retry'&&onProgress)onProgress(event);
      if(event.type==='result')result=event.data;
      if(event.type==='error')throw serviceError(event.data||{},response.status);
    }
    try{
      while(true){const {value,done}=await reader.read();buffer+=decoder.decode(value||new Uint8Array(),{stream:!done});
        let newline;while((newline=buffer.indexOf('\n'))!==-1){receive(buffer.slice(0,newline));buffer=buffer.slice(newline+1);}
        if(done)break;
      }
      if(buffer.trim())receive(buffer);
    }catch(err){if(err.code||err.attempts)throw err;throw new Error('The AI service connection was interrupted. Please try again.');}
    if(!result)throw new Error('The AI service connection ended before an answer was ready. Please try again.');
    return result;
  }
  const body=await response.json().catch(()=>null);
  if(!body)throw new Error(response.status===404?'The AI service is not available on this copy of the site. It needs the Vercel deployment.':`The AI service returned an unreadable answer (${response.status}).`);
  if(!response.ok)throw serviceError(body,response.status);
  return body;
}
function status(fetcher){return call(ENDPOINT,{headers:{Accept:'application/json'}},fetcher);}
function check(fetcher){return call(ENDPOINT+'?check=1',{headers:{Accept:'application/json'}},fetcher);}
function analyse(detail,fetcher,onProgress){
  const options={method:'POST',headers:{'Content-Type':'application/json',Accept:'application/x-ndjson, application/json'},body:JSON.stringify(payload(detail))};
  if(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)options.signal=AbortSignal.timeout(130000);
  return call(ENDPOINT,options,fetcher,onProgress);
}
function describeAttempts(attempts){return (attempts||[]).map(a=>`${a.model}${a.key?' (key '+a.key+')':''}: ${a.status&&a.status!==200?a.status+' ':''}${String(a.detail||'failed').replace(/[.\s]+$/,'')}`).join(' · ');}
const list=items=>items.map(o=>o.outcome).join(', ');
// One line placing the AI's main prediction next to the model and the market. Arithmetic only.
function predictionSummary(c){
  const m=c.main_prediction,parts=[`The AI gives this ${m.ai_pct.toFixed(1)}%.`];
  parts.push(m.model_agrees?`The model agrees: it gives ${m.model_pct.toFixed(1)}%, also its most likely outcome in this market.`:`The model disagrees: it gives ${m.model_pct.toFixed(1)}% and makes ${m.model_top} more likely.`);
  if(m.market_pct!==null)parts.push(`The bookmaker’s odds imply ${m.market_pct.toFixed(1)}%.`);
  if(m.risk_flags&&m.risk_flags.length)parts.push(`Research flags: ${m.risk_flags.join(', ')}. This is not a low-risk pick.`);
  return parts.join(' ');
}
// Plain sentences comparing the AI's own numbers with the strategy model. Pure arithmetic on the server's comparison.
function agreement(c){
  const ai=c.most_likely_result.ai,model=c.most_likely_result.model;
  const first=ai===model?`The AI and the model both make ${ai} the most likely result.`:`They disagree on the most likely result: the AI says ${ai}, the model says ${model}.`;
  const gap=c.outcomes.reduce((best,o)=>Math.abs(o.difference_pp)>Math.abs(best.difference_pp)?o:best);
  const second=Math.abs(gap.difference_pp)<1?'Their probabilities are within 1 percentage point on every outcome.':`Biggest gap: ${gap.outcome}, where the AI gives ${gap.ai_pct.toFixed(1)}% and the model ${gap.model_pct.toFixed(1)}%.`;
  return `${first} ${second}`;
}
function valueSummary(c){
  const priced=c.outcomes.filter(o=>o.market_pct!==null);
  if(!priced.length)return 'No odds were entered, so there is no price comparison.';
  if(!c.sample_filter_met)return 'Fewer than 5 games for at least one team, so value flags are switched off for both the AI and the model.';
  const both=priced.filter(o=>o.ai_flag&&o.model_flag),aiOnly=priced.filter(o=>o.ai_flag&&!o.model_flag),modelOnly=priced.filter(o=>!o.ai_flag&&o.model_flag),parts=[];
  if(both.length)parts.push(`Both the AI and the model flag possible value on: ${list(both)}.`);
  if(aiOnly.length)parts.push(`Only the AI flags possible value on: ${list(aiOnly)}.`);
  if(modelOnly.length)parts.push(`The model flags ${list(modelOnly)}, but the AI’s own numbers do not support it.`);
  return parts.length?parts.join(' '):'On the odds entered, neither the AI nor the model finds an outcome that passes the value filters.';
}
const api={ENDPOINT,QUALITY_LABEL,CONFIDENCE_LABEL,payload,status,check,analyse,describeAttempts,agreement,valueSummary,predictionSummary};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.AiAnalyst=api;
})(typeof globalThis!=='undefined'?globalThis:this);
