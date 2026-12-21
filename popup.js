const $ = (id) => document.getElementById(id);
let tabId = null;
let previewBusy = false;
let startBusy = false;
let homeworkPage = false;
let wasRunning = false;
const isHomeworkUrl = (url = '') => /^https:\/\/([a-z0-9-]+\.)*chaoxing\.com\/mooc-ans\/mooc2\/work\/dowork\/?(?:[?#]|$)/i.test(url);
const modelPanel = globalThis.modelPanel;
function updateReviewControls(running = false) {
  const videoOnly = $('mode').value === 'video';
  const canRecover = videoOnly || $('mode').value === 'course';
  $('recovery-controls').hidden = !canRecover;
  if (!canRecover) $('recovery').checked = false;
  $('recovery').disabled = running || startBusy || previewBusy;
  $('recovery-note').hidden = !$('recovery').checked;
  $('diagnosis-tools').hidden = !$('recovery').checked || running;
  $('diagnose-once').disabled = running || startBusy || previewBusy || tabId === null;
  $('key-block').hidden = videoOnly && !$('recovery').checked;
  const quiz = $('mode').value === 'quiz';
  $('speed-field').hidden = quiz;
  $('mute').parentElement.hidden = quiz;
  $('limit-field').hidden = videoOnly || quiz;
  $('submit').parentElement.hidden = videoOnly;
  $('uncertain').parentElement.hidden = $('mode').value !== 'course';
  $('risk').hidden = $('mode').value !== 'course' || !$('submit').checked;
  $('ocr-controls').hidden = videoOnly;
  $('use-ocr').disabled = running || startBusy || previewBusy;
  $('preview-ocr').disabled = running || startBusy || previewBusy || tabId === null;
  $('reload-course').disabled = running || startBusy || previewBusy;
  $('homework-limit').disabled = running || startBusy;
  modelPanel.lock(running || startBusy || previewBusy);
  $('quiz-limit').disabled = running || videoOnly;
  $('submit').disabled = running || videoOnly || homeworkPage;
  if (videoOnly || homeworkPage) $('submit').checked = false;
  const eligible = $('mode').value === 'course' && $('submit').checked;
  $('uncertain').disabled = running || !eligible;
  if (!eligible && !running) $('uncertain').checked = false;
}
async function message(type, data = {}) {
  const response = await chrome.runtime.sendMessage({ type, tabId, ...data });
  if (!response?.ok) throw Error(response?.error || '扩展通信失败');
  return response.value;
}
async function loadHomeworkScript() {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['text-answer.js', 'ocr-content.js', 'homework.js'] });
}
async function checkCourseScript() {
  const reply = await chrome.tabs.sendMessage(tabId, { type: 'courseReady' }).catch(() => null);
  const ready = reply?.ok === true && (!$('recovery').checked || reply.recoveryReady);
  $('course-update').hidden = ready;
  return ready;
}

function confirmAutoSubmit(allowUncertainSubmit) {
  const dialog = $('submit-confirmation');
  $('submit-confirmation-message').textContent = allowUncertainSubmit
    ? '本次会自动提交测验，包括模型标记为不确定的题。提交后无法撤回。'
    : '本次会自动提交测验。提交后无法撤回。';
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
  });
}

