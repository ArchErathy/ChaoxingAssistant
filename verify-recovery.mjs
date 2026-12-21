import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import loadBackground from './tools/test-background.cjs';
import {parseDecision} from './recovery-worker.mjs';

const store=new Map(), events=new Set();
const tab = {id:7,active:true,windowId:3,url:'https://mooc1.chaoxing.com/mycourse/studentstudy?chapterId=123'};
const sender = {url:tab.url,tab,frameId:0};
const panel = {url:'chrome-extension://test/popup.html'};
const event=()=>({addListener:fn=>events.add(fn),removeListener:fn=>events.delete(fn)});
let handler,shots=0,calls=0,masks=0,changeDuringShot=false,pause;
const chrome={
  runtime:{getURL:path=>'chrome-extension://test/'+path,onMessage:{addListener:fn=>handler=fn}},
  storage:{session:{
    async get(k){return {[k]:store.get(k)};},
    async set(o){for(const [k,v] of Object.entries(o))store.set(k,structuredClone(v));},
    async remove(k){store.delete(k);}
  }},
  windows:{async get(){return {focused:true,state:'normal'};},onFocusChanged:event()},
  notifications:{onClicked:event()},
  tabs:{async get(){return tab;},onActivated:event(),onUpdated:event(),onRemoved:event(),
    async captureVisibleTab(id){assert.equal(id,3);shots++; if(changeDuringShot)tab.active=false;return 'data:image/jpeg;base64,YWJj';}}
};
const response=(action,kind='network')=>({finish_reason:'stop',message:{content:JSON.stringify({kind,action})}});
async function request(url,options) {
  if(url.startsWith('data:'))return fetch(url);
  calls++;
  assert.equal(url,'https://api.deepseek.com/chat/completions');
  assert.equal(options.redirect,'error');
  const body=JSON.parse(options.body);
  assert.equal(body.model,'deepseek-flash');
  assert.equal(options.body.includes('chapterId'),false);
  assert.ok(body.messages[1].content[1].image_url.url.startsWith('data:image/jpeg;base64,'));
  if(pause) await pause;
  return {ok:true,json:async()=>({choices:[response('retry')]})};
}
class Surface {
  constructor(w,h){this.width=w;this.height=h;}
  getContext(){return {drawImage(){},scale(){},fillRect(){masks++;}};}
  async convertToBlob(){return new Blob(['example']);}
}
runInNewContext(loadBackground(fileURLToPath(new URL('background.js',import.meta.url))),{
  chrome,fetch:request,console,crypto:{randomUUID},AbortController,setTimeout,clearTimeout,btoa,
  OffscreenCanvas:Surface,createImageBitmap:async()=>({width:1600,height:900,close(){}})
});
const sent=(msg,from=sender)=>new Promise(resolve=>handler(msg,from,resolve));
const start={type:'start',mode:'video',apiKey:'demo-only',recovery:true,tabId:7};
const baseline=events.size;
assert.equal((await sent(start)).ok,false);
assert.equal((await sent({...start,engine:{provider:'qwen'}},panel)).ok,false);
const task=await sent(start,panel);
assert.ok(task.ok && task.value.recovery && task.value.runId && !task.value.apiKey);
const msg={type:'diagnosePage',runId:task.value.runId,cause:'load',actions:['retry'],size:[1600,900],masks:[[20,30,50,50]]};
for(const patch of [{runId:'stale'},{actions:['submit']},{masks:[[0,1,2]]}]) assert.equal((await sent({...msg,...patch})).ok,false);
assert.equal((await sent(msg,{...sender,frameId:2})).ok,false);
assert.equal((await sent(msg,{...sender,url:'https://example.org'})).ok,false);
tab.active=false;
assert.equal((await sent(msg)).ok,false);
assert.equal(shots,0);
tab.active=true;changeDuringShot=true;
assert.equal((await sent(msg)).ok,false);
assert.equal(calls,0);
tab.active=true;changeDuringShot=false;
assert.throws(()=>parseDecision(response('submit'),['retry']));
assert.throws(()=>parseDecision(response('retry'),[]));
assert.throws(()=>parseDecision(response('retry','notice'),['retry']));
assert.throws(()=>parseDecision({finish_reason:'length'},[]));
for(let i=1;i<=10;i++){
  const r=await sent(msg);
  assert.equal(r.value?.action,'retry',r.error);
  assert.equal(r.value.used,i);
}
assert.ok(masks>=10);
assert.equal((await sent(msg)).ok,false);
assert.equal(calls,10);
assert.equal(events.size,baseline);
assert.ok(!JSON.stringify([...store]).includes('data:image'));
const next=await sent(start,panel);
let resume;
pause=new Promise(resolve=>resume=resolve);
const pending=sent({...msg,runId:next.value.runId});
for (let i=0;calls===10 && i<200;i++) await new Promise(resolve=>setTimeout(resolve,2));
assert.equal(calls,11);
await sent({type:'stop',tabId:7},panel);
resume();
assert.equal((await pending).ok,false);
assert.equal(events.size,baseline);
assert.equal(store.get('tab_7').apiKey,'');
console.log('PASS: opt-in, Flash only, sender, screenshot guards, masks, budget, stale/invalid responses, stop, cleanup');
