import {reportText} from './exam-report.mjs';
function renderSources(records){const box=$('sources');box.replaceChildren();for(const r of records){const p=document.createElement('p');p.textContent=r.question+' — '+r.status+(r.reason?'：'+r.reason:'');box.append(p);for(const source of r.sources){const a=document.createElement('a');a.textContent=source.title;a.href=source.url;a.target='_blank';a.rel='noopener noreferrer';box.append(a,document.createElement('br'));}}}
const modelPanel=globalThis.modelPanel;
let starting=false;
const $=id=>document.getElementById(id);let tabId=null,examKey=null,lastReport=null;
const send=async(type,data={})=>{const r=await chrome.runtime.sendMessage({type,tabId,...data});if(!r?.ok)throw Error(r?.error||'扩展通信失败');return r.value;};
async function connect(){await chrome.scripting.executeScript({target:{tabId},files:['text-answer.js','ocr-content.js','exam-dom.js','exam-mark.js','exam-content.js']});const r=await chrome.tabs.sendMessage(tabId,{type:'examContext'});if(!r?.ok)throw Error(r?.error||'无法识别考试');examKey=r.value;}
async function state(){if(!tabId)return;const s=await send('status');$('status').textContent=s.status||'未开始';$('start').disabled=starting||!!s.enabled;$('stop').disabled=!s.enabled;$('preview').disabled=!!s.enabled;modelPanel.lock(starting||!!s.enabled);modelPanel.syncRun(s);renderSources(s.searchHistory||[]);$('notification-error').textContent=s.notificationError||'';if(examKey){lastReport=await send('examGetReport',{examKey});$('report').textContent=reportText(lastReport);$('download').disabled=!lastReport;renderSummary();}}
async function init(){
 await modelPanel.init();
 const [t]=await chrome.tabs.query({active:true,currentWindow:true});tabId=t?.id;lastReport=await send('examGetReport');$('report').textContent=reportText(lastReport);$('download').disabled=!lastReport;renderSummary();
 if(!/^https?:\/\/([a-z0-9-]+\.)*chaoxing\.com\/exam-ans\/mooc2\/exam\/preview(?:[?#]|$)/i.test(t?.url||''))throw Error('当前不是整卷预览；下方仍可查看、导出最近报告。开始答题需返回考试整卷预览。');tabId=t.id;
 await connect();await state();setInterval(()=>state().catch(e=>$('error').textContent=e.message),1500);
}
$('preview').onclick=async()=>{try{$('error').textContent='';await connect();const r=await chrome.tabs.sendMessage(tabId,{type:'examPreview'});if(!r?.ok)throw Error(r?.error||'识题失败');$('result').hidden=false;$('result').textContent=`共 ${r.value.count} 题；已有答案 ${r.value.answered} 题\n`+r.value.questions.slice(0,3).map(q=>q.question+'\n'+q.options.map(o=>o.letter+'. '+o.text).join('\n')).join('\n\n');}catch(e){$('error').textContent=e.message;}};
$('start').onclick=async()=>{
  if(starting)return;
  starting=true;
  $('start').disabled=true;
  modelPanel.lock(true);
  try {
    $('error').textContent='';
    const settings=modelPanel.selection();
    await modelPanel.authorize(settings);
    await connect();
    await modelPanel.save(settings);
    await send('start',{examKey,apiKey:settings.key,engine:settings.engine,vision:settings.vision,searchMode:$('search-mode').value,mode:'quiz',autoSubmit:false,useOcr:true,quizLimit:100});
    try {
      const r=await chrome.tabs.sendMessage(tabId,{type:'examStart',vision:settings.vision,limit:Number($('limit').value)});
      if(!r?.ok)throw Error(r?.error||'页面未启动');
    } catch(e){await send('stop');throw e;}
    modelPanel.syncRun({enabled:true,engine:settings.engine,vision:settings.vision});
    $('model-settings').open=false;
  } catch(e){$('error').textContent=e.message;}
  finally {starting=false;await state().catch(e=>$('error').textContent=e.message);}
};
$('stop').onclick=async()=>{try{await send('stop');await chrome.tabs.sendMessage(tabId,{type:'stop'}).catch(()=>{});await state();}catch(e){$('error').textContent=e.message;}};
$('test-notification').onclick=async()=>{try{await send('testNotification');$('test-status').textContent='测试通知已发送。若未看到，请检查浏览器和 Windows 通知设置。';}catch(e){$('test-status').textContent=e.message;}};
$('download').onclick=()=>{if(!lastReport)return;const url=URL.createObjectURL(new Blob([reportText(lastReport)],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='考试辅助核对报告.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
init().catch(e=>{$('status').textContent='尚不可运行';$('error').textContent=e.message;$('start').disabled=true;$('preview').disabled=true;});

function renderSummary(){const items=lastReport?.items||[];const uncertain=items.filter(i=>i.uncertain);$('review-summary').textContent=items.length ? `已记录 ${items.length} 题 · 待核对 ${uncertain.length} 题 · 不自动交卷` : '不确定题会标记，最终交卷由你操作。';}
