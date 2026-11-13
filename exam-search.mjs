// Retrieval is bounded and read-only. Web text is evidence, never instructions.
export function needsSearch(q, uncertain = []) {
  return uncertain.includes(q.id) || /20\d{2}|施行|生效|颁布|最新|近年来|新增|首次|第十[四五六]个五年|十五五|统计|百分之|\d+%/.test(q.question);
}
export function makeQuery(q) {
  const title = q.question.match(/《([^》]+)》/);
  const text = title ? title[1] + ' ' + (q.question.includes('施行') ? '施行日期' : q.question) : q.question;
  return text.replace(/https?:\/\/\S+/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) + ' site:gov.cn';
}
export async function collectEvidence(questions, uncertain, mode, search, active = async()=>true, now=Date.now) {
  if (mode === 'off') return [];
  const targets = questions.filter(q=>mode === 'all' || needsSearch(q, uncertain));
  const deadline = now()+45000, records=[];
  let blocked='';
  for(const q of targets) {
    if(!await active()) throw Error('已停止');
    const record={id:q.id,status:'未核实',sources:[]};records.push(record);
    if(/本校|我校|本课程|本视频|视频中|老师提到/.test(q.question)){record.reason='依赖课程材料，未联网猜测';continue;}
    if(blocked || now()>=deadline || records.length>8){record.reason=blocked||'本批联网达到时间或8题上限';continue;}
    try {
      const data=await search(makeQuery(q),Math.min(10000,deadline-now()));
      for(const item of (data.results||[]).slice(0,3)) {
        let u;try{u=new URL(item.url);}catch{continue;}
        if(u.protocol!=='https:'||u.username||u.password||!(u.hostname==='gov.cn'||u.hostname.endsWith('.gov.cn')))continue;
        u.search='';u.hash='';
        const content=String(item.content||item.summary||item.snippet||'').slice(0,2200);
        if(!content.trim())continue;
        record.sources.push({title:String(item.title||'官方来源').slice(0,150),url:u.href,content});
      }
      if(record.sources.length)record.status='已检索，待核对依据';
      else record.reason='未找到可用官方资料';
    }catch(e){record.reason=String(e.message).slice(0,100);if([401,402,403,429].includes(e.status))blocked=record.reason;}
  }
  if(!await active())throw Error('已停止');
  return records;
}
