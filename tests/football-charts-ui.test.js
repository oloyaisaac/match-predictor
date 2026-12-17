const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const FC = require('../football-charts.js');

function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
function harness(){
 const elements={};
 function element(){return {value:'',hidden:false,disabled:false,children:[],listeners:{},addEventListener(type,fn){this.listeners[type]=fn},appendChild(o){this.children.push(o);if(this.children.length===1)this.value=o.value},replaceChildren(){this.children=[];this.value=''},get selectedOptions(){return this.children.filter(o=>o.value===this.value)},scrollIntoView(){}}}
 const document={getElementById(id){return elements[id] ||= element()},createElement(){return element()}};
 const requests=[];
 const fc={...FC,request(action,params){const d=deferred();requests.push({action,params,...d});return d.promise}};
 vm.runInNewContext(fs.readFileSync('football-charts-ui.js','utf8'),{document,window:{FootballCharts:fc},Date,Number,String});
 return {elements,requests};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('selection changes clear fixtures and discard stale fixtures and results',async()=>{
 const {elements:e,requests:r}=harness();
 r[0].resolve([{league:'a',name:'A',seasons:['2026','2025']},{league:'b',name:'B',seasons:['2026']}]);await tick();
 e.fcLoad.listeners.click();const old=r.at(-1);e.fcLeague.value='b';e.fcLeague.listeners.change();
 old.resolve([{home:'Old',away:'Match'}]);await tick();assert.equal(e.fcFixture.children.length,0);assert.equal(e.fcFill.disabled,true);
 e.fcLoad.listeners.click();r.at(-1).resolve([{home:'New',away:'Match'}]);await tick();assert.equal(e.fcFill.disabled,false);
 e.fcFill.listeners.click();const results=r.at(-1);e.fcSeason.listeners.change();
 results.resolve([{home:'New',away:'Match',score:'2-1'}]);await tick();
 assert.equal(e.fcFixture.children.length,0);assert.equal(e.fcFill.disabled,true);assert.equal(e.homeName,undefined);
});
