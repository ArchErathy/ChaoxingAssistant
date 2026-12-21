(() => {
  const el=id=>document.getElementById(id);
  const cases={
    resume:['模拟视频 2 加载失败','重试'],
    retry:['网络异常','重试'], dismiss:['温馨提示：本周更新了课程目录','知道了'],
    wait:['正在加载…',''], unsafe:['该课时还有任务未完成，是否进入下一节？','确认'],
    changed:['网络异常','重试'], stuck:['加载失败','重新加载']
  };
  const menu=el('scenario'), dialog=document.querySelector('[role=dialog]');
  const log=text=>{ const item=document.createElement('li');item.textContent=text;el('log').append(item); };
  function loaded(){dialog.hidden=true;el('success').hidden=false;}
  // Fixture only: the counter models playback without loading a real course or media file.
  const player = {
    paused:true, readyState:4, ownerDocument:document,
    get isConnected(){ return !el('demo-video').hidden; },
    getBoundingClientRect(){ return el('stage').getBoundingClientRect(); },
    play(){
      this.paused=false;
      el('demo-state').textContent='模拟视频 2 · 00:12 → 00:14';
      el('demo-progress').value=14;
    }
  };
  function reset(){
    el('log').replaceChildren();
    const [problem,button]=cases[menu.value];
    dialog.hidden=false;
    player.paused=true;
    el('demo-video').hidden=true;
    el('demo-progress').value=12;
    el('success').hidden=true;
    el('problem').textContent=problem;
    el('control').hidden=!button;
    el('control').textContent=button;
    el('control').onclick=()=>{
      log('页面收到点击 · '+button);
      if (menu.value==='resume') {
        dialog.hidden=true;
        el('demo-video').hidden=false;
        el('demo-state').textContent='模拟视频 2 · 暂停在 00:12';
      } else if(['retry','dismiss'].includes(menu.value)) loaded();
    };
  }
  menu.onchange=reset;
  reset();
  el('go').onclick=async()=>{
    reset();
    menu.disabled=el('go').disabled=true;
    const resume=menu.value==='resume';
    try {
      await courseRecovery.recover({
        cause:resume?'player':'load',runId:'local',report:log,stopped:()=>false,context:()=>1,
        player:()=>player,ready:()=>dialog.hidden && (!resume || el('demo-progress').value>12),
        sleep:ms=>new Promise(resolve=>setTimeout(resolve,resume?300:ms)),
        send:async(_,data)=>{
          await new Promise(resolve=>setTimeout(resolve,600));
          if(menu.value==='changed') el('control').textContent='提交';
          if(menu.value==='wait') loaded();
          const action=data.actions[0] || 'wait';
          log('模拟建议 · '+({retry:'重试',wait:'等待',dismiss:'关闭提示',resume:'续播'})[action]);
          return {kind:({retry:'network',dismiss:'notice',resume:'player',wait:'loading'})[action],action};
        }
      });
      log(resume?'已验证进度前进，恢复成功，继续模拟视频 2':'已核对页面变化，恢复成功');
    } catch(e) { log('安全停止 · '+e.message); }
    finally {menu.disabled=el('go').disabled=false;}
  };
})();