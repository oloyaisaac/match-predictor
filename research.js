// Independent experimental baseline. No match is learned until its entire date is evaluated.
(function(root){
'use strict';
function parseCSV(text){
  const rows=[]; let row=[], cell='', quoted=false;
  text=text.replace(/^\uFEFF/,'');
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"' && text[i+1]==='"'){cell+='"';i++;}else if(c==='"')quoted=false;else cell+=c;}
    else if(c==='"' && cell==='') quoted=true;
    else if(c===','){row.push(cell);cell='';}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))rows.push(row);row=[];cell='';}
    else cell+=c;
  }
  if(quoted)throw Error('Unclosed quoted CSV field.');
  if(cell||row.length){row.push(cell);rows.push(row);}
  if(rows.length<2)throw Error('CSV needs a header and match rows.');
  const header=rows.shift().map(x=>x.trim());
  for(const col of ['Date','HomeTeam','AwayTeam','FTHG','FTAG'])if(!header.includes(col))throw Error('Missing required column: '+col);
  return rows.map(r=>Object.fromEntries(header.map((h,i)=>[h,(r[i]||'').trim()])));
}
function dateKey(s){
  let m=/^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s), y,mo,d;
  if(m){[,y,mo,d]=m;}else{m=/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);if(!m)return null;[,d,mo,y]=m;if(y.length===2)y=Number(y)>=70?'19'+y:'20'+y;}
  y=+y;mo=+mo;d=+d;const dt=new Date(Date.UTC(y,mo-1,d));
  return dt.getUTCFullYear()===y&&dt.getUTCMonth()===mo-1&&dt.getUTCDate()===d?dt.toISOString().slice(0,10):null;
}
function probabilities(h,a){
  let ph=Math.exp(-h), H=0,D=0,A=0;
  for(let i=0;i<=30;i++){let pa=Math.exp(-a);for(let j=0;j<=30;j++){const p=ph*pa;if(i>j)H+=p;else if(i===j)D+=p;else A+=p;pa*=a/(j+1);}ph*=h/(i+1);}
  // Renormalise the truncated grid so the three-way split adds to exactly 1.
  const three=H+D+A||1;H/=three;D/=three;A/=three;
  const under=Math.exp(-(h+a))*(1+h+a+(h+a)**2/2), btts=(1-Math.exp(-h))*(1-Math.exp(-a));
  return [H,D,A,1-under,under,btts,1-btts];
}
function backtest(rows){
  const valid=[], seen=new Set();let skipped=0;
  for(const r of rows){const date=dateKey(r.Date), hg=Number(r.FTHG), ag=Number(r.FTAG), league=r.Div||'League';
    if(!date||!r.HomeTeam||!r.AwayTeam||r.HomeTeam===r.AwayTeam||!/^\d+$/.test(r.FTHG)||!/^\d+$/.test(r.FTAG)||hg>30||ag>30){skipped++;continue;}
    const key=[league,date,r.HomeTeam,r.AwayTeam].join('\0');if(seen.has(key))throw Error('Duplicate fixture found: '+r.HomeTeam+' vs '+r.AwayTeam+' on '+date+'. Remove duplicates before testing.');seen.add(key);
    valid.push({r,date,hg,ag,league});
  }
  valid.sort((a,b)=>a.date.localeCompare(b.date));
  const leagues=new Map(), markets=Array.from({length:7},()=>({n:0,brier:0,bets:0,profit:0,marketN:0,marketBrier:0}));let evaluated=0;
  const team=(l,n)=>{if(!l.teams.has(n))l.teams.set(n,{n:0,scored:0,conceded:0});return l.teams.get(n);};
  for(let start=0;start<valid.length;){let end=start+1;while(end<valid.length&&valid[end].date===valid[start].date)end++;
    for(let k=start;k<end;k++){const m=valid[k];if(!leagues.has(m.league))leagues.set(m.league,{n:0,hg:0,ag:0,teams:new Map()});const l=leagues.get(m.league),h=team(l,m.r.HomeTeam),a=team(l,m.r.AwayTeam);
      if(l.n<30||h.n<5||a.n<5)continue;
      const avg=(l.hg+l.ag)/(2*l.n), home=l.hg/l.n, away=l.ag/l.n;
      // Team goal rates are shrunk towards the prior league rate (10 matches).
      const attack=t=>(t.scored+10*avg)/(t.n+10)/avg, defense=t=>(t.conceded+10*avg)/(t.n+10)/avg;
      if(avg<=0)continue;
      const lh=Math.max(.1,Math.min(5,home*attack(h)*defense(a))),la=Math.max(.1,Math.min(5,away*attack(a)*defense(h)));
      const p=probabilities(lh,la), actual=[m.hg>m.ag,m.hg===m.ag,m.hg<m.ag,m.hg+m.ag>2,m.hg+m.ag<=2,m.hg>0&&m.ag>0,!(m.hg>0&&m.ag>0)];evaluated++;
      // Use a consistent complete odds set. Odds are decimal, not implied guarantees.
      const sets=[['AvgH','AvgD','AvgA'],['B365H','B365D','B365A'],['Avg>2.5','Avg<2.5'],['B365>2.5','B365<2.5'],['BTTSYes','BTTSNo']];
      const get=keys=>{const v=keys.map(key=>Number(m.r[key]));return v.every(x=>Number.isFinite(x)&&x>1)?v:null;};
      const odds=[get(sets[0])||get(sets[1]),get(sets[2])||get(sets[3]),get(sets[4])];
      for(let i=0;i<7;i++){const s=markets[i], y=actual[i]?1:0;s.n++;s.brier+=(p[i]-y)**2;const group=i<3?0:i<5?1:2, idx=i<3?i:i<5?i-3:i-5, o=odds[group];
        if(o){const market=(1/o[idx])/o.reduce((sum,x)=>sum+1/x,0);s.marketN++;s.marketBrier+=(market-y)**2;
          // One unit per qualifying outcome, fixed 5 percentage point edge over de-vigged odds.
          if(p[i]-market>=.05 && p[i]*o[idx]>1){s.bets++;s.profit+=y?o[idx]-1:-1;}}
      }
    }
    for(let k=start;k<end;k++){const m=valid[k],l=leagues.get(m.league),h=team(l,m.r.HomeTeam),a=team(l,m.r.AwayTeam);l.n++;l.hg+=m.hg;l.ag+=m.ag;h.n++;h.scored+=m.hg;h.conceded+=m.ag;a.n++;a.scored+=m.ag;a.conceded+=m.hg;}
    start=end;
  }
  return {valid:valid.length,skipped,evaluated,markets};
}
const api={parseCSV,dateKey,probabilities,backtest};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.Research=api;
})(typeof globalThis!=='undefined'?globalThis:this);
