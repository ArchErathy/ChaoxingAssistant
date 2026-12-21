(()=>{
if(globalThis.__examAdapterLoaded)return;globalThis.__examAdapterLoaded=true;
let running=false,stopped=false;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const send=async(type,data={})=>{const r=await chrome.runtime.sendMessage({type,...data});if(!r?.ok)throw Error(r?.error||'扩展连接失败');return r.value;};
const {extract,selected,payload,answered,isQuestionText}=ChaoxingExamDOM;
async function preview(){const qs=extract();return {count:qs.length,answered:qs.filter(answered).length,questions:qs.map(payload)};}
async function apply(q,letters){
 if(stopped)throw Error('已停止');
 if(!q.card.isConnected)throw Error('题目页面已变化');
 if(answered(q))return false;
 if(q.type==='简答题')return applyText(q,letters);
 if(!Array.isArray(letters)||!letters.length||letters.some(l=>!q.options.some(o=>o.letter===l))||(q.type!=='多选题'&&letters.length!==1))throw Error(`第 ${q.number} 题答案格式异常`);
 for(const o of q.options){
  if(stopped)throw Error('已停止');
  if(letters.includes(o.letter)&&!selected(o)){o.element.click();
    if(!q.card.classList.contains('_unsavedstate'))throw Error(`第 ${q.number} 题未检测到网站保存过程，已停止`);
    for(let n=0;n<40&&q.card.classList.contains('_unsavedstate');n++){if(stopped)throw Error('已停止');await pause(250);}
    if(q.card.classList.contains('_unsavedstate'))throw Error(`第 ${q.number} 题保存超时`);
    await pause(200);}
 }
 const desired=q.options.filter(o=>letters.includes(o.letter));
 const value=q.card.querySelector('[id="answer'+q.id+'"]')?.value;
 // The website sorts multi-choice internal codes, independently of visible option order.
 const expected=desired.map(o=>o.code).join('');
 const codesMatch=q.type==='多选题'
   ? typeof value==='string' && value.length===expected.length && [...value].sort().join('')===[...expected].sort().join('')
   : value===expected;
 if(q.options.some(o=>selected(o)!==letters.includes(o.letter))||!codesMatch)throw Error(`第 ${q.number} 题选项回读不一致`);
 // Wait for the site's own saving marker to clear; never call submitForm or final-submit APIs.
 for(let i=0;i<40;i++){if(stopped)throw Error('已停止');if(!q.card.classList.contains('_unsavedstate'))return true;await pause(250);}
 throw Error(`第 ${q.number} 题仍显示未保存，请检查网络`);
}
async function applyText(q, text){
 const observer=new MutationObserver(records=>{if(records.some(r=>/(?:^|\s)_unsavedstate(?:\s|$)/.test(r.oldValue||''))||q.card.classList.contains('_unsavedstate'))sawSaving=true;});
 let sawSaving=false;
 observer.observe(q.card,{attributes:true,attributeFilter:['class'],attributeOldValue:true});
 try{
  await ChaoxingTextAnswer.write(q.textField,text,{send,cancelled:()=>stopped});
  for(let i=0;i<100;i++){
   if(stopped)throw Error('已停止');
   if(!q.card.isConnected||!ChaoxingTextAnswer.matches(q.textField,text))throw Error(`第 ${q.number} 题简答答案回读不一致`);
   if(q.card.classList.contains('_unsavedstate'))sawSaving=true;
   if(sawSaving&&!q.card.classList.contains('_unsavedstate'))return true;
   await pause(100);
  }
  throw Error(`第 ${q.number} 题简答未确认网站保存，请检查页面`);
 }finally{observer.disconnect();}
}
async function run(limit=8,vision=false){
 if(running)throw Error('考试辅助已在运行');running=true;stopped=false;
 let written=0;const uncertain=[];
 try{
  const all=extract(),pending=all.filter(q=>!answered(q)).slice(0,limit===100?100:8);
  for(let offset=0;offset<pending.length&&!stopped;offset+=8){
   const qs=pending.slice(offset,offset+8);let input=qs.map(payload);
   const converted=await __chaoxingLocalOCR.prepareBatch(qs,input,png=>send('ocrRecognize',{png}),()=>stopped,{vision});input=converted.payload;
   if(stopped)break;
   const invalidStem = input.findIndex(item => !isQuestionText(item.question));
   if (invalidStem >= 0) throw Error(`第 ${qs[invalidStem].number} 题 OCR 后未得到有效题干`);
   await send('report',{status:`考试辅助：处理 ${offset+1}–${offset+qs.length}/${pending.length}，保留已有答案`});
   let result;
   try {
    result = await send('answer', {questions: input, images:converted.images, signature: 'exam-' + qs.map(q => q.id).join('-'),
     chapterTitle: document.querySelector('.h2_subject')?.textContent || '考试'});
   } catch (error) {
    throw Error(`本批原题号 ${qs.map(q => q.number).join('、')}：${error.message}`);
   }
   if(stopped)break;
   const records=result.answers.map(a=>{const q=qs[a.id-1];if(!q)throw Error('题号映射错误');const evidence=result.evidence?.find(e=>e.id===a.id);return {id:q.id,number:q.number,question:input[a.id-1].question,letters:a.letters,text:a.text,uncertain:result.uncertainIds.includes(a.id),saved:false,mark:'未处理',reason:evidence?.reason||'',sources:evidence?.sources?.map(({title,url})=>({title,url}))||[]};});
   await send('examReportItems',{items:records});
   for(const record of records){
    if(stopped)break;
    const q=qs.find(q=>q.id===record.id);
    if(record.uncertain){uncertain.push(q.number);record.mark=await ChaoxingExamMark.markQuestion(q,()=>stopped);await send('examReportItems',{items:[record]});}
    const didWrite=await apply(q,q.type==='简答题'?record.text:record.letters);if(didWrite)written++;
    record.saved=didWrite;if(!didWrite)record.reason='检测到已有选择，保留原答案，未重新核验保存';await send('examReportItems',{items:[record]});
   }
   await send('report',{status:`已填写 ${written} 题；不确定题：${uncertain.join('、')||'暂无'}；不会交卷`});
  }
  if(!stopped)await send('report',{status:`已填写 ${written} 题；请核对不确定题 ${uncertain.join('、')||'无'} 及网站保存状态，然后手动交卷。`});
 }catch(e){if(!stopped)await send('runError',{reason:e.message}).catch(()=>{});}
 finally{running=false;if(!stopped)await send('finish').catch(()=>{});}
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(m.type==='examContext'){(async()=>{const qs=extract();const data=new TextEncoder().encode(document.querySelector('.h2_subject')?.textContent+'|'+qs.map(q=>q.id).join(','));const hash=await crypto.subtle.digest('SHA-256',data);return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');})().then(value=>reply({ok:true,value}),e=>reply({ok:false,error:e.message}));return true;}
 if(m.type==='examPreview'){preview().then(value=>reply({ok:true,value}),e=>reply({ok:false,error:e.message}));return true;}
 if(m.type==='examStart'){if(running){reply({ok:false,error:'已在运行'});return;}run(m.limit,m.vision===true);reply({ok:true});}
 if(m.type==='stop'){stopped=true;reply({ok:true});}
});
})();
