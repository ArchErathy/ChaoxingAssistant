// Real popup and content scripts against local fixtures and an in-memory MV3 worker.
const assert = require('node:assert/strict');
const path = require('node:path');
const {runInNewContext} = require('node:vm');
const {chromium} = require('playwright');
const load = require('../tools/test-background.cjs');
const root = path.resolve(__dirname,'..');
const tab = {id:4,url:'https://mooc1.chaoxing.com/mycourse/studentstudy?courseId=1&clazzid=45&cpi=7&chapterId=123'};
const panel = {url:'chrome-extension://test/popup.html'};
const data = new Map();
let handler, page, removed;
const send = (msg,from=panel) => new Promise(resolve=>handler(msg,from,resolve));
const deliver = msg => page.evaluate(m=>new Promise(resolve=>window.handle(m,{},resolve)),msg);
const chrome = {
  runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>handler=f}},
  storage:{session:{
    async get(k){return {[k]:structuredClone(data.get(k))}},
    async set(obj){for(const [k,v] of Object.entries(obj))data.set(k,structuredClone(v))},
    async remove(k){data.delete(k)}
  }},
  notifications:{onClicked:{addListener(){}},async create(){}},
  tabs:{get:async()=>tab,sendMessage:(_,msg)=>deliver(msg),onRemoved:{addListener:f=>removed=f}}
};
const worker = () => runInNewContext(load(path.join(root,'background.js')),
  {chrome,crypto:require('node:crypto'),console,URL,AbortController,setTimeout,clearTimeout});
