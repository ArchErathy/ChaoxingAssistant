// Runs in the isolated content-script world. The service worker never chooses a DOM selector.
globalThis.courseRecovery = (() => {
  const clean = value => String(value || '').replace(/\s+/g,' ').trim();
  const risk = /提交|交卷|未完成|尚未|任务点|考试|测验|答题|作业|确认|是否|验证|密码|登录|支付|购买|授权|同意|切换|离开|签[到退]|继续学习|下一[节章步]|请勿|禁止/;
  const labels = {loading:'仍在加载',network:'加载失败',notice:'普通提示',layout:'陌生布局',player:'视频暂停',manual:'需人工处理'};
  const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
  function inspect() {
    const masks=[], actions=new Map(), dialogs=[];
    const size=[innerWidth,innerHeight];
    const visible = el => {
      const s=el.ownerDocument.defaultView.getComputedStyle(el), r=el.getBoundingClientRect();
      return r.width>0 && r.height>0 && s.visibility==='visible' && Number(s.opacity)>0 &&
        r.right>0 && r.bottom>0 && r.left<el.ownerDocument.defaultView.innerWidth && r.top<el.ownerDocument.defaultView.innerHeight;
    };
    function scan(doc,dx,dy,depth) {
      if (!doc?.body) return;
      if ([...doc.querySelectorAll('input[type=password],iframe[src*="/modules/work/"],.workContainer,.singleQuesId,#jobFinishTipFocus,[id*="captcha" i],[class*="captcha" i]')].some(visible))
        throw Error('涉及测验、任务提示或验证，未截图');
      const mask = el => {
        const r=el.getBoundingClientRect();
        masks.push([dx+r.left,dy+r.top,r.width,r.height]);
      };
      for (const el of doc.querySelectorAll('input,textarea,[contenteditable=true],[class*="avatar" i],[class*="userName" i],.user-info,.headPic,[data-private]'))
        if(visible(el)) mask(el);
      for (const el of doc.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog],.layui-layer,.modal,.load-error,.network-error,[role=alert]')) {
        if (!visible(el)) continue;
        const text=clean(el.innerText);
        if(risk.test(text)) throw Error('弹窗需要人工确认，未截图');
        dialogs.push(el);
        if (!text || text.length>120 || el.querySelector('form,input,textarea,[contenteditable=true]')) continue;
        const buttons=[...el.querySelectorAll('button,[role=button],a,input[type=button]')].filter(visible);
        if(buttons.length!==1) continue;
        const node=buttons[0];
        if (node.hasAttribute('href') || !node.matches('button,[role=button]') || node.closest('form,a,[inert],[aria-disabled=true]') ||
            node.disabled || node.hasAttribute('form') || node.hasAttribute('formaction')) continue;
        const label=clean(node.innerText);
        const action = /^(重试|重新加载|点击重试)$/.test(label) && /加载失败|连接失败|网络异常|网络错误|请求超时/.test(text) ? 'retry'
          : /^(知道了|我知道了|关闭)$/.test(label) && /^(温馨提示|操作提示|系统提示|提示|公告)/.test(text) ? 'dismiss' : '';
        const rect=node.getBoundingClientRect();
        if(action && node.contains(doc.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)))
          actions.set(action,{node,text,dialog:el});
      }
      for(const f of doc.querySelectorAll('iframe')) {
        if(!visible(f)) continue;
        const r=f.getBoundingClientRect();
        if(depth>=3 || !f.contentDocument || Math.abs(r.width-f.offsetWidth)>1 || Math.abs(r.height-f.offsetHeight)>1) mask(f);
        else scan(f.contentDocument,dx+r.left+f.clientLeft,dy+r.top+f.clientTop,depth+1);
      }
    }
    scan(document,0,0,0);
    if(dialogs.length!==1) actions.clear();
    return {size,masks,actions,dialogs};
  }

  function canResume(video) {
    if (!video?.isConnected || !video.paused || video.ended || video.seeking || video.error ||
        (!video.readyState && !video.currentSrc && !video.getAttribute('src') && !video.querySelector('source[src]')) ||
        video.ownerDocument.visibilityState !== 'visible') return false;
    const rect = video.getBoundingClientRect();
    const view = video.ownerDocument.defaultView;
    if (rect.width < 100 || rect.height < 60 || rect.right <= 0 || rect.bottom <= 0 ||
        rect.left >= view.innerWidth || rect.top >= view.innerHeight) return false;
    let doc = video.ownerDocument;
    while (doc !== document) {
      const frame = doc.defaultView.frameElement;
      if (!frame) return false;
      const r = frame.getBoundingClientRect();
      doc = frame.ownerDocument;
      if (doc.elementFromPoint(r.left + r.width/2, r.top + r.height/2) !== frame) return false;
    }
    return true;
  }

  async function recover({cause,runId,send,report,stopped,ready,context,player,sleep=delay}) {
    const start=Date.now(), initial=context(), url=location.href;
    const guard=()=>{
      if(stopped() || Date.now()-start>=60000 || location.href!==url || initial!==context())
        throw Error('已停止、超时或课程页面已变化');
      if(document.visibilityState!=='visible') throw Error('请切回课程标签页再启动，未操作后台页面');
    };
    const attempts=new Map();
    for(let n=1;n<=3;n++) {
      guard();
      if(Date.now()-start>43500) break;
      await report('AI 异常诊断 · 第 '+n+'/3 次');
      guard();
      const before=inspect();
      if (!before.dialogs.length && ready()) return '页面已就绪';
      const video = !before.dialogs.length && cause==='player' ? player?.() : null;
      const actions = canResume(video) ? ['resume'] : [...before.actions.keys()];
      const result=await send('diagnosePage',{runId,cause,size:before.size,masks:before.masks,actions});
      guard();
      const label=labels[result.kind] || '未知页面';
      if (!['wait','manual',...actions].includes(result.action)) throw Error('模型返回了未提供的操作');
      if(result.action==='manual') throw Error(label+'，请人工检查');
      const next=inspect();
      if (!next.dialogs.length && ready()) return '页面已就绪';
      if (result.action === 'resume') {
        if (!actions.includes('resume') || next.dialogs.length || player() !== video || !canResume(video) ||
            String(before.size)!==String(next.size)) throw Error('播放器或页面已变化，取消续播');
        if (attempts.has('resume')) throw Error('本次异常已尝试续播，未重复操作');
        attempts.set('resume',1);
        Promise.resolve(video.play()).catch(()=>{});
      } else if(result.action!=='wait') {
        const target=before.actions.get(result.action), live=next.actions.get(result.action);
        if(!target || !live || target.node!==live.node || target.dialog!==live.dialog || target.text!==live.text ||
           !live.node.isConnected || String(before.size)!==String(next.size))
          throw Error('控件已变化，取消点击');
        const count=attempts.get(result.action)||0;
        if(count>=2) throw Error('相同操作已达两次，停止重试');
        attempts.set(result.action,count+1);
        live.node.click();
      }
      await report('AI 诊断 · '+label+' · '+({wait:'等待',retry:'已点重试',dismiss:'已关提示',resume:'已请求续播'})[result.action]);
      // Give slow frames a chance to settle without paying for more screenshots.
      for (let check=0; check<4; check++) {
        await sleep(check===0 ? 2100 : 900);
        guard();
        const after=inspect();
        if (!after.dialogs.length && ready()) return label;
        const target = next.actions.get(result.action);
        if (target && check===3 && after.actions.get(result.action)?.node===target.node)
          throw Error('操作后弹窗没有变化，请人工检查');
        if (after.dialogs.length && !target) break;
      }
    }
    throw Error('诊断到达次数或时间上限，未恢复');
  }
  function previewFrame() {
    if (document.visibilityState !== 'visible') throw Error('请在前台打开课程视频');
    const {size, masks} = inspect();
    return {size, masks};
  }
  return {recover, previewFrame};
})();
