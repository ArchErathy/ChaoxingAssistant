(()=>{
 async function markQuestion(q,cancelled=()=>false){
  const button=q.card.querySelector('.asFlagBtn');
  if(!button)return '页面未提供标记控件';
  const marked=()=>button.classList.contains('on')&&q.card.classList.contains('asQMarked');
  if(marked())return '已标记（保留）';
  // A conflicting state is not safe to toggle: never remove a user's existing flag.
  if(button.classList.contains('on')||q.card.classList.contains('asQMarked')||button.textContent.trim()!=='标记')return '标记状态不明确，未操作';
  if(cancelled())return '已停止，未标记';
  button.click();
  for(let i=0;i<10;i++){if(marked())return '已标记';if(cancelled())return '已停止，标记未确认';await new Promise(r=>setTimeout(r,100));}
  return '标记未生效，请人工核对';
 }
 globalThis.ChaoxingExamMark={markQuestion};
})();
