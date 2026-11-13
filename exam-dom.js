(function(root){
'use strict';
const clean=x=>String(x||'').replace(/\s+/g,' ').trim();
function extract(doc=document){
 const cards=[...doc.querySelectorAll('[id^="sigleQuestionDiv_"]')];
 if(!cards.length)throw Error('请先打开整卷预览');
 const ids=new Set();
 return cards.map((card,index)=>{
  const id=card.getAttribute('data'),heading=card.querySelector('h3.mark_name'),titleElement=heading?.querySelector('div');
  const detectedType=clean(heading?.textContent).match(/(单选题|多选题|判断题|简答题|简述题|问答题)/)?.[1];
  const type=['简述题','问答题'].includes(detectedType)?'简答题':detectedType;
  const question=clean(titleElement?.textContent);
  if(!id||ids.has(id)||!type||!question||question.length>500)throw Error(`第 ${index+1} 题结构或题型未适配`);
  ids.add(id);
  if(card.querySelector('.mark_name img,.answer_p img'))throw Error(`第 ${index+1} 题含图片，需人工处理`);
  if(type==='简答题'){
   const textField=root.ChaoxingTextAnswer?.find(card);
   if(!textField)throw Error(`第 ${index+1} 题简答编辑器未就绪或结构未适配`);
   return {id,number:index+1,type,question,options:[],card,titleElement,textField};
  }
  const options=[...card.querySelectorAll('.stem_answer .answerBg')].map(element=>{
   const label=element.querySelector('span[qid][data]'),textElement=element.querySelector('.answer_p');
   return {letter:clean(label?.textContent),text:clean(textElement?.textContent),code:label?.getAttribute('data'),element,label,textElement};
  });
  if(options.length<2||options.length>8||new Set(options.map(o=>o.letter)).size!==options.length||options.some(o=>!o.code||!o.text||!/^[A-H]$/.test(o.letter)))throw Error(`第 ${index+1} 题选项结构异常`);
  return {id,number:index+1,type,question,options,card,titleElement};
 });
}
function selected(o){return o.label.classList.contains('check_answer')||o.label.classList.contains('check_answer_dx');}
function payload(q,i){return {id:i+1,type:q.type,question:q.question,options:q.options.map(o=>({letter:o.letter,text:o.text}))};}
function answered(q){return q.type==='简答题'?!!root.ChaoxingTextAnswer.value(q.textField):q.options.some(selected);}
root.ChaoxingExamDOM={extract,selected,payload,answered};
})(globalThis);
