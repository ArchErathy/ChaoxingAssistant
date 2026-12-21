// Optional Playwright integration test. All pages, media, timers and AI replies are local fixtures.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function test(browser, scenario) {
  const page = await browser.newPage();
  try {
    const navigation = scenario.startsWith('nav');
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const target = url.searchParams.get('knowledgeid') === '2';
      const task = '<div class="videoContainer"><video width="240" height="100" id="video_html5_api"></video></div>';
      const done = '<div class="videoContainer ans-job-finished">完成</div>';
      const html = url.pathname === '/knowledge/cards'
        ? '<div id="pageDiv">'+(navigation || target ? done : task + task)+'</div>'
        : '<div id="coursetree"><ul><li><div id="cur1"><span class="posCatalog_name" onclick="">1</span></div>'+
          (navigation ? '<div id="cur2"><span class="posCatalog_name" onclick="">2</span></div>' : '')+
          '</li></ul></div><li id="dct1" class="active">视频</li>'+
          '<iframe width="550" height="255" src="/knowledge/cards?knowledgeid=1&num=0"></iframe>';
      return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
    });
    await page.goto('https://course.invalid/mycourse/studentstudy');
    await page.evaluate(scenario => {
      const frame = document.querySelector('iframe');
      const stats = window.stats = {requests:[],log:[],clicks:0,moves:0,resumes:0};
      // Shorten the simulated network timeout and polling intervals.
      const timer = window.setTimeout.bind(window);
      window.setTimeout = (fn,ms) => timer(fn,ms >= 900 ? 20 : 1);
      let broken = true, playing = false, time = 0;
      const videos = frame.contentDocument.querySelectorAll('video');
      const modal = document.createElement('div');
      modal.setAttribute('role','dialog');
      modal.innerHTML = (scenario === 'manual' ? '任务点未完成' : '网络错误')+'<button type="button">重试</button>';
      const next = document.querySelector('#cur2 span');
      if (next) next.onclick=()=>{stats.moves++;document.body.append(modal);};
      else {
        document.body.append(modal);
        Object.defineProperty(videos[0],'ended',{get:()=>true});
        Object.defineProperties(videos[1],{
          error:{get:()=>broken ? {code:2} : null},readyState:{get:()=>4},
          currentTime:{get:()=>playing ? ++time : 0},
          paused:{get:()=>!playing}, ended:{get:()=>time>=9},
          play:{value:async()=>{if(!broken){stats.resumes++;playing=true;}}}
        });
      }
      modal.querySelector('button').onclick=()=>{
        stats.clicks++;
        if (scenario==='unchanged') return;
        broken=false;
        modal.remove();
        if(next) frame.src='/knowledge/cards?knowledgeid='+(scenario==='navWrong'?3:2)+'&num=0';
      };
      window.chrome={runtime:{
        onMessage:{addListener(fn){window.handle=fn;}},
        sendMessage:async msg=>{
          if(msg.type==='report') stats.log.push(msg.status);
          if(msg.type==='runError') stats.error=msg.reason;
          if(msg.type==='finish') stats.finished=true;
          if(msg.type==='diagnosePage'){
            stats.requests.push(msg.actions);
            if(scenario==='stop'){window.handle({type:'stop'},null,()=>{});stats.stopped=true;}
            if(scenario==='swap' && !broken) videos[1].replaceWith(videos[1].cloneNode());
            if(scenario==='wait' && !broken) return {ok:true,value:{kind:'loading',action:'wait'}};
            return {ok:true,value:broken ? {kind:'network',action:'retry'} : {kind:'player',action:'resume'}};
          }
          return {ok:true,value:{enabled:false}};
        }
      }};
    },scenario);
    for (const file of ['recovery-page.js','content.js'])
      await page.addScriptTag({path:path.join(__dirname,'..',file)});
    await page.evaluate(on=>window.handle({type:'start',mode:'video',runId:'fixture',recovery:on},null,()=>{}),scenario!=='off');
    await page.waitForFunction(()=>stats.finished || stats.stopped,null,{timeout:7500}).catch(async error=>{
      throw Error(error.message+JSON.stringify(await page.evaluate(()=>stats)));
    });
    const s=await page.evaluate(()=>stats);
    const ok=['player','nav'].includes(scenario);
    assert.equal(s.log.some(x=>x.includes('已验证，继续')),ok,JSON.stringify(s));
    if (ok) assert(s.log.at(-1).includes('目录末尾'),JSON.stringify(s));
    else if (scenario!=='stop') assert(s.error,JSON.stringify(s));
    assert.equal(s.moves,navigation ? 1 : 0);
    assert.equal(s.clicks,['manual','stop','off'].includes(scenario)?0:1);
    assert.equal(s.resumes,scenario==='player'?1:0);
    if(scenario==='player'){
      assert.deepEqual(s.requests,[['retry'],['resume']]);
      assert.equal(s.log.filter(x=>x.includes('1/2：准备播放')).length,1);
      assert(s.log.some(x=>x.includes('视频播放中')));
    }
    if(scenario==='wait') assert.equal(s.requests.length,3);
    if(['manual','off'].includes(scenario)) assert.equal(s.requests.length,0);
    if(scenario==='unchanged') assert.equal(s.requests.length,1);
    console.log('PASS',scenario,'requests',s.requests.length);
  } finally {await page.close();}
}
(async()=>{
  const browser=await chromium.launch({channel:process.argv[2] || 'chrome',headless:true});
  try {
    for (const name of ['player','nav','navWrong','manual','stop','swap','wait','unchanged','off']) await test(browser,name);
    const demo=await browser.newPage();
    await demo.goto(require('node:url').pathToFileURL(path.join(__dirname,'..','rehearse.html')).href);
    await demo.selectOption('#scenario','resume');
    await demo.click('#go');
    await demo.waitForFunction(()=>!document.querySelector('#go').disabled,null,{timeout:6500});
    const log=await demo.innerText('#log');
    assert.match(log,/继续模拟视频 2/);
    assert.equal((log.match(/模拟建议/g)||[]).length,2);
    console.log('PASS offline demo');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
