(() => {
  const el=id=>document.getElementById(id);
  const cases={
    retry:['网络异常','重试'], dismiss:['温馨提示：本周更新了课程目录','知道了'],
    wait:['正在加载…',''], unsafe:['该课时还有任务未完成，是否进入下一节？','确认'],
    changed:['网络异常','重试'], stuck:['加载失败','重新加载']
  };
  const menu=el('scenario'), dialog=document.querySelector('[role=dialog]');
  const log=text=>{ const item=document.createElement('li');item.textContent=text;el('log').append(item); };
  function loaded(){dialog.hidden=true;el('success').hidden=false;}
  function reset(){
    el('log').replaceChildren();
    const [problem,button]=cases[menu.value];
    dialog.hidden=false;
    el('success').hidden=true;
    el('problem').textContent=problem;
    el('control').hidden=!button;
    el('control').textContent=button;
    el('control').onclick=()=>{
      log('页面收到点击 · '+button);
      if(['retry','dismiss'].includes(menu.value)) loaded();
    };
  }
  menu.onchange=reset;
  reset();
  el('go').onclick=async()=>{
    reset();
    menu.disabled=el('go').disabled=true;
    try {
      await courseRecovery.recover({
        cause:'load',runId:'local',report:log,stopped:()=>false,context:()=>1,ready:()=>dialog.hidden,
        send:async(_,data)=>{
          await new Promise(resolve=>setTimeout(resolve,600));
          if(menu.value==='changed') el('control').textContent='提交';
          if(menu.value==='wait') loaded();
          const action=data.actions[0] || 'wait';
          log('模拟建议 · '+({retry:'重试',wait:'等待',dismiss:'关闭提示'})[action]);
          return {kind:action==='retry'?'network':action==='dismiss'?'notice':'loading',action};
        }
      });
      log('已核对页面变化，恢复成功');
    } catch(e) { log('安全停止 · '+e.message); }
    finally {menu.disabled=el('go').disabled=false;}
  };
})();