let savedPoint = null;
function pointText(point) {
  if (!point) return '课程页';
  return [point.section || '小节 ' + point.unit, point.video ? '视频 ' + point.video : point.kind].join(' · ');
}
function showHistory(state, mode) {
  const cp = !homeworkPage && !state.enabled && state.checkpoint;
  savedPoint = cp ? { ...cp, mode:state.mode } : null;
  $('checkpoint').hidden = !cp;
  $('start').textContent = homeworkPage ? '开始填写' : cp ? '重新开始' : '开始';
  if (cp) {
    $('point-title').textContent = '断点 · ' + pointText(cp);
    $('point-hint').textContent = mode + ' · ' + (cp.review ? '本节已请求过答案，请手动核对并在成绩页继续。' :
      '请回到原板块。沿用本轮计数，按面板设置继续。');
    $('resume').disabled = startBusy || previewBusy;
  }
  const entries = state.issues || [];
  $('issues').hidden = homeworkPage || !entries.length;
  $('issues-title').textContent = '异常记录（' + entries.length + '）';
  $('clear-issues').disabled = !!state.enabled || startBusy || previewBusy;
  const lines = entries.slice().reverse().map(row => new Date(row.at).toLocaleTimeString('zh-CN',{hour12:false}) +
    '  ' + pointText(row.point) + ' · ' + row.label).join('\n');
  if ($('issues-list').textContent !== lines) $('issues-list').textContent = lines;
}
$('clear-issues').onclick = async () => {
  try { await message('clearIssues'); await refresh(); }
  catch (error) { $('error').textContent = error.message; }
};
async function refresh(syncControls = false) {
  if (tabId === null) return;
  try {
    const storedState = await message('status');
    const state = storedState.mode && homeworkPage !== (storedState.mode === 'homework') ? {} : storedState;
    const mode = state.mode === 'course' ? '视频与测验' : state.mode === 'video' ? '只刷视频' : '协助答题';
    const submit = state.autoSubmit ?
      (state.allowUncertainSubmit ? '不确定题也自动提交' : '自动提交已开启') : '人工核对，不自动提交';
    $('status').textContent = state.enabled
      ? (homeworkPage || state.mode === 'video' ? state.status : `${state.status || '正在运行'}｜${mode}｜${submit}`)
      : (state.status || '未启动').replace(/^已停止(?=：)/, '上次运行已停止');
    showHistory(state,mode);
    $('recovery-history').hidden = !state.recoveryLog?.length;
    $('recovery-log').textContent = (state.recoveryLog || []).join('\n');
    if (state.notificationError) $('notification-result').textContent = state.notificationError;
    $('progress').textContent = homeworkPage
      ? (state.enabled ? `本轮已请求 ${state.homeworkRequested || 0} / ${state.homeworkLimit} 题` : '')
      : (state.mode && state.mode !== 'video' ? `本次已处理 ${state.completed || 0} / ${state.quizLimit || 10} 份章节测验` : '');
    $('homework-review').textContent = [
      state.homeworkReview?.length ? `本轮建议核对第 ${state.homeworkReview.join('、')} 题` : '',
      state.homeworkUnsupported?.length ? `需手动填写第 ${state.homeworkUnsupported.join('、')} 题` : ''
    ].filter(Boolean).join('。');
    $('stop').disabled = !state.enabled;
    $('start').disabled = state.enabled || startBusy || previewBusy;
    $('mode').disabled = state.enabled || startBusy || homeworkPage;
    $('mute').disabled = state.enabled;
    modelPanel.syncRun(state);
    if (state.enabled || wasRunning) $('recovery').checked = !!(state.enabled && state.recovery);
    activeRecoveryRun = state.enabled && state.recovery ? state.runId : null;
    if (savedPoint && (syncControls || wasRunning)) {
      $('mode').value = state.mode;
      $('speed').value = String(state.speed || 1);
      $('mute').checked = state.mute !== false;
      $('use-ocr').checked = state.useOcr !== false;
      $('quiz-limit').value = String(state.quizLimit || 10);
      $('submit').checked = $('uncertain').checked = false;
    }
    wasRunning = !!state.enabled;
    if (syncControls) {
      $('submit').checked = state.enabled && state.autoSubmit === true;
      if (state.enabled) $('mode').value = ['course', 'video', 'homework'].includes(state.mode) ? state.mode : 'quiz';
      if (state.enabled && homeworkPage) {
        $('homework-limit').value = String(state.homeworkLimit);
        $('homework-search-mode').value = state.searchMode || 'off';
      }
      if (state.enabled) $('use-ocr').checked = state.useOcr !== false;
      if (state.enabled) $('quiz-limit').value = String(state.quizLimit || 10);
      if (state.enabled) $('speed').value = String(state.speed || 1);
      if (state.enabled) $('mute').checked = state.mute !== false;
      $('uncertain').checked = state.enabled && state.allowUncertainSubmit === true;
    }
    updateReviewControls(state.enabled);
  } catch (error) { $('error').textContent = error.message; }
}
async function init() {
  updateReviewControls(false);
  await modelPanel.init();
  const preferences = await chrome.storage.local.get('useLocalOcr');
  $('use-ocr').checked = preferences.useLocalOcr !== false;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  homeworkPage = isHomeworkUrl(tab?.url);
  if (!tab || (!homeworkPage && !/^https?:\/\/([a-z0-9-]+\.)*chaoxing\.com\/(?:mooc2-ans\/)?mycourse\/studentstudy/i.test(tab.url || ''))) {
    $('status').textContent = '请先打开学习通课程详情或作业作答页';
    $('start').disabled = true;
    $('stop').disabled = true;
    return;
  }
  tabId = tab.id;
  if (homeworkPage) {
    $('mode').replaceChildren(new Option('当前作业', 'homework'));
    $('course-controls').hidden = true;
    $('course-instructions').hidden = true;
    $('homework-controls').hidden = false;
    $('start').textContent = '开始填写';
  } else await checkCourseScript();
  await refresh(true);
  setInterval(refresh, 1500);
}
let diagnosisNonce = null;
let activeRecoveryRun = null;
chrome.runtime.onMessage?.addListener((request, sender, reply) => {
  if (request.type !== 'checkDiagnosisFocus' || !request.nonce || sender.tab ||
      ![diagnosisNonce, activeRecoveryRun].includes(request.nonce) || request.tabId !== tabId) return;
  reply({focused: document.hasFocus() && document.visibilityState === 'visible'});
});
$('diagnose-once').addEventListener('click', async () => {
  if (tabId === null || startBusy || previewBusy || !$('recovery').checked || !$('stop').disabled) return;
  const output = $('diagnosis-result');
  previewBusy = true;
  $('start').disabled = true;
  $('mode').disabled = true;
  const begin = performance.now();
  try {
    const {key, engine, target} = modelPanel.selection();
    if (!target.ds || target.model !== 'deepseek-flash' || !key) {
      $('model-settings').open = true;
      throw Error('请选择 DeepSeek Flash 并填写 Key');
    }
    updateReviewControls();
    output.textContent = '正在诊断，请保持面板打开…';
    diagnosisNonce = crypto.randomUUID();
    const result = await message('previewDiagnosis', {apiKey:key, engine, nonce:diagnosisNonce});
    output.textContent = [result.label, result.section, result.time, result.popupFocus ? '弹窗前台' : '', ((performance.now()-begin)/1000).toFixed(1)+' 秒'].filter(Boolean).join(' · ');
  } catch (error) { output.textContent = error.message; }
  finally { diagnosisNonce = null; previewBusy = false; await refresh(); }
});
$('start').addEventListener('click', () => launch(null));
$('resume').addEventListener('click', () => { if (savedPoint) launch(savedPoint); });
async function launch(point) {
  if (tabId === null || startBusy || previewBusy) return;
  $('error').textContent = '';
  $('resume-error').textContent = '';
  if (point && $('mode').value !== point.mode) {
    $('resume-error').textContent = '请切回断点原来的运行模式，或点「重新开始」。';
    return;
  }
  startBusy = true;
  $('resume').disabled = true;
  $('mode').disabled = true;
  $('start').disabled = true;
  updateReviewControls(false);
  try {
    const mode = $('mode').value;
    const recovery = $('recovery').checked;
    const settings = mode === 'video' && !recovery ? null : modelPanel.selection();
    if (recovery && (!settings.target.ds || settings.target.model !== 'deepseek-flash')) {
      $('model-settings').open = true;
      throw Error('AI 异常恢复仅支持 DeepSeek Flash，请切换模型或取消勾选');
    }
    if (settings) await modelPanel.authorize(settings);
    if (!homeworkPage && !await checkCourseScript()) {
      throw Error('尚未连接课程页的新脚本。请保留已填写的内容，刷新课程页后重试。');
    }
    const autoSubmit = !homeworkPage && mode !== 'video' && $('submit').checked;
    const allowUncertainSubmit = autoSubmit && mode === 'course' && $('uncertain').checked;
    if (autoSubmit && !await confirmAutoSubmit(allowUncertainSubmit)) return;
    const speed = Number($('speed').value);
    const mute = $('mute').checked;
    const useOcr = mode !== 'video' && $('use-ocr').checked;
    const vision = settings?.vision === true;
    const homeworkLimit = Number($('homework-limit').value);
    const searchMode = homeworkPage ? $('homework-search-mode').value : 'off';
    if (settings) await modelPanel.save(settings);
    if (homeworkPage) await loadHomeworkScript();
    const started = await message('start', { resumeId:point?.id, recovery, apiKey: settings?.key || '', engine: settings?.engine, vision, mode, speed, mute, useOcr, quizLimit: Number($('quiz-limit').value), homeworkLimit, searchMode,
      autoSubmit, allowUncertainSubmit });
    if (settings) {
      modelPanel.syncRun({ enabled: true, vision, engine: settings.engine, mode });
      if (settings.persist) $('model-settings').open = false;
      else $('key').value = '';
    }
    let reply;
    try { reply = await chrome.tabs.sendMessage(tabId, homeworkPage
      ? { type: 'homeworkStart', limit: homeworkLimit, useOcr, vision }
      : { type: 'start', recovery, cycle:started?.cycle, checkpoint:started?.checkpoint, requestedUnits:started?.requestedUnits, runId:started?.runId, mode, speed, mute, useOcr, vision }); }
    catch { await message('stop'); throw Error('页面未加载新版脚本，已取消启动。请刷新页面后重试。'); }
    if (reply?.ok !== true) {
      await message('stop');
      throw Error(reply?.error || '页面脚本未能启动');
    }
    await refresh(true);
  } catch (error) { $(point ? 'resume-error' : 'error').textContent = error.message; }
  finally { startBusy = false; await refresh(); }
}
$('reload-course').addEventListener('click', async () => {
  $('error').textContent = '';
  try {
    await chrome.tabs.reload(tabId);
    window.close();
  } catch (error) { $('error').textContent = error.message; }
});
$('recovery').onchange = () => updateReviewControls(!$('stop').disabled);
$('rehearse').onclick = () => chrome.tabs.create({url: chrome.runtime.getURL('rehearse.html')});
$('mode').addEventListener('change', () => {
  if ($('mode').value === 'video') $('vision').checked = false;
  updateReviewControls(!$('stop').disabled);
});
$('submit').addEventListener('change', () => updateReviewControls(!$('stop').disabled));
$('speed').addEventListener('change', async () => {
  if (homeworkPage || $('stop').disabled) return;
  $('error').textContent = '';
  try {
    const speed = Number($('speed').value);
    await message('setSpeed', { speed });
    const reply = await chrome.tabs.sendMessage(tabId, { type: 'setSpeed', speed });
    if (reply?.ok === false) throw Error('页面脚本未接受速度设置，请刷新课程页');
  } catch (error) { $('error').textContent = error.message; }
});
$('stop').addEventListener('click', async () => {
  $('error').textContent = '';
  try {
    activeRecoveryRun = null;
    await Promise.all([message('stop'),chrome.tabs.sendMessage(tabId, { type: 'stop' }).catch(() => {})]);
    await refresh(true);
  } catch (error) { $('error').textContent = error.message; }
});
init().catch((error) => { $('status').textContent = '扩展初始化失败'; $('error').textContent = error.message; $('start').disabled = true; $('stop').disabled = true; });

