const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const chromiumBinary = require('@sparticuz/chromium');
const { createServer } = require('../scripts/dev-server.js');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib'), {execFileSync} = require('node:child_process');

test('in Chromium, changing competition discards a pending fixture response', {timeout: 60000}, async t => {
  const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  // The packaged Chromium includes the NSS libraries required on minimal Linux images.
  const libs=fs.mkdtempSync(path.join(os.tmpdir(),'browser-libs-'));
  const archive=path.join(libs,'libs.tar');
  fs.writeFileSync(archive,zlib.brotliDecompressSync(fs.readFileSync(path.resolve(path.dirname(require.resolve('@sparticuz/chromium')),'../../bin/al2023.tar.br'))));
  execFileSync('tar',['xf',archive,'-C',libs]);
  t.after(()=>fs.rmSync(libs,{recursive:true,force:true}));
  const browser=await chromium.launch({args:chromiumBinary.args, executablePath:await chromiumBinary.executablePath(), headless:true, env:{...process.env,LD_LIBRARY_PATH:path.join(libs,'lib')+':'+(process.env.LD_LIBRARY_PATH||'')}});
  t.after(()=>browser.close());
  const page=await browser.newPage();let release;const gate=new Promise(r=>release=r);let requested;
  const started=new Promise(r=>requested=r);
  await page.route('**/api/football-charts?**',async route=>{
    const url=new URL(route.request().url());
    if(url.searchParams.get('action')==='leagues')return route.fulfill({json:[{league:'a',name:'A',seasons:['2026']},{league:'b',name:'B',seasons:['2026']}]});
    if(url.searchParams.get('action')==='fixtures'){requested();await gate;return route.fulfill({json:[{home:'Old',away:'Fixture'}]});}
    return route.fulfill({json:[]});
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/strategy.html`);
  await page.waitForFunction(()=>!document.querySelector('#fcLeague').disabled);
  await page.locator('#fcLoad').click();await started;
  await page.selectOption('#fcLeague','b');release();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#fcFixture option').count(),0);
  assert.equal(await page.locator('#fcFill').isDisabled(),true);
});

test('in Chromium, changing season discards pending goal-rate data', {timeout:60000}, async t => {
  const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
  const libs=fs.mkdtempSync(path.join(os.tmpdir(),'browser-libs-'));const archive=path.join(libs,'libs.tar');
  fs.writeFileSync(archive,zlib.brotliDecompressSync(fs.readFileSync(path.resolve(path.dirname(require.resolve('@sparticuz/chromium')),'../../bin/al2023.tar.br'))));
  execFileSync('tar',['xf',archive,'-C',libs]);t.after(()=>fs.rmSync(libs,{recursive:true,force:true}));
  const browser=await chromium.launch({args:chromiumBinary.args,executablePath:await chromiumBinary.executablePath(),headless:true,env:{...process.env,LD_LIBRARY_PATH:path.join(libs,'lib')+':'+(process.env.LD_LIBRARY_PATH||'')}});t.after(()=>browser.close());
  const page=await browser.newPage();let release, requested;const gate=new Promise(r=>release=r),started=new Promise(r=>requested=r);
  await page.route('**/api/football-charts?**',async route=>{
    const action=new URL(route.request().url()).searchParams.get('action');
    if(action==='leagues')return route.fulfill({json:[{league:'a',name:'A',seasons:['2026','2025']}]});
    if(action==='fixtures')return route.fulfill({json:[{home:'Old',away:'Fixture'}]});
    requested();await gate;return route.fulfill({json:[{home:'Old',away:'Fixture',score:'8-0'}]});
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/strategy.html`);
  await page.waitForFunction(()=>!document.querySelector('#fcLeague').disabled);
  await page.locator('#fcLoad').click();await page.locator('#fcFill').waitFor({state:'visible'});
  await page.waitForFunction(()=>!document.querySelector('#fcFill').disabled);
  const before=await page.locator('#homeName').inputValue();
  await page.locator('#fcFill').click();await started;
  await page.selectOption('#fcSeason','2025');release();await page.waitForTimeout(200);
  assert.equal(await page.locator('#homeName').inputValue(),before);
  assert.equal(await page.locator('#fcFill').isDisabled(),true);
});
