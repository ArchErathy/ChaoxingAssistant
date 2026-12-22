// The provider and its key always change as a pair. A running job keeps its own snapshot.
globalThis.modelPanel = (() => {
  const el = id => document.getElementById(id);
  const { providers, resolve, restrictStorage } = globalThis.assistantModels;
  const storage = chrome.storage.local;
  const input = el('key'), remember = el('remember-key');
  const note = el('key-status') || el('key-note');
  const search = el('search-mode') || el('homework-search-mode');
  const box = document.createElement('div');
  box.innerHTML = `
    <div class="columns">
      <div><label for="provider">模型服务</label><select id="provider"></select></div>
      <div><label for="model">模型 ID</label>
        <select id="model"><option value="deepseek-flash">Flash · 快速</option><option value="flash-high">Flash · 深思</option><option value="deepseek-v4-pro">V4 Pro</option></select>
        <input id="model-id" type="text" aria-label="自定义模型 ID" autocomplete="off" spellcheck="false" maxlength="150" hidden>
      </div>
    </div><p id="destination" class="hint"></p>`;
  document.querySelector('label[for=key]').before(box);
  const provider = el('provider'), model = el('model'), custom = el('model-id');
  for (const [id, info] of Object.entries(providers)) provider.add(new Option(info.label, id));
  let loaded = '', busy = true, locked = false, canSave = false;
  const vision = el('vision');
  const eligible = () => provider.value === 'deepseek' && model.value !== 'deepseek-v4-pro';
  function describe() {
    el('model-name').textContent = provider.value === 'deepseek' ? model.selectedOptions[0].text : providers[provider.value].label;
    if (!eligible()) vision.checked = false;
    vision.disabled = !eligible() || busy || locked;
    const quizNote = el('quiz-limit') && el('mode')?.value !== 'homework' ? '章节测验最多分 6 批，可能增加费用。' : '';
    el('vision-note').textContent = eligible() ? '题图和 OCR 漏读行发给 Flash，按量计费。' + quizNote : '切换到 DeepSeek Flash 可用。';
  }
  const controls = [provider, model, custom, input, remember, el('save-key'), el('clear-key')].filter(Boolean);
  let lastRun = false;
  function syncRun(state) {
    if (state.enabled) {
      vision.checked = !!state.vision;
      if (state.engine && state.mode !== 'video') {
        const active = resolve(state.engine);
        el('model-name').textContent = active.label + ' · 运行中';
      }
    } else if (lastRun) {
      vision.checked = false;
      describe();
    }
    lastRun = !!state.enabled;
  }
  function lock(value) {
    locked = value;
    vision.disabled = !eligible() || busy || locked;
    for (const field of controls) field.disabled = busy || locked || (field === remember && !canSave);
    if (search) search.disabled = busy || locked || provider.value !== 'deepseek';
  }
  function showModel(id, effort) {
    const info = providers[provider.value], ds = provider.value === 'deepseek';
    custom.hidden = ds;
    model.hidden = !ds;
    provider.title = info.base;
    box.querySelector('label[for=model], label[for=model-id]').htmlFor = ds ? 'model' : 'model-id';
    (ds ? model : custom).value = ds && effort === 'high' ? 'flash-high' : id ?? info.model;
    custom.placeholder = '服务商模型 ID';
    document.querySelector('label[for=key]').textContent = info.label + ' API Key';
    el('destination').textContent = ds ? '' : '题目发往 ' + new URL(info.base).host + '，联网核验关闭。';
    if (search && !ds) search.value = 'off';
    describe();
  }
  async function load(id, effort) {
    busy = true;
    lock(locked);
    loaded = '';
    input.value = '';
    if (remember) remember.checked = false;
    const name = provider.value, info = providers[name];
    showModel(id, effort);
    note.textContent = '正在读取当前服务设置…';
    const saved = canSave ? (await storage.get(info.key))[info.key] : '';
    if (typeof saved === 'string' && saved) {
      input.value = saved;
      if (remember) remember.checked = true;
      note.textContent = '已载入本机保存的 Key（未加密，不上传同步）。';
    } else note.textContent = !canSave ? '此浏览器仅支持会话 Key。' :
      remember ? '默认仅本次使用，记住后明文保存在本机。' : '可复用课程模式下为该服务保存的 Key。';
    loaded = name;
    busy = false;
    lock(locked);
  }
  async function init() {
    lock(false);
    canSave = await restrictStorage();
    const saved = (await storage.get('assistantEngine')).assistantEngine;
    let config;
    try { config = resolve(saved); } catch { config = resolve(); }
    provider.value = config.provider;
    await load(config.model, config.effort);
    el('model-settings').open = !input.value;
  }
  model.onchange = () => {
    describe();
    el('destination').textContent = model.value === 'flash-high' ? '深思增加推理时间和用量，不改变 OCR。' : '';
  };
  provider.onchange = () => {
    vision.checked = false;
    load().catch(error => { note.textContent = error.message; });
  };
  function selection() {
    if (busy || loaded !== provider.value) throw Error('请等待服务设置加载完成');
    const high = !model.hidden && model.value === 'flash-high';
    const target = resolve({ provider: loaded, model: high ? 'deepseek-flash' : (model.hidden ? custom : model).value.trim(),
      effort: high ? 'high' : 'low' });
    const engine = { provider: loaded, model: target.model, effort: target.effort };
    return { engine, target, vision: eligible() && vision.checked, key: input.value.trim(), persist: canSave && !!remember?.checked };
  }
  async function authorize(settings) {
    if (!settings.key) { el('model-settings').open = true; throw Error('请填写当前服务的 API Key'); }
    if (!settings.target.ds && !await chrome.permissions.request({ origins: [settings.target.origin] }))
      throw Error('未授权该服务域名，未发出请求');
  }
  async function save(settings) {
    const { engine, target, key, persist } = settings;
    if (persist && !key) throw Error('请先输入要保存的 Key');
    if (persist && !await restrictStorage()) throw Error('浏览器无法限制本地 Key 访问，已取消保存');
    if (remember && !persist) await storage.remove(target.key);
    const data = persist ? { [target.key]: key } : {};
    const previous = (await storage.get('assistantEngine')).assistantEngine;
    if (previous || engine.provider !== 'deepseek' || engine.model !== 'deepseek-flash' || engine.effort === 'high')
      data.assistantEngine = engine;
    if (Object.keys(data).length) await storage.set(data);
    if (loaded === engine.provider && remember) note.textContent = persist
      ? '已保存在本机，Key 未加密，不上传同步。' : '已保存模型设置，当前服务的 Key 仅本次使用。';
  }
  async function clear() {
    const name = loaded;
    if (!name || !remember) return;
    await storage.remove(providers[name].key);
    if (loaded !== name) return;
    remember.checked = false;
    input.value = '';
    note.textContent = '已清除当前服务保存的 Key。运行中任务请另点停止。';
  }
  if (remember) {
    const fail = e => { note.textContent = e.message; };
    el('save-key').onclick = async () => {
      try { await save(selection()); } catch (e) { fail(e); }
    };
    el('clear-key').onclick = () => clear().catch(fail);
    remember.onchange = () => {
      if (!remember.checked && loaded) storage.remove(providers[loaded].key)
        .then(() => { note.textContent = '已取消记住，当前输入仅本次使用。'; }).catch(fail);
    };
  }
  return { init, lock, syncRun, selection, authorize, save };
})();
