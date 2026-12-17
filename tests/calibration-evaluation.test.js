const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evaluate}=require('../scripts/evaluate-calibration.js');
function fixture(i){const day=new Date(Date.UTC(2020,0,i+1));const iso=d=>new Date(day.getTime()+d*3600000).toISOString();return {fixtureId:`fixture-${i}`,forecastAt:iso(0),kickoffAt:iso(1),verifiedAt:iso(4),resultSource:'curated test source',homeScore:0,awayScore:0,rawProbabilities:{over25:.8,btts:.8}};}
test('walk-forward applies only earlier verified results and reports held-out Brier',()=>{
 const rows=Array.from({length:40},(_,i)=>fixture(i));
 const result=evaluate(rows);assert.equal(result.fixtures,40);assert.ok(result.markets.over25.calibratedBrier<result.markets.over25.rawBrier);
 // If all results are verified only after all forecasts, nothing can be learned.
 const late=rows.map(x=>({...x,verifiedAt:'2030-01-01T00:00:00.000Z'}));
 assert.ok(Math.abs(evaluate(late).markets.over25.calibratedBrier-evaluate(late).markets.over25.rawBrier)<1e-12);
});
test('rejects duplicate fixtures, missing provenance and post-kickoff forecasts',()=>{
 const a=fixture(1);assert.throws(()=>evaluate([a,a]),/duplicate/);
 assert.throws(()=>evaluate([{...a,resultSource:''}]),/source/);
 assert.throws(()=>evaluate([{...a,forecastAt:a.kickoffAt}]),/chronology/);
});