const content = msg=>send(msg,{tab,frameId:0,url:tab.url});
const status = async()=> (await send({type:'status',tabId:4})).value;
const start = {type:'start',mode:'video',tabId:4};
async function run(browser) {
  worker();
  page = await browser.newPage();
  const ui = await browser.newPage({viewport:{width:350,height:590}});
  const errors=[];
  for(const p of [page,ui]) {
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(5000);
  }
  await page.exposeFunction('service',content);
  await page.route('**/*',r=>{
    const html = r.request().url().includes('/knowledge/cards') ?
      '<div id="pageDiv"><div class="videoContainer ans-job-finished"></div><div class="videoContainer"><video id="video_html5_api"></video></div></div>' :
      '<div id="coursetree"><ul><li><div id="cur123"><span class="posCatalog_name" onclick="">1.2 私有标题</span></div></li></ul></div><li id="dct1" class="active">视频</li><iframe src="/knowledge/cards?knowledgeid=123&num=0"></iframe>';
    return r.fulfill({body:html,contentType:'text/html; charset=utf-8'});
  });
  async function course(fixed) {
    await page.goto(tab.url);
    await page.evaluate(ok=>{
      const timer=window.setTimeout.bind(window);
      window.setTimeout=(f,ms)=>timer(f,Math.min(ms,5));
      window.events=[];
      window.chrome={runtime:{onMessage:{addListener:f=>window.handle=f},sendMessage:m=>{events.push(m);return service(m)}}};
      const v=document.querySelector('iframe').contentDocument.querySelector('video');
      Object.defineProperties(v,{ended:{get:()=>ok},play:{value:async()=>{}},paused:{get:()=>true}});
    },fixed);
    for (const file of ['ocr-content.js','recovery-page.js','content.js'])
      await page.addScriptTag({path:path.join(root,file)});
  }
  await course(false);
  await ui.exposeFunction('background',m=>send(m));
  await ui.exposeFunction('deliver',deliver);
  await ui.route('**/*',r=>r.fulfill({path:path.join(root,path.basename(r.request().url()))}));
  await ui.addInitScript(url=>{
    window.chrome={storage:{local:{async setAccessLevel(){},async get(){return {}},async set(){},async remove(){}}},
      runtime:{sendMessage:m=>background(m)},tabs:{query:async()=>[{id:4,url}],sendMessage:(_,m)=>deliver(m)}};
  },tab.url);
  await ui.goto('https://test.invalid/popup.html');
  await ui.click('#start');
  await page.waitForFunction(()=>events.some(m=>m.type==='finish'));
  const first=await status();
  assert.equal(first.enabled,false);
  assert.equal(first.checkpoint.video,2);
  assert.equal(first.issues.length,1);
  assert(!JSON.stringify(first.issues).includes('私有标题'));
  worker();
  await course(true);
  await ui.reload();
  await ui.click('#issues-title');
  assert.match(await ui.innerText('#issues-list'),/1\.2.*视频 2/);
  assert.equal(await ui.evaluate(()=>document.body.scrollWidth),350);
  await ui.click('#clear-issues');
  await ui.waitForSelector('#issues',{state:'hidden'});
  assert.equal((await status()).checkpoint.id,first.checkpoint.id);
  tab.url=tab.url.replace('cpi=7','cpi=8');
  const resume={...start,resumeId:first.checkpoint.id};
  assert.equal((await send(resume)).ok,false);
  assert.equal((await status()).checkpoint,undefined);
  tab.url=tab.url.replace('cpi=8','cpi=7');
  await page.evaluate(()=>document.querySelector('iframe').src='/knowledge/cards?knowledgeid=999&num=0');
  await ui.click('#resume');
  await ui.waitForFunction(()=>document.querySelector('#resume-error').innerText.includes('小节'));
  assert.equal((await status()).enabled,false);
  await course(true);
  await ui.click('#resume');
  await page.waitForFunction(()=>events.some(m=>m.type==='finish'));
  const log=await page.evaluate(()=>events.filter(m=>m.status).map(m=>m.status));
  assert(log.some(x=>x.includes('断点已核对')),JSON.stringify(log));
  assert(log.some(x=>x.includes('2/2')));
  assert(log.at(-1).includes('目录末尾'));
  assert.equal((await status()).checkpoint,null);
  assert.equal((await send(resume)).ok,false);
  console.log('PASS popup, video 2, refresh, worker restart, clear, identity, wrong unit, completion');
  const point={unit:'123',section:'1.2',kind:'视频',video:2};
  const active=await send(start);
  await content({type:'report',status:'等待视频',point});
  await send({type:'stop',tabId:4});
  const again={...start,resumeId:(await status()).checkpoint.id};
  const pair=await Promise.all([send(again),send(again)]);
  assert.equal(pair.filter(r=>r.ok).length,1);
  await content({type:'finish',cycle:active.value.cycle});
  assert((await status()).enabled);
  await content({type:'finish'});
  for(let i=0;i<22;i++){
    assert((await send(start)).ok);
    await content({type:'runError',point,reason:'OCR 漏读 私有标题 https://test.invalid/'});
  }
  const history=(await status()).issues;
  assert.equal(history.length,20);
  assert(!JSON.stringify(history).includes('私有标题'));
  console.log('PASS manual stop, duplicate resume, stale finish, bounded history, redaction');
  const quiz={...start,mode:'course',apiKey:'fake',quizLimit:30};
  assert((await send(quiz)).ok);
  await page.evaluate(()=>{
    document.querySelector('#dct1').innerText='章节测验';
    document.querySelector('iframe').contentDocument.body.innerHTML='<div class="workContainer">测验</div>';
  });
  await content({type:'report',point:{...point,kind:'章节测验'},status:'等待'});
  Object.assign(data.get('tab_4'),{requestedUnits:['123'],attempted:['123:q'],completed:3});
  await content({type:'runError',reason:'提交后未出现成绩或完成标记'});
  const retry={...quiz,resumeId:(await status()).checkpoint.id,quizLimit:100};
  assert.match((await send(retry)).error,/手动核对/);
  await page.evaluate(()=>document.querySelector('iframe').contentDocument.body.innerText='本次成绩 100 分 我的答案：');
  const resumed=await send(retry);
  assert(resumed.ok,resumed.error);
  assert.equal(resumed.value.completed,3);
  assert.equal(resumed.value.quizLimit,30);
  assert.equal(data.get('tab_4').attempted[0],'123:q');
  assert.equal(resumed.value.apiKey,undefined);
  removed(4);
  assert.equal(data.has('tab_4'),false);
  assert.deepEqual(errors,[]);
  console.log('PASS quiz review, quota and duplicate request protection, tab cleanup');
}
(async()=>{
  const browser=await chromium.launch({channel:process.argv[2]||'msedge',headless:true});
  try {await run(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
