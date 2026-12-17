'use strict';
// Trusted-operator, prospective collection. This file is NOT a source of verified facts:
// the operator must check fixtures and final scores independently and protect the ledger.
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const Predictor = require('../predictor.js');
const { evaluate } = require('./evaluate-calibration.js');

function text(x, label) {
  if (typeof x !== 'string' || !x.trim() || x.length > 500) throw Error(`${label} is required (maximum 500 characters)`);
  return x.trim();
}
function utc(x) {
  if (typeof x !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(x)) throw Error('kickoffAt must be a UTC timestamp');
  const n = Date.parse(x); if (!Number.isFinite(n) || new Date(n).toISOString().replace('.000Z','Z') !== x.replace('.000Z','Z')) throw Error('Invalid kickoffAt');
  return n;
}
function read(file) {
  if (!fs.existsSync(file)) return [];
  const contents=fs.readFileSync(file,'utf8');
  return contents.split('\n').filter(Boolean).map((line,i)=>{try{return JSON.parse(line)}catch{throw Error(`Invalid ledger line ${i+1}`)}});
}
function append(file, make) {
  // A cooperative lock prevents two local operators from interleaving duplicate records.
  // Back up the ledger; a crashed process can leave a stale .lock that needs manual review.
  let lock,fd;
  try {
    lock=fs.openSync(file+'.lock','wx',0o600);
    const event=make(read(file));
    fd=fs.openSync(file,'a',0o600); fs.writeSync(fd,JSON.stringify(event)+'\n'); fs.fsyncSync(fd);
    return event;
  } finally { if(fd!==undefined)fs.closeSync(fd);if(lock!==undefined){fs.closeSync(lock);fs.unlinkSync(file+'.lock');} }
}
function forecast(file, input, now = Date.now()) {
  return append(file, events=>{
    const fixtureId=text(input.fixtureId,'fixtureId'), kickoff=utc(input.kickoffAt);
    if(kickoff<=now)throw Error('Kickoff must be in the future');
    if(events.some(e=>e.fixtureId===fixtureId))throw Error('Fixture already exists in ledger');
    const model=Predictor.compute(input.inputs);if(model.error)throw Error(model.error);
    const modelSha256=crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../predictor.js'))).digest('hex');
    return {type:'forecast',fixtureId,homeTeam:text(input.homeTeam,'homeTeam'),awayTeam:text(input.awayTeam,'awayTeam'),fixtureSource:text(input.fixtureSource,'fixtureSource'),forecastAt:new Date(now).toISOString(),kickoffAt:new Date(kickoff).toISOString(),modelSha256,inputs:input.inputs,rawProbabilities:model.probabilities};
  });
}
function result(file, input, now = Date.now()) {
  return append(file, events=>{
    const fixtureId=text(input.fixtureId,'fixtureId'),f=events.find(e=>e.type==='forecast'&&e.fixtureId===fixtureId);
    if(!f)throw Error('No prospective forecast for fixture');
    if(events.some(e=>e.type==='result'&&e.fixtureId===fixtureId))throw Error('Result already recorded');
    if(now<=utc(f.kickoffAt))throw Error('Cannot verify a result before kickoff');
    if(![input.homeScore,input.awayScore].every(x=>Number.isInteger(x)&&x>=0&&x<=99))throw Error('Scores must be integers from 0 to 99');
    return {type:'result',fixtureId,homeScore:input.homeScore,awayScore:input.awayScore,resultSource:text(input.resultSource,'resultSource'),verifiedAt:new Date(now).toISOString()};
  });
}
function exportRows(file) {
  const events=read(file), results=new Map();
  for(const e of events.filter(x=>x.type==='result')){if(results.has(e.fixtureId))throw Error('Duplicate result in ledger');results.set(e.fixtureId,e);}
  const rows=events.filter(x=>x.type==='forecast'&&results.has(x.fixtureId)).map(f=>({...f,...results.get(f.fixtureId)}));
  evaluate(rows); // Reject invalid chronology, probabilities, duplicates and missing source.
  return rows;
}
if(require.main===module){
  try {
    const [command,file,request]=process.argv.slice(2);
    if(!file||!['forecast','result','export'].includes(command)||(command!=='export'&&!request))throw Error('Usage: node scripts/calibration-ledger.js forecast|result LEDGER REQUEST.json; or export LEDGER');
    const value=command==='export'?exportRows(file):(command==='forecast'?forecast:result)(file,JSON.parse(fs.readFileSync(request,'utf8')));
    console.log(JSON.stringify(value,null,2));
  } catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={forecast,result,exportRows};
