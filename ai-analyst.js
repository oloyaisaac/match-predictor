(function(root){
'use strict';
// Browser-side helper for the AI second opinion. It talks only to this site's own
// /api/ai-analysis function; the Gemini API key never reaches the browser.
const ENDPOINT='/api/ai-analysis';
const QUALITY_LABEL={weak:'Weak data',fair:'Fair data',good:'Good data'};
const VERDICT_LABEL={plausible:'Plausible',doubtful:'Doubtful',likely_model_error:'Likely a model error'};
function payload(detail){
  const x=detail.input;
  return {homeTeam:detail.homeTeam||'',awayTeam:detail.awayTeam||'',leagueHome:x.leagueHome,leagueAway:x.leagueAway,
    home:{n:x.home.n,scored:x.home.scored,conceded:x.home.conceded},away:{n:x.away.n,scored:x.away.scored,conceded:x.away.conceded},odds:detail.odds};
}
async function call(url,options,fetcher){
  let response;
  try{response=await (fetcher||fetch)(url,options);}
  catch(err){throw new Error(err&&err.name==='TimeoutError'?'The AI took too long to answer. Try again.':'Could not reach the AI service. Check your connection.');}
  const body=await response.json().catch(()=>null);
  if(!body)throw new Error(response.status===404?'The AI service is not available on this copy of the site. It needs the Vercel deployment.':`The AI service returned an unreadable answer (${response.status}).`);
  if(!response.ok){const error=new Error(body.error||`The AI service failed (${response.status}).`);error.code=body.code;error.attempts=Array.isArray(body.attempts)?body.attempts:[];throw error;}
  return body;
}
function status(fetcher){return call(ENDPOINT,{headers:{Accept:'application/json'}},fetcher);}
function check(fetcher){return call(ENDPOINT+'?check=1',{headers:{Accept:'application/json'}},fetcher);}
function analyse(detail,fetcher){
  const options={method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(payload(detail))};
  if(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)options.signal=AbortSignal.timeout(70000);
  return call(ENDPOINT,options,fetcher);
}
function describeAttempts(attempts){return (attempts||[]).map(a=>`${a.model}: ${a.status?a.status+' ':''}${a.detail||'failed'}`).join(' · ');}
const api={ENDPOINT,QUALITY_LABEL,VERDICT_LABEL,payload,status,check,analyse,describeAttempts};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.AiAnalyst=api;
})(typeof globalThis!=='undefined'?globalThis:this);
