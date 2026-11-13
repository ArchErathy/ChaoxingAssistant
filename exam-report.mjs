export function mergeReport(previous, key, items=[], outcome='running', reason='') {
  const report=previous?.key===key?structuredClone(previous):{key,createdAt:Date.now(),items:[]};
  const map=new Map(report.items.map(i=>[i.id,i]));
  for(const item of items){
    if(!/^\d{1,30}$/.test(item.id)||!Number.isInteger(item.number)||item.number<1||item.number>500)throw Error('报告题号异常');
    map.set(item.id,{...map.get(item.id),...item,updatedAt:Date.now()});
  }
  report.items=[...map.values()].sort((a,b)=>a.number-b.number);
  report.outcome=outcome;report.reason=String(reason).slice(0,300);report.updatedAt=Date.now();return report;
}
export function reportText(report){
 if(!report)return '尚无新版报告。旧版未保存的完整不确定列表无法补回。';
 const uncertain=report.items.filter(i=>i.uncertain);
 return [`状态：${({running:'运行中',completed:'本次完成',stopped:'手动停止',error:'异常停止'})[report.outcome]||report.outcome}；${new Date(report.updatedAt).toLocaleString()}`,report.reason,
 `已记录 ${report.items.length} 题；不确定题：${uncertain.map(i=>i.number).join('、')||'无'}`,
 ...report.items.map(i=>`第${i.number}题 ${i.uncertain?'【待核对】':'模型未标不确定'} ${i.text||i.letters?.join('')||''}\n${i.question||''}\n填写：${i.saved?'保存校验通过':'未确认保存'}；标记：${i.mark||'未处理'}${i.reason?'；'+i.reason:''}\n${(i.sources||[]).map(s=>s.title+' '+s.url).join('\n')}`)].filter(Boolean).join('\n\n');
}
