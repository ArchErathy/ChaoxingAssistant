(function (root) {
  'use strict';
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const visible = el => !!(el?.isConnected && el.getClientRects().length &&
    el.ownerDocument.defaultView.getComputedStyle(el).visibility !== 'hidden');
  function find(card) {
    const frames = [...card.querySelectorAll('iframe')].filter(visible);
    const rich = frames.map(frame => {
      try {
        const element = frame.contentDocument?.body;
        if (!element?.isContentEditable) return null;
        const container = frame.closest('.blankItemDiv,.edui-editor') || card;
        const backing = container.querySelector('textarea[id^="answerEditor"]') || card.querySelector('textarea[id^="answerEditor"]');
        return { element, frame, mirror: card.querySelector('.InpDIV'), editorId: backing?.id };
      } catch { return null; }
    }).filter(Boolean);
    if (rich.length) return rich.length === 1 ? rich[0] : null;
    // A pending rich editor must not fall back to its backing textarea.
    if (card.querySelector('.edui-editor,textarea[id^="answerEditor"]') || frames.length) return null;
    const fields = [...card.querySelectorAll('textarea,input[type="text"],[contenteditable="true"]')]
      .filter(el => visible(el) && !el.disabled && !el.readOnly &&
        !el.parentElement?.closest('[contenteditable="true"]'));
    return fields.length === 1 ? { element: fields[0] } : null;
  }
  function connected(field) {
    try { return !!field?.element.isConnected && (!field.frame ||
      (field.frame.isConnected && field.frame.contentDocument?.body === field.element)); }
    catch { return false; }
  }
  function value(field) {
    if (!connected(field)) return '';
    return clean('value' in field.element ? field.element.value : field.element.innerText);
  }
  function matches(field, text) {
    return connected(field) && value(field) === clean(text) && (!field.mirror ||
      (field.mirror.isConnected && clean(field.mirror.textContent) === clean(text)));
  }
  async function write(field, text, { send, cancelled = () => false, pause = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
    if (typeof text !== 'string' || !text.trim() || text.length > 4000 || /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))
      throw Error('简答题答案格式异常');
    if (cancelled()) throw Error('已停止');
    if (!connected(field)) throw Error('简答题编辑器已变化');
    const el = field.element, win = el.ownerDocument.defaultView;
    if (value(field) !== clean(text)) {
      el.focus();
      if ('value' in el) {
        const prototype = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, text);
      } else {
        const selection = el.ownerDocument.getSelection(), range = el.ownerDocument.createRange();
        range.selectNodeContents(el); selection.removeAllRanges(); selection.addRange(range);
        if (!el.ownerDocument.execCommand('insertText', false, text)) throw Error('简答题无法输入');
      }
      el.dispatchEvent(new win.Event('input', { bubbles: true }));
      el.dispatchEvent(new win.KeyboardEvent('keyup', { bubbles: true, key: 'Unidentified' }));
      el.dispatchEvent(new win.Event('change', { bubbles: true }));
      el.blur();
    }
    if (cancelled()) throw Error('已停止');
    if (field.editorId) {
      if (!send) throw Error('简答题编辑器同步服务未就绪');
      let timer;
      try { await Promise.race([send('syncText', { editorId: field.editorId, text }), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('简答题编辑器同步未响应')), 7000);
      })]); } finally { clearTimeout(timer); }
    }
    for (let i = 0; i < 20; i++) {
      if (cancelled()) throw Error('已停止');
      if (matches(field, text)) return;
      await pause(100);
    }
    throw Error('简答题答案未同步，已停止');
  }
  root.ChaoxingTextAnswer = { find, connected, value, matches, write };
})(globalThis);
