(function(root){
'use strict';
function calculate(x){
  const check=(v,min,max,label,integer=false)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(integer&&!Number.isInteger(v)))throw new Error(label+' must be '+(integer?'a whole number ':'')+'between '+min+' and '+max+'.');};
  check(x.leagueHome,.2,5,'League home goals');check(x.leagueAway,.2,5,'League away goals');
  for(const [side,label] of [[x.home,'Home team'],[x.away,'Away team']]){check(side.n,1,38,label+' matches',true);check(side.scored,0,6,label+' goals scored');check(side.conceded,0,6,label+' goals conceded');}
  // Venue-specific rates, regularised with ten league-average matches.
  const shrink=(rate,n,prior)=>(rate*n+prior*10)/(n+10);
  const hAttack=shrink(x.home.scored,x.home.n,x.leagueHome)/x.leagueHome;
  const hDefense=shrink(x.home.conceded,x.home.n,x.leagueAway)/x.leagueAway;
  const aAttack=shrink(x.away.scored,x.away.n,x.leagueAway)/x.leagueAway;
  const aDefense=shrink(x.away.conceded,x.away.n,x.leagueHome)/x.leagueHome;
  const h=Math.min(5,Math.max(.1,x.leagueHome*hAttack*aDefense));
  const a=Math.min(5,Math.max(.1,x.leagueAway*aAttack*hDefense));
  let ph=Math.exp(-h), H=0,D=0,A=0;
  for(let i=0;i<=30;i++){let pa=Math.exp(-a);for(let j=0;j<=30;j++){const p=ph*pa;if(i>j)H+=p;else if(i===j)D+=p;else A+=p;pa*=a/(j+1);}ph*=h/(i+1);}
  // Renormalise the truncated grid, so the three-way split adds to exactly 1 even though the
  // summation stops at 30 goals (the tail beyond that is ~1e-15 at these rates, not zero).
  const three=H+D+A||1;H/=three;D/=three;A/=three;
  const under=Math.exp(-(h+a))*(1+h+a+(h+a)**2/2),btts=(1-Math.exp(-h))*(1-Math.exp(-a));
  return {homeGoals:h,awayGoals:a, probabilities:[[H,D,A],[1-under,under],[btts,1-btts]]};
}
function compare(probabilities,odds,eligible){
  if(odds.every(v=>v===null))return null;
  if(odds.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<=1||v>1000))throw new Error('Enter all decimal odds in a market, each greater than 1 and at most 1000, or leave the whole market blank.');
  // De-vigging: the margin is removed by scaling the inverse odds equally (proportional
  // method). That is simple and consistent, but bookmakers load more margin on less likely
  // outcomes, so the resulting market probability is least reliable on long prices. The flag
  // below therefore says "the model disagrees with the market by 5+ points", not "this is
  // value" — nothing here has been validated for profit.
  const total=odds.reduce((s,o)=>s+1/o,0);
  return odds.map((o,i)=>{const market=(1/o)/total,edge=probabilities[i]-market,ev=probabilities[i]*o-1;return {market,edge,ev,flag:eligible&&edge>=.05&&ev>=.05};});
}
// Research guardrails, not betting advice. A positive edge can still be a high-variance or
// strongly model-disagreeing outcome, so these notes travel with the flag instead of being
// hidden behind a single green "value" label.
function riskFlags({probability,market,odds,eligible}){
  const notes=[];
  if(eligible===false)notes.push('small sample');
  if(probability<.5)notes.push('less likely than not');
  if(typeof market==='number'&&probability-market>=.15)notes.push('estimate far above market');
  if(typeof odds==='number'&&odds>=4)notes.push('long price');
  return notes;
}
const api={calculate,compare,riskFlags};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.Strategy=api;
})(typeof globalThis!=='undefined'?globalThis:this);
