const $ = (id) => document.getElementById(id);
let tabId = null;
let previewBusy = false;
let startBusy = false;
let homeworkPage = false;
const isHomeworkUrl = (url = '') => /^https:\/\/([a-z0-9-]+\.)*chaoxing\.com\/mooc-ans\/mooc2\/work\/dowork\/?(?:[?#]|$)/i.test(url);
const savedKeyName = 'rememberedDeepSeekKey';
let canRememberKey = false;
async function keyStorage() {
  try {
    if (typeof chrome.storage.local.setAccessLevel !== 'function') throw Error('unsupported');
    await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    canRememberKey = true;
  } catch {
    canRememberKey = false;
    $('remember-key').checked = false;
    $('remember-key').disabled = true;
    $('key-status').textContent = '此浏览器不支持受限 Key 存储，仅使用本次会话。';
    await chrome.storage.local.remove(savedKeyName);
  }
  return chrome.storage.local;
}
async function saveKeyPreference() {
  const store = await keyStorage();
  if (canRememberKey && $('remember-key').checked) {
    const key = $('key').value.trim();
    if (!key) throw Error('请先输入要保存的 Key');
    await store.set({ [savedKeyName]: key });
    $('key-status').textContent = '已保存在本机，重启浏览器后可继续使用。未加密，不会上传同步。';
  } else {
    await store.remove(savedKeyName);
    $('key-status').textContent = '仅本次会话；已删除本机保存的 Key。';
  }
}
function updateReviewControls(running = false) {
  const videoOnly = $('mode').value === 'video';
  $('key-block').hidden = videoOnly;
  $('ocr-controls').hidden = videoOnly;
  $('use-ocr').disabled = running || startBusy || previewBusy;
  $('preview-ocr').disabled = running || startBusy || previewBusy || tabId === null;
  $('reload-course').disabled = running || startBusy || previewBusy;
  $('homework-limit').disabled = running || startBusy;
  $('homework-search-mode').disabled = running || startBusy;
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
  const ready = reply?.ok === true;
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

async function refresh(syncControls = false) {
  if (tabId === null) return;
  try {
    const storedState = await message('status');
    const state = storedState.mode && homeworkPage !== (storedState.mode === 'homework') ? {} : storedState;
    const mode = state.mode === 'course' ? '视频与测验' : state.mode === 'video' ? '只刷视频' : '协助答题';
    const submit = state.autoSubmit ?
      (state.allowUncertainSubmit ? '不确定题也自动提交' : '自动提交已开启') : '人工核对，不自动提交';
    $('status').textContent = state.enabled
      ? (homeworkPage ? state.status : `${state.status || '正在运行'}｜${mode}｜${submit}`)
      : (state.status || '未启动').replace(/^已停止(?=：)/, '上次运行已停止');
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
  const saved = await (await keyStorage()).get(savedKeyName);
  const preferences = await chrome.storage.local.get('useLocalOcr');
  $('use-ocr').checked = preferences.useLocalOcr !== false;
  if (typeof saved[savedKeyName] === 'string' && saved[savedKeyName]) {
    $('key').value = saved[savedKeyName];
    $('remember-key').checked = true;
    $('key-status').textContent = '已载入本机保存的 Key（未加密，不上传同步）。';
  }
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
$('start').addEventListener('click', async () => {
  if (tabId === null || startBusy || previewBusy) return;
  $('error').textContent = '';
  startBusy = true;
  $('start').disabled = true;
  updateReviewControls(false);
  try {
    if (!homeworkPage && !await checkCourseScript()) {
      throw Error('尚未连接课程页的新脚本。请保留已填写的内容，刷新课程页后重试。');
    }
    const key = $('key').value.trim();
    const mode = $('mode').value;
    if (mode !== 'video' && !key) throw Error('答题模式请输入 DeepSeek API Key');
    const autoSubmit = !homeworkPage && mode !== 'video' && $('submit').checked;
    const allowUncertainSubmit = autoSubmit && mode === 'course' && $('uncertain').checked;
    if (autoSubmit && !await confirmAutoSubmit(allowUncertainSubmit)) return;
    const speed = Number($('speed').value);
    const mute = $('mute').checked;
    const useOcr = mode !== 'video' && $('use-ocr').checked;
    const homeworkLimit = Number($('homework-limit').value);
    const searchMode = homeworkPage ? $('homework-search-mode').value : 'off';
    if (mode !== 'video') await saveKeyPreference();
    if (homeworkPage) await loadHomeworkScript();
    await message('start', { apiKey: key, mode, speed, mute, useOcr, quizLimit: Number($('quiz-limit').value), homeworkLimit, searchMode,
      autoSubmit, allowUncertainSubmit });
    if (!homeworkPage) $('key').value = '';
    let reply;
    try { reply = await chrome.tabs.sendMessage(tabId, homeworkPage
      ? { type: 'homeworkStart', limit: homeworkLimit, useOcr }
      : { type: 'start', mode, speed, mute, useOcr }); }
    catch { await message('stop'); throw Error('页面未加载新版脚本，已取消启动。请刷新页面后重试。'); }
    if (reply?.ok !== true) {
      await message('stop');
      throw Error(reply?.error || '页面脚本未能启动');
    }
    await refresh(true);
  } catch (error) { $('error').textContent = error.message; }
  finally { startBusy = false; await refresh(); }
});
$('reload-course').addEventListener('click', async () => {
  $('error').textContent = '';
  try {
    await chrome.tabs.reload(tabId);
    window.close();
  } catch (error) { $('error').textContent = error.message; }
});
$('mode').addEventListener('change', () => {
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
    await message('stop');
    await chrome.tabs.sendMessage(tabId, { type: 'stop' }).catch(() => {});
    await refresh(true);
  } catch (error) { $('error').textContent = error.message; }
});
init().catch((error) => { $('status').textContent = '扩展初始化失败'; $('error').textContent = error.message; $('start').disabled = true; $('stop').disabled = true; });

$('save-key').addEventListener('click', async () => {
  try { await saveKeyPreference(); } catch (error) { $('key-status').textContent = error.message; }
});
$('remember-key').addEventListener('change', async () => {
  if (!$('remember-key').checked) {
    try { await saveKeyPreference(); } catch (error) { $('key-status').textContent = error.message; }
  }
});
$('clear-key').addEventListener('click', async () => {
  try {
    await (await keyStorage()).remove(savedKeyName);
    $('key').value = ''; $('remember-key').checked = false;
    $('key-status').textContent = '本机已保存 Key 已清除。正在运行的任务如需停用，请点击停止。';
  } catch (error) { $('key-status').textContent = error.message; }
});

$('use-ocr').addEventListener('change', async () => {
  try { await (await keyStorage()).set({ useLocalOcr: $('use-ocr').checked }); }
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
      ? { type: 'homeworkPreview', useOcr: $('use-ocr').checked } : { type: 'previewOcr' });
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
      (value.diagnostics.retries ? ` · 补识 ${value.diagnostics.retries} 行` : '');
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
