(()=>{
 const $=id=>document.getElementById(id),ai=window.AiAnalyst,run=$('aiRun'),checkBtn=$('aiCheck'),msg=$('aiMessage'),out=$('aiOutput');
 let ready=false,detail=null,busy=false,ticket=0;
 const idle=()=>ready?(detail?'Ready. The AI will review the analysis shown above.':'AI is connected. Run “Analyse match” first, then ask for a review.'):msg.textContent;
 function refresh(){run.disabled=busy||!ready||!detail;checkBtn.disabled=busy||!ready;}
 function fill(list,items){list.replaceChildren();items.forEach(t=>{const li=document.createElement('li');li.textContent=t;list.appendChild(li)});}
 function clearOutput(){out.hidden=true;['aiHeadline','aiSummary','aiMeta'].forEach(id=>{$(id).textContent=''});['aiPoints','aiFlags','aiRisks','aiChecks'].forEach(id=>$(id).replaceChildren());}
 function render(result){
  const a=result.analysis,head=$('aiHeadline'),pill=document.createElement('span');
  head.textContent=a.headline;pill.className='pill '+a.data_quality;pill.textContent=ai.QUALITY_LABEL[a.data_quality]||a.data_quality;head.appendChild(pill);
  $('aiSummary').textContent=a.summary;fill($('aiPoints'),a.key_points);fill($('aiRisks'),a.risks);fill($('aiChecks'),a.checks);
  fill($('aiFlags'),a.flag_review.map(f=>`${f.outcome} — ${ai.VERDICT_LABEL[f.verdict]||f.verdict}: ${f.reason}`));$('aiFlagsBlock').hidden=!a.flag_review.length;
  const skipped=ai.describeAttempts(result.skipped);
  $('aiMeta').textContent=`Written by Google Gemini (${result.model}) from the numbers above only. It did not change the model’s probabilities.${skipped?' Models skipped first — '+skipped+'.':''}`;
  out.hidden=false;
 }
 document.addEventListener('strategy:analysed',e=>{ticket++;detail=e.detail;clearOutput();if(!busy)msg.textContent=idle();refresh();});
 document.addEventListener('strategy:cleared',()=>{ticket++;detail=null;clearOutput();if(ready&&!busy)msg.textContent=idle();refresh();});
 run.addEventListener('click',async()=>{
  if(!detail||busy)return;const mine=++ticket;busy=true;refresh();clearOutput();msg.textContent='Asking the AI to review the numbers… this can take up to a minute.';
  try{const result=await ai.analyse(detail);if(mine!==ticket){msg.textContent=idle();return;}render(result);msg.textContent='AI review complete. Read it alongside the numbers, not instead of them.';}
  catch(err){if(mine!==ticket){msg.textContent=idle();return;}const tried=ai.describeAttempts(err.attempts);msg.textContent=`AI review failed: ${err.message}${tried?' Tried — '+tried+'.':''}`;if(err.code==='not_configured'){ready=false;}}
  finally{busy=false;refresh();}
 });
 checkBtn.addEventListener('click',async()=>{
  if(busy)return;busy=true;refresh();msg.textContent='Asking Google which models this API key can use…';
  try{const r=await ai.check(),c=r.check;if(!c){msg.textContent=r.message||'The AI service is not configured.';return;}
   const rows=c.models.map(m=>`${m.model}: ${m.available?'available':'not available'+(m.detail?' ('+m.detail+')':'')}`).join(' · ');
   msg.textContent=`${c.key_accepted?'API key accepted.':'API key was not accepted.'} ${rows}. Models are tried in this order.`;}
  catch(err){msg.textContent=`Connection test failed: ${err.message}`;}
  finally{busy=false;refresh();}
 });
 (async()=>{try{const s=await ai.status();ready=Boolean(s.configured);msg.textContent=ready?idle():(s.message||'AI analysis is not switched on yet.');}
  catch(err){ready=false;msg.textContent=`AI second opinion unavailable: ${err.message} Everything else on this page still works.`;}
  refresh();})();
})();
