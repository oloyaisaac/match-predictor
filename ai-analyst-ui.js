(()=>{
 const $=id=>document.getElementById(id),ai=window.AiAnalyst,run=$('aiRun'),checkBtn=$('aiCheck'),msg=$('aiMessage'),out=$('aiOutput');
 let ready=false,detail=null,busy=false,ticket=0;
 const idle=()=>ready?(detail?'Ready. The AI will study the raw data and the model’s analysis, then give its own view.':'AI is connected. Run “Analyse match” first, then ask for its opinion.'):msg.textContent;
 const pct=n=>n.toFixed(1)+'%',signed=n=>(n>0?'+':'')+n.toFixed(1)+' pp';
 function refresh(){run.disabled=busy||!ready||!detail;checkBtn.disabled=busy||!ready;}
 function fill(list,items){list.replaceChildren();items.forEach(t=>{const li=document.createElement('li');li.textContent=t;list.appendChild(li)});}
 function pill(kind,label){const s=document.createElement('span');s.className='pill '+kind;s.textContent=label;return s;}
 function clearOutput(){out.hidden=true;['aiPick','aiPickReason','aiPickCompare','aiPickRisk','aiHeadline','aiSummary','aiModelView','aiGoals','aiAgreement','aiValue','aiMeta'].forEach(id=>{$(id).textContent=''});['aiRows','aiPoints','aiRisks','aiChecks'].forEach(id=>$(id).replaceChildren());}
 function render(result){
  const a=result.analysis,c=result.comparison,head=$('aiHeadline'),rows=$('aiRows');
  $('aiPick').textContent=a.main_prediction.label;$('aiPickReason').textContent=a.main_prediction.reason;$('aiPickCompare').textContent=ai.predictionSummary(c);
  const risk=c.main_prediction.risk_flags&&c.main_prediction.risk_flags.length?c.main_prediction.risk_flags:[];
  $('aiPickRisk').textContent=risk.length?'Research flags: '+risk.join(', ')+'. This is a research lead, not a low-risk pick. Verify team news, form and the current price before considering it.':'';
  $('aiPickBox').style.borderColor=risk.length?'#d29922':'#2ea043';
  head.textContent=a.headline;head.appendChild(pill(a.confidence,ai.CONFIDENCE_LABEL[a.confidence]||a.confidence));head.appendChild(pill(a.data_quality,ai.QUALITY_LABEL[a.data_quality]||a.data_quality));
  $('aiSummary').textContent=a.opinion;$('aiModelView').textContent=a.model_view;rows.replaceChildren();
  c.outcomes.forEach(o=>{const tr=document.createElement('tr'),priced=o.market_pct!==null;
   [o.outcome,pct(o.ai_pct),pct(o.model_pct),signed(o.difference_pp),priced?pct(o.market_pct):'—',priced?signed(o.ai_edge_pp):'—',priced?(o.ai_flag?'Model ≥5 pts above market':'No flag'):'No odds'].forEach((v,k)=>{const td=document.createElement('td');td.textContent=v;if(k===1)td.style.fontWeight='700';if(k===3&&Math.abs(o.difference_pp)>=5)td.className='gap-big';tr.appendChild(td)});rows.appendChild(tr)});
  const g=c.expected_goals;$('aiGoals').textContent=`Expected goals — AI: home ${g.ai.home.toFixed(2)} · away ${g.ai.away.toFixed(2)}. Model: home ${g.model.home.toFixed(2)} · away ${g.model.away.toFixed(2)}.`;
  $('aiAgreement').textContent=ai.agreement(c);$('aiValue').textContent=ai.valueSummary(c);
  fill($('aiPoints'),a.reasoning);fill($('aiRisks'),a.risks);fill($('aiChecks'),a.checks);
  const skipped=ai.describeAttempts(result.skipped);
  $('aiMeta').textContent=`Opinion by Google Gemini (${result.model}), formed from the raw data and the model’s analysis on this page. The comparison lines are calculated by this page, not written by the AI.${skipped?' Earlier attempts — '+skipped+'.':''}`;
  out.hidden=false;
 }
 document.addEventListener('strategy:analysed',e=>{ticket++;detail=e.detail;clearOutput();if(!busy)msg.textContent=idle();refresh();});
 document.addEventListener('strategy:cleared',()=>{ticket++;detail=null;clearOutput();if(ready&&!busy)msg.textContent=idle();refresh();});
 run.addEventListener('click',async()=>{
  if(!detail||busy)return;const mine=++ticket;busy=true;refresh();clearOutput();msg.textContent='The AI is forming its own opinion… this can take a minute or two.';
  try{const result=await ai.analyse(detail,undefined,event=>{if(mine===ticket)msg.textContent=`Attempt with API key ${event.from} failed. Trying API key ${event.to} now…`;});if(mine!==ticket){msg.textContent=idle();return;}render(result);msg.textContent='The AI’s opinion is ready. It is one view to weigh against the model, not a replacement for it.';}
  catch(err){if(mine!==ticket){msg.textContent=idle();return;}const tried=ai.describeAttempts(err.attempts);msg.textContent=`The AI could not give an opinion: ${err.message}${tried?' Tried — '+tried+'.':''}`;if(err.code==='not_configured'){ready=false;}}
  finally{busy=false;refresh();}
 });
 checkBtn.addEventListener('click',async()=>{
  if(busy)return;busy=true;refresh();msg.textContent='Asking Google which models the API key can use…';
  try{const r=await ai.check(),c=r.check;if(!c){msg.textContent=r.message||'The AI service is not configured.';return;}
   const rows=c.models.map(m=>`${m.model}: ${m.available?'available':'not available'+(m.detail?' ('+m.detail+')':'')}`).join(' · ');
   const ks=Array.isArray(c.keys)?c.keys:[],bad=ks.filter(k=>!k.accepted).map(k=>'key '+k.key);
   const keyLine=ks.length>1?`${ks.length-bad.length} of ${ks.length} API keys accepted${bad.length?' (not accepted: '+bad.join(', ')+')':''}.`:(c.key_accepted?'API key accepted.':'API key was not accepted.');
   msg.textContent=`${keyLine} ${rows}. Models are tried in this order${ks.length>1?'; the next key is tried if an attempt fails':''}.${r.warning?' '+r.warning:''}`;}
  catch(err){msg.textContent=`Connection test failed: ${err.message}`;}
  finally{busy=false;refresh();}
 });
 (async()=>{try{const s=await ai.status();ready=Boolean(s.configured);msg.textContent=ready?idle():(s.message||'AI analysis is not switched on yet.');}
  catch(err){ready=false;msg.textContent=`AI opinion unavailable: ${err.message} Everything else on this page still works.`;}
  refresh();})();
})();
