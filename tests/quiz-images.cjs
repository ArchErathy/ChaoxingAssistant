// Local course and in-memory MV3 worker. No live course, API key or network.
const assert = require('node:assert/strict');
const path = require('node:path');
const {runInNewContext} = require('node:vm');
const {chromium} = require('playwright');
const load = require('../tools/test-background.cjs');
const root = path.resolve(__dirname, '..');
const tab = {id:7, url:'https://mooc1.chaoxing.com/mycourse/studentstudy?courseId=1&clazzid=45&cpi=7&chapterId=123'};
const panel = {url:'chrome-extension://test/popup.html'};
const data = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const store = {}, calls = [], log = [];
let handler, scenario;
const send = (msg, from=panel) => new Promise(resolve => handler(msg,from,resolve));
const content = msg => send(msg,{tab,frameId:0,url:tab.url});
const start = async mode => {
  calls.length = log.length = 0;
  const res = await send({type:'start',mode,vision:true,autoSubmit:false,apiKey:'mock',tabId:tab.id});
  assert.equal(res.ok,true,res.error);
};
const stop = () => send({type:'stop',tabId:tab.id});
const chrome = {
  runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>handler=f}},
  storage:{session:{
    async get(k){return {[k]:structuredClone(store[k])}},
    async set(obj){Object.assign(store,structuredClone(obj));log.push(store.tab_7?.status)},
    async remove(k){delete store[k]}
  }},
  notifications:{onClicked:{addListener(){}},async create(){}},
  tabs:{get:async()=>tab,onRemoved:{addListener(){}}}
};
async function fetchMock(url,options) {
  const parts = JSON.parse(options.body).messages.at(-1).content;
  const ids = JSON.parse(parts[0].text).requiredIds;
  const images = parts.filter(p=>p.image_url);
  calls.push([ids,images.length]);
  assert.ok(images.length<=12 && images.reduce((n,p)=>n+p.image_url.url.length,0)<=8*1024*1024);
  if (scenario==='stop') await stop();
  if (scenario==='failure' && calls.length===2) return {ok:false,status:503,json:async()=>null};
  const answers = ids.map(id=>({id,letters:[id===5?'B':'A']}));
  const result = {answers,uncertainIds:ids.filter(id=>id===5)};
  return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]})};
}
runInNewContext(load(path.join(root,'background.js')),
  {chrome,crypto:require('node:crypto'),console,URL,AbortController,setTimeout,clearTimeout,fetch:fetchMock});

async function run(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(9000);
  await page.exposeFunction('service',content);
  await page.setContent('<div id="stem">【单选题】<span><b style="font-family:font-cxsecret">示例文字</b></span></div>');
  await page.addScriptTag({path:path.join(root,'ocr-content.js')});
  const nested = await page.evaluate(async()=>{
    const stem=document.querySelector('#stem');
    const qs=[{titleElement:stem,options:[]}], payload=[{id:1,question:'示例文字',options:[]}];
    const recognize=()=>{throw Error('unexpected call')};
    const run=()=>__chaoxingLocalOCR.prepare(qs,payload,recognize).then(r=>r.diagnostics.fields,e=>e.message);
    const detected=await run(); // No custom font installed in this synthetic page.
    stem.querySelector('b').hidden=true;
    return [detected,await run()];
  });
  assert.match(nested[0],/字体尚未成功加载/);
  assert.equal(nested[1],0);
  const pic = '<img width="20" height="20" src="'+data+'">';
  const card = '<div class="singleQuesId"><div class="Zy_TItle">【单选题】示例'+pic+'</div>'+
    ['A','B'].map(l=>'<div aria-checked="false" onclick="this.setAttribute(\'aria-checked\',true)"><span>'+l+'</span>'+pic+'</div>').join('')+'</div>';
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',
    body: route.request().url().includes('/knowledge/cards') ?
      '<div class="workContainer">题量: 5'+card.repeat(5)+'<button onclick="window.submitted=true">提交</button></div>' :
      '<div id="coursetree"><ul><li><div id="cur123"><span class="posCatalog_name" onclick="">6.4 测试</span></div></li></ul></div><li id="dct1" class="active">章节测验</li><iframe src="/knowledge/cards?knowledgeid=123&num=0"></iframe>'}));
  for (scenario of ['ok','failure','stop']) {
    await page.goto(tab.url);
    await start('course');
    await page.evaluate(()=>{
      const timer=window.setTimeout.bind(window);
      window.setTimeout=(f,ms)=>timer(f,ms === 500 || ms === 180 ? 10 : ms);
      window.chrome={runtime:{onMessage:{addListener(){}},sendMessage:async m=>{
        const reply=await service(m);
        if(m.type==='answer') window.answer=reply;
        if(m.type==='finish') window.done=true;
        return reply;
      }}};
    });
    for(const f of ['ocr-content.js','content.js']) await page.addScriptTag({path:path.join(root,f)});
    await page.waitForFunction(()=>window.done);
    const result=await page.evaluate(()=>{
      const frame=document.querySelector('iframe').contentWindow;
      return {selected:[...frame.document.querySelectorAll('[aria-checked=true]')].map(el=>el.innerText.trim()),
        submitted:!!frame.submitted,reply:window.answer};
    });
    assert.deepEqual(calls,scenario==='stop'?[[[1,2,3,4],12]]:[[[1,2,3,4],12],[[5],3]],JSON.stringify(log));
    assert.equal(result.submitted,false);
    assert.deepEqual(result.selected,scenario==='ok'?['A','A','A','A','B']:[]);
    assert.equal(store.tab_7.completed,scenario==='ok'?1:0);
    assert.equal(store.tab_7.attempted.length,1);
    assert.ok(!JSON.stringify(store).includes('base64'));
    if(scenario==='ok') {
      assert.deepEqual(result.reply.value.uncertainIds,[5]);
      assert.equal(result.reply.value.autoSubmit,false);
      assert.ok(log.some(s=>s?.includes('2/2 批')));
    } else if(scenario==='failure') assert.match(result.reply.error,/2\/2 批.*503/);
  }
  scenario='ok';
  await start('quiz');
  const questions=[1,2].map(id=>({id,type:'单选题',question:'样例',options:[{letter:'A',text:'a'},{letter:'B',text:'b'}]}));
  const request=images=>content({type:'answer',questions,signature:'bytes',images});
  const huge=data.split('=')[0]+'A'.repeat(4200000);
  assert.match((await request([{id:2,data:huge},{id:2,data:huge}])).error,/第 2 题.*8 MiB/);
  assert.match((await request(Array(13).fill({id:2,data}))).error,/第 2 题.*12 张/);
  assert.equal((await request([...Array(12).fill({id:1,data}),{id:2,data:'bad'}])).ok,false);
  assert.equal(calls.length,0);
  assert.equal(store.tab_7.attempted.length,0);
  const pair=[{id:2,data:huge},{id:1,data:huge}];
  const res=await request(pair);
  assert.equal(res.ok,true,res.error);
  assert.deepEqual(calls,[[[1],1],[[2],1]]);
  assert.equal((await request(pair)).ok,false);
  assert.equal(calls.length,2);
  assert.equal(store.tab_7.completed,1);
  await stop();
  console.log('PASS: 15 images, byte split, original IDs, stop, failure, preflight, no partial writes, one quiz');
}
(async()=>{
  const browser=await chromium.launch({channel:process.argv[2],headless:true});
  try { await run(browser); } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