$('use-ocr').addEventListener('change', async () => {
  try { await chrome.storage.local.set({ useLocalOcr: $('use-ocr').checked }); }
  catch (error) { $('ocr-status').textContent = error.message; }
});
$('check-ocr').addEventListener('click', async () => {
  $('check-ocr').disabled = true;
  $('ocr-status').textContent = '正在检查本机 OCR…';
  try { const result = await message('checkOcr'); $('ocr-status').textContent = '本地 OCR 可用 · ' + result.language; }
  catch (error) { $('ocr-status').textContent = error.message; }
  finally { $('check-ocr').disabled = false; }
});
$('preview-ocr').addEventListener('click', async () => {
  if (tabId === null || startBusy || previewBusy) return;
  previewBusy = true;
  $('start').disabled = true;
  updateReviewControls(false);
  $('ocr-status').textContent = '正在预览；不调用 AI、不填写答案…';
  try {
    if (!homeworkPage && !await checkCourseScript()) {
      $('ocr-status').textContent = '请先刷新课程页，再预览识题。';
      return;
    }
    if (homeworkPage) await loadHomeworkScript();
    const response = await chrome.tabs.sendMessage(tabId, homeworkPage
      ? { type: 'homeworkPreview', useOcr: $('use-ocr').checked, vision: $('vision').checked } : { type: 'previewOcr', useOcr: $('use-ocr').checked });
    if (!response?.ok) throw Error(response?.error || '未连接课程页，请刷新课程页');
    const value = response.value;
    const sample = value.payload.map(q => `${value.numbers?.[q.id - 1] ?? q.id}. [${q.type}] ${q.question}` +
      (q.type === '填空题' ? `\n共 ${q.blankCount} 空` : '\n' + (q.options || []).map(o => o.letter + '. ' + o.text).join('\n')));
    $('ocr-result').textContent = [...sample, ...(value.unsupported || []).map(item => `第 ${item.number} 题需手动填写（${item.reason}）`)].join('\n\n');
    $('ocr-preview').open = true;
    $('ocr-status').textContent = (homeworkPage
      ? `共 ${value.count} 题，待填 ${value.pending} 题，已有 ${value.answered} 题，需手动 ${value.unsupported.length} 题。`
      : '') + `预览 ${value.payload.length} 题 · ${value.diagnostics.totalMs} ms · ${value.diagnostics.fields} 个字段走 OCR` +
      (value.diagnostics.preservedFields ? ` · ${value.diagnostics.preservedFields} 个字段保留原文` : '') +
      (value.diagnostics.pictures ? ` · ${value.diagnostics.pictures} 张配图未上传` : '') +
      (value.diagnostics.retries ? ` · 补识 ${value.diagnostics.retries} 次` : '') +
      (value.diagnostics.conflicts ? ` · 同字复核 ${value.diagnostics.conflicts} 处` : '');
  } catch (error) {
    $('ocr-status').textContent = /Receiving end does not exist|Could not establish connection|Extension context invalidated/i.test(error.message)
      ? '课程页未加载新版脚本，请关闭弹窗并刷新课程页后重试。' : error.message;
  } finally { previewBusy = false; await refresh(); }
});

$('test-notification').addEventListener('click', async () => {
  $('test-notification').disabled = true;
  $('notification-result').textContent = '正在发送测试通知…';
  try {
    const response = await chrome.runtime.sendMessage({ type: 'testNotification' });
    if (!response?.ok) throw Error(response?.error || '通知发送失败');
    $('notification-result').textContent = '已发送。若未看到横幅，请检查系统通知中心、勿扰模式和浏览器通知设置。';
  } catch (error) {
    $('notification-result').textContent = '未发送：' + error.message;
  } finally { $('test-notification').disabled = false; }
});
