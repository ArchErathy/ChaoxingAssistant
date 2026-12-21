// Shared by the popup, exam panel and module service worker. Endpoints are never page input.
globalThis.assistantModels = (() => {
  const providers = {
    deepseek: { label: 'DeepSeek', base: 'https://api.deepseek.com', model: 'deepseek-flash', key: 'rememberedDeepSeekKey' },
    qwen: { label: '阿里云百炼 · 北京', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', key: 'rememberedDashScopeKey' },
    silicon: { label: '硅基流动', base: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen3.6-27B', key: 'rememberedSiliconKey' },
    router: { label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: '', key: 'rememberedRouterKey' }
  };
  function resolve({ provider = 'deepseek', model, effort } = {}) {
    if (typeof provider !== 'string' || !Object.hasOwn(providers, provider)) throw Error('请选择支持的模型服务');
    const info = providers[provider];
    const id = model === undefined ? info.model : model;
    if (typeof id !== 'string' || !/^[\w][\w./:+-]{0,149}$/.test(id) || /^sk-/i.test(id))
      throw Error('请填写服务商提供的模型 ID，勿填网址或密钥');
    const ds = provider === 'deepseek';
    if (ds && !['deepseek-flash','deepseek-v4-pro'].includes(id)) throw Error('DeepSeek 模型不受支持');
    return { ...info, provider, model: id, ds, effort: ds && id === 'deepseek-flash' && effort === 'high' ? 'high' : 'low', url: info.base + '/chat/completions',
      origin: info.base.split('/').slice(0, 3).join('/') + '/*' };
  }
  async function restrictStorage() {
    const store = chrome.storage.local;
    try {
      await store.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
      return true;
    } catch {
      await Promise.all(Object.values(providers).map(({ key }) => store.remove(key)));
      return false;
    }
  }
  return { providers, resolve, restrictStorage };
})();
