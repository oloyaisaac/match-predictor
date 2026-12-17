const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const ledger=require('../scripts/calibration-ledger.js'),P=require('../predictor.js');
const inputs={h_xg:1.48,h_xgot:1.46,h_xa:1.03,h_gp:0.85,h_dw:51,a_xg:2.16,a_xgot:2.16,a_xa:1.53,a_gp:2.17,a_dw:45.2,lg_xg:1.35,lg_xgot:1.3,lg_xa:1.1,lg_gp:1,lg_dw:50,lg_n:6};
test('prospective ledger records model and provenance before kickoff; results require a separate later step',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'ledger.jsonl');
 const now=Date.UTC(2026,0,1),f={fixtureId:'league:fixture-1',homeTeam:'A',awayTeam:'B',fixtureSource:'official fixture',kickoffAt:'2026-01-02T00:00:00.000Z',inputs};
 const saved=ledger.forecast(file,f,now);assert.deepEqual(saved.rawProbabilities,P.compute(inputs).probabilities);assert.match(saved.modelSha256,/^[0-9a-f]{64}$/);
 assert.throws(()=>ledger.forecast(file,f,now),/already exists/);
 const result={fixtureId:f.fixtureId,homeScore:1,awayScore:2,resultSource:'official final result'};
 assert.throws(()=>ledger.result(file,result,now),/before kickoff/);
 assert.deepEqual(ledger.exportRows(file),[]);
 ledger.result(file,result,Date.UTC(2026,0,3));assert.throws(()=>ledger.result(file,result,Date.UTC(2026,0,3)),/already recorded/);
 const exported=ledger.exportRows(file);assert.equal(exported.length,1);assert.equal(exported[0].resultSource,result.resultSource);
 assert.throws(()=>ledger.forecast(file,{...f,fixtureId:'another'},Date.UTC(2026,0,3)),/future/);
});
