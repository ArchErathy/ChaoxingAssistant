(function(root){
'use strict';
const clean=x=>String(x||'').replace(/\s+/g,' ').trim();
const typeLabel = /^(?:(?:第\s*)?\d+\s*(?:[.、:]|题)?\s*)?[\[(【]?\s*(单选题|多选题|判断题|简答题|简述题|问答题|single[- ](?:choice|select)|multi(?:ple)?[- ]select|multiple[- ]choice|true\s*(?:or|\/)\s*false|short[- ]answer)(?=\s*(?:[,):\]】]|$))/i;
const questionTypes = new Map([
 ['单选题', '单选题'], ['多选题', '多选题'], ['判断题', '判断题'],
 ['简答题', '简答题'], ['简述题', '简答题'], ['问答题', '简答题'],
 ['single choice', '单选题'], ['single select', '单选题'],
 ['multiple select', '多选题'], ['multi select', '多选题'],
 ['true or false', '判断题'], ['short answer', '简答题']
]);

function isQuestionText(value) {
 const text = clean(value).normalize('NFKC');
 return !!text && text.length <= 500 && /[\p{L}\p{N}]/u.test(text) &&
   !typeLabel.test(text) && !/^(?:标记|已标记|取消标记|(?:un)?flag(?:ged)?)$/i.test(text);
}

function readType(heading, titleElement, card) {
 const titleIndex = Array.from(heading.childNodes).indexOf(titleElement);
 const prefix = Array.from(heading.childNodes).slice(0, titleIndex).map(node => node.textContent).join(' ');
 const label = clean(prefix).normalize('NFKC').match(typeLabel)?.[1];
 if (!label) return;
 const key = label.toLowerCase().replace(/-/g, ' ').replace(/\s*\/\s*/g, ' or ');
 if (key !== 'multiple choice') return questionTypes.get(key);

 const rows = Array.from(card.querySelectorAll('.stem_answer .answerBg'));
 if (rows.length && rows.every(row => row.matches('[role="radio"]') || row.querySelector('input[type="radio"]'))) return '单选题';
 if (rows.length && rows.every(row => row.matches('[role="checkbox"]') || row.querySelector('input[type="checkbox"]'))) return '多选题';
}

function readStem(heading, number) {
 let pictureBlock;
 const candidates = Array.from(heading.querySelectorAll(':scope > div, :scope > p')).flatMap(element => {
  if (!element.getClientRects().length || element.ownerDocument.defaultView.getComputedStyle(element).visibility !== 'visible') return [];
  const question = clean(element.innerText);
  if (!question && !pictureBlock && root.__chaoxingLocalOCR?.pictures?.(element).length) pictureBlock = element;
  return isQuestionText(question) ? [{ question, titleElement: element }] : [];
 });
 // Separate picture paragraphs belong to the same heading. Keep rejecting ambiguous text.
 if (!candidates.length && pictureBlock) return { question: '【题干配图】', titleElement: pictureBlock };
 if (candidates.length !== 1) {
  const reason = candidates.length ? '识别到多个题干区域' : '未识别到实际题干';
  throw Error(`第 ${number} 题${reason}。请核对整卷预览中的题目是否完整显示`);
 }
 return candidates[0];
}

function extract(doc=document){
 const cards=[...doc.querySelectorAll('[id^="sigleQuestionDiv_"]')];
 if(!cards.length)throw Error('请先打开整卷预览');
 const ids=new Set();
 return cards.map((card,index)=>{
  const id=card.getAttribute('data'),heading=card.querySelector('h3.mark_name');
  if(!id||ids.has(id)||!heading)throw Error(`第 ${index+1} 题结构未适配`);
  ids.add(id);
  const {question,titleElement}=readStem(heading,index+1);
  const type=readType(heading,titleElement,card);
  if(!type)throw Error(`第 ${index+1} 题题型未适配或无法确认单选和多选`);
  if(type==='简答题'){
   const textField=root.ChaoxingTextAnswer?.find(card);
   if(!textField)throw Error(`第 ${index+1} 题简答编辑器未就绪或结构未适配`);
   return {id,number:index+1,type,question,options:[],card,titleElement,imageRoot:heading,textField};
  }
  const options=[...card.querySelectorAll('.stem_answer .answerBg')].map(element=>{
   const label=element.querySelector('span[qid][data]'),textElement=element.querySelector('.answer_p');
   const letter = clean(label?.textContent).normalize('NFKC').replace(/[.、):]$/, '').toUpperCase();
   return {letter,text:clean(textElement?.textContent) || (root.__chaoxingLocalOCR?.pictures?.(textElement).length ? '【选项配图】' : ''),code:label?.getAttribute('data'),element,label,textElement};
  });
  if(options.length<2||options.length>8||new Set(options.map(o=>o.letter)).size!==options.length||options.some(o=>!o.code||!o.text||!/^[A-H]$/.test(o.letter)))throw Error(`第 ${index+1} 题选项结构异常`);
  return {id,number:index+1,type,question,options,card,titleElement,imageRoot:heading};
 });
}
function selected(o){return o.label.classList.contains('check_answer')||o.label.classList.contains('check_answer_dx');}
function payload(q,i){return {id:i+1,type:q.type,question:q.question,options:q.options.map(o=>({letter:o.letter,text:o.text}))};}
function answered(q){return q.type==='简答题'?!!root.ChaoxingTextAnswer.value(q.textField):q.options.some(selected);}
root.ChaoxingExamDOM={extract,selected,payload,answered,isQuestionText};
})(globalThis);
