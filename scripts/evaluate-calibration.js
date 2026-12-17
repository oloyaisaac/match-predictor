'use strict';
// Offline evaluation only: this script never enables or changes live calibration.
const fs = require('node:fs');
const P = require('../predictions.js');
const MARKETS = ['over25', 'btts'];
function timestamp(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) throw Error(`${label} must be a UTC timestamp`);
  const n = Date.parse(value); if (!Number.isFinite(n)) throw Error(`Invalid ${label}`); return n;
}
function evaluate(rows) {
  if (!Array.isArray(rows)) throw Error('Expected a JSON array.');
  const seen = new Set();
  const cases = rows.map((r, i) => {
    if (!r || typeof r.fixtureId !== 'string' || !r.fixtureId.trim() || seen.has(r.fixtureId)) throw Error(`Missing or duplicate fixtureId at row ${i + 1}`);
    seen.add(r.fixtureId);
    if (typeof r.resultSource !== 'string' || !r.resultSource.trim()) throw Error(`Missing verified result source for ${r.fixtureId}`);
    const forecast = timestamp(r.forecastAt,'forecastAt'), kickoff = timestamp(r.kickoffAt,'kickoffAt'), verified = timestamp(r.verifiedAt,'verifiedAt');
    if (forecast >= kickoff || verified <= kickoff) throw Error(`Invalid chronology for ${r.fixtureId}`);
    if (![r.homeScore,r.awayScore].every(n=>Number.isInteger(n)&&n>=0&&n<=99)) throw Error(`Invalid score for ${r.fixtureId}`);
    for(const key of MARKETS) if(typeof r.rawProbabilities?.[key]!=='number'||!Number.isFinite(r.rawProbabilities[key])||r.rawProbabilities[key]<0||r.rawProbabilities[key]>1) throw Error(`Invalid raw ${key} for ${r.fixtureId}`);
    return {...r, forecast, kickoff, verified};
  }).sort((a,b)=>a.forecast-b.forecast);
  const totals=Object.fromEntries(MARKETS.map(k=>[k,{n:0,rawBrier:0,calibratedBrier:0}]));
  for (const current of cases) {
    // Only results independently verified before this forecast was made can be learned.
    const history=cases.filter(r=>r.verified<current.forecast).map(r=>({homeScore:r.homeScore,awayScore:r.awayScore,probabilities:{over25:r.rawProbabilities.over25*100,btts:r.rawProbabilities.btts*100}}));
    const calibration=P.fitCalibration(history);
    const corrected=P.calibrated(current.rawProbabilities,calibration);
    for(const key of MARKETS){const hit=P.settles(key,current.homeScore,current.awayScore)?1:0,t=totals[key];t.n++;t.rawBrier+=(current.rawProbabilities[key]-hit)**2;t.calibratedBrier+=(corrected[key]-hit)**2;}
  }
  for(const t of Object.values(totals)) if(t.n){t.rawBrier/=t.n;t.calibratedBrier/=t.n;}
  return { fixtures:cases.length, note:'Offline only: provenance requires human verification; calibration remains disabled.', markets:totals };
}
if(require.main===module){try{if(!process.argv[2])throw Error('Usage: node scripts/evaluate-calibration.js verified-fixtures.json');console.log(JSON.stringify(evaluate(JSON.parse(fs.readFileSync(process.argv[2],'utf8'))),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={evaluate};
