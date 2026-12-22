(() => {
  if (window.__chaoxingExtensionLoaded) return;
  window.__chaoxingExtensionLoaded = true;
  const clean = (x) => String(x || '').replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (el) => !!(el?.isConnected && el.getClientRects().length &&
    el.ownerDocument.defaultView.getComputedStyle(el).visibility !== 'hidden');
  const kindPattern = /[\[【](单选题|多选题|判断题|填空题|简答题|简述题|问答题)[\]】]/;
  let running = false;
  let previewingOcr = false;
  let stopped = false;
  let state = null;
  let wakePlayback = null;
  let videoNumber = 0;
  let resumeVideo = 0;
  function spot() {
    try {
      const section = currentUnitTitle().match(/^\d{1,4}(?:\.\d{1,4}){0,4}/)?.[0] || '';
      return {unit:currentUnitKey(), section, kind:step(), video:videoNumber};
    } catch { return null; }
  }
  function checkResume(cp) {
    const here = spot();
    if (!here?.unit || here.unit !== cp.unit) throw Error('请回到断点所在的小节再继续');
    if (!cardsReady(activeCardsFrame()) || !here.kind) throw Error('请等待当前板块加载完成');
    if (cp.kind !== '待识别' && here.kind !== cp.kind) throw Error('请先切回原板块（'+cp.kind+'）');
    pendingNotice();
    if (cp.review && (here.kind !== '章节测验' || !quizCompleted()))
      throw Error('本节已请求过答案，请手动核对并完成测验，看到成绩页后再继续');
    if (cp.video > 1 && videoTasks().length < cp.video) throw Error('原视频列表尚未加载完整，请核对后再试');
  }

  async function send(type, data = {}) {
    const response = await chrome.runtime.sendMessage({ type, cycle:state?.cycle, ...data });
    if (!response?.ok) throw Error(response?.error || '扩展通信失败');
    return response.value;
  }
  async function report(message) {
    console.log('[学习通助手]', message);
    await send('report', { status: message, point:spot() }).catch(() => {});
  }
  function docs() {
    const documents = new Set([document]);
    let level = [document];
    for (let depth = 0; depth < 4 && level.length; depth++) {
      const children = [];
      for (const parent of level) {
        for (const iframe of parent.getElementsByTagName('iframe')) {
          try {
            const child = iframe.contentDocument;
            if (child && !documents.has(child)) {
              documents.add(child);
              children.push(child);
            }
          } catch { /* An inaccessible frame contributes no readable document. */ }
        }
      }
      level = children;
    }
    return Array.from(documents);
  }
  function activeCardsFrame() {
    return [...document.querySelectorAll('iframe[src*="/knowledge/cards"]')].find(visible) || null;
  }
  function tabKind(label) {
    const name = clean(label).replace(/^\d+[\s.、:：-]*/, '').replace(/\s+/g, '');
    if (/^(参考资料|参考材料|拓展资料|补充资料|学习资料)$/.test(name)) return '资料';
    if (/测验|测试|自测|练习/.test(name)) return '章节测验';
    if (/视频|微课|课程讲解/.test(name)) return '视频';
    return '';
  }
  function courseTabs() {
    return [...document.querySelectorAll('li[id^="dct"], .prev_ul [id^="dct"]')]
      .filter(el => /^dct\d+$/.test(el.id) && visible(el))
      .map(el => ({ el, label: clean(el.title || el.innerText), index: Number(el.id.slice(3)) - 1 }));
  }
  function step() {
    const frame = activeCardsFrame();
    const src = frame && new URL(frame.getAttribute('src'), location.href);
    const num = src?.searchParams.get('num');
    const tabs = courseTabs();
    const selected = tabs.find(t => t.el.classList.contains('active'));
    const numbered = tabs.find(t => num != null && t.index === Number(num));
    if (selected && numbered && selected !== numbered) return ''; // 页签与内容还在切换
    const tab = selected || numbered || (tabs.length === 1 && tabs[0]);
    const title = document.querySelector('.prev_title');
    const kind = tabKind(tab?.label) || tabKind(title?.title || title?.textContent);
    if (kind === '资料') return kind;
    const doc = frame?.contentDocument;
    if (doc?.querySelector('.videoContainer, iframe[src*="/modules/video/"]')) return '视频';
    if (doc?.querySelector('.workContainer, iframe[src*="/modules/work/"]')) return '章节测验';
    if (kind) return kind;
    if (tabs.length <= 1 && tabKind(currentUnitTitle()) === '章节测验') return '章节测验';
    if (tab?.label && !/^\d+$/.test(tab.label)) return '其他';
    return num === '0' ? '视频' : num === '1' ? '章节测验' : '';
  }
  function pendingNotice() {
    const tip = document.querySelector('#jobFinishTipFocus');
    if (visible(tip) && /任务点?.{0,8}(未完成|没完成|尚未)|未完成.{0,5}任务/.test(clean(tip.parentElement?.innerText))) {
      throw Error('平台提示当前章节仍有任务点未完成，已停止换节');
    }
  }
  function cardsReady(frame) {
    const doc = frame?.contentDocument;
    if (!doc || doc.readyState === 'loading' || doc.URL === 'about:blank') return false;
    const actual = new URL(doc.URL).searchParams;
    const expected = new URL(frame.src, location.href).searchParams;
    return ['knowledgeid','num'].every(k => !expected.has(k) || expected.get(k) === actual.get(k));
  }
  async function openTab(kind) {
    const tab = courseTabs().find(t => tabKind(t.label) === kind);
    if (!tab) return false;
    const unit = currentUnitKey();
    tab.el.click();
    for (let i = 0; i < 120 && !stopped; i++) {
      await sleep(500);
      pendingNotice();
      if (unit === currentUnitKey() && step() === kind && cardsReady(activeCardsFrame())) return true;
    }
    if (kind !== '视频' || unit !== currentUnitKey()) throw Error('未能打开本节的' + kind + '页签');
    await tryRecovery(recoverable('navigation', '未能打开本节视频页签'), { ready: () => step() === kind });
    return true;
  }
  async function waitForPage() {
    for (let i = 0; i < 120 && !stopped; i++) {
      if (document.querySelector('#coursetree > ul > li') && step() && cardsReady(activeCardsFrame())) return;
      await sleep(500);
    }
    throw recoverable('load', '课程目录或学习步骤加载超时');
  }
  function quizCompleted() {
    return docs().some((doc) => {
      const text = clean(doc.body?.innerText);
      return /本次成绩\s*\d+(?:\.\d+)?\s*分/.test(text) &&
        (/章节测验\s*已完成/.test(text) || /我的答案\s*[:：]/.test(text));
    });
  }
  function optionElements(card) {
    const markers = new Map();
    const textNodes = card.ownerDocument.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    for (let textNode = textNodes.nextNode(); textNode; textNode = textNodes.nextNode()) {
      const symbol = textNode.textContent.trim();
      if (!/^[A-H]$/.test(symbol)) continue;
      let marker = textNode.parentElement;
      if (!marker || clean(marker.textContent) !== symbol || !visible(marker)) continue;
      while (marker.parentElement !== card && marker.parentElement &&
          clean(marker.parentElement.textContent) === symbol && !marker.parentElement.querySelector('img')) marker = marker.parentElement;
      markers.set(marker, symbol);
    }

    const rows = new Map();
    for (const [marker, symbol] of markers) {
      let row = marker.parentElement;
      for (let distance = 0; row && row !== card && distance < 5; distance++, row = row.parentElement) {
        const rowMarkers = Array.from(markers.keys()).filter(candidate => row.contains(candidate));
        if (rowMarkers.length !== 1) break;
        const rendered = clean(row.innerText);
        if (!rendered.startsWith(symbol)) continue;
        const answerText = rendered.slice(1).replace(/^[\s.、．]+/, '');
        const hasImage = globalThis.__chaoxingLocalOCR?.pictures?.(row).length;
        if (!answerText && !hasImage) continue;
        if (!rows.has(symbol)) rows.set(symbol, { letter: symbol, text: answerText || '【选项配图】', element: row });
        break;
      }
    }
    return Array.from(rows.values()).sort((left, right) => left.letter.charCodeAt(0) - right.letter.charCodeAt(0));
  }
  function blankFields(card) {
    return [...card.querySelectorAll('.blankItemDiv')].map((item) => {
      const frame = item.querySelector('iframe');
      if (frame) {
        try {
          const element = frame.contentDocument?.body;
          return element?.isContentEditable ? { element, frame, mirror: item.querySelector('.InpDIV'),
            editorId: item.querySelector('textarea[id^="answerEditor"]')?.id } : null;
        } catch { return null; }
      }
      const element = [...item.querySelectorAll('textarea,input[type="text"],[contenteditable="true"]')]
        .find((el) => visible(el) && !el.disabled && !el.readOnly);
      return element ? { element } : null;
    });
  }
  function extractQuestions() {
    const questions = [];
    for (const source of docs()) {
      if (!source.body) continue;
      const candidates = new Map();
      const scan = source.createTreeWalker(source.body, NodeFilter.SHOW_TEXT);
      for (let text = scan.nextNode(); text; text = scan.nextNode()) {
        const label = text.textContent.match(kindPattern)?.[1];
        const heading = text.parentElement;
        if (!label || !visible(heading)) continue;
        const kind = /^(简述题|问答题)$/.test(label) ? '简答题' : label;
        let card = heading.closest('.singleQuesId');
        if (!card && /^(单选题|多选题|判断题)$/.test(kind)) {
          let container = heading;
          for (let ancestors = 0; container && ancestors < 9; ancestors++, container = container.parentElement) {
            const count = Array.from(container.innerText.matchAll(new RegExp(kindPattern.source, 'g'))).length;
            if (count !== 1) break;
            const choices = optionElements(container);
            if (choices.length >= 2 && choices.length <= 8) {
              card = container;
              break;
            }
          }
        }
        if (card && !candidates.has(card)) candidates.set(card, { kind, heading });
      }

      for (const [card, { kind, heading }] of candidates) {
        const titleElement = card.querySelector('.Zy_TItle .font-cxsecret, .Zy_TItle .clearfix, .Zy_TItle') || heading;
        const entry = { kind, card, doc: source, titleElement, imageRoot: card.querySelector('.Zy_TItle') || titleElement, options: [] };
        let titleText = titleElement.innerText;
        if (kind === '简答题') {
          entry.textField = globalThis.ChaoxingTextAnswer?.find(card);
          if (!entry.textField) continue;
        } else if (kind === '填空题') {
          entry.blanks = blankFields(card);
          const declared = card.querySelector('input[name^="tiankongsize"]');
          const expected = declared ? Number(declared.value) : entry.blanks.length;
          if (!expected || expected > 20 || entry.blanks.length !== expected || entry.blanks.includes(null)) continue;
        } else {
          entry.options = optionElements(card);
          if (entry.options.length < 2 || entry.options.length > 8 ||
              entry.options.some(choice => choice.text.length > 500)) continue;
          if (!card.querySelector('.Zy_TItle')) {
            let firstRow = entry.options[0].element;
            for (const choice of entry.options) {
              if (firstRow.compareDocumentPosition(choice.element) & Node.DOCUMENT_POSITION_PRECEDING) firstRow = choice.element;
            }
            const prefix = source.createRange();
            prefix.selectNodeContents(card);
            prefix.setEndBefore(firstRow);
            titleText = prefix.toString();
          }
        }
        entry.question = clean(titleText).replace(/^\d+[\s.、．]*(?=[\[【])/, '').replace(kindPattern, '').trim();
        if (!entry.question && globalThis.__chaoxingLocalOCR?.pictures?.(entry.imageRoot).length) entry.question = '【题干配图】';
        if (entry.question && entry.question.length <= 500) questions.push(entry);
      }
    }
    return questions;
  }
  function findButton(doc, label) {
    const matches = element => visible(element) && !element.disabled && clean(element.value || element.innerText) === label;
    const controls = doc.querySelectorAll('button,a,input[type="submit"],input[type="button"],[role="button"]');
    const control = Array.from(controls).find(matches);
    if (control) return control;
    const labels = Array.from(doc.querySelectorAll('span,div')).filter(matches);
    return labels.find(element => !labels.some(child => child !== element && element.contains(child))) || null;
  }
  async function waitForQuestions() {
    let snapshot = '';
    let repetitions = 0;
    let observedCount = 0;
    for (let attempt = 0; attempt < 240 && !stopped; attempt++) {
      if (quizCompleted()) return null;
      const extracted = extractQuestions();
      observedCount = extracted.length;
      const submitDocument = docs().find(source => findButton(source, '提交'));
      const declaredCount = submitDocument?.body.innerText.match(/题量\s*[:：]\s*(\d+)/)?.[1];
      const complete = submitDocument && extracted.length && (!declaredCount || Number(declaredCount) === extracted.length);
      const current = complete ? JSON.stringify(extracted.map(q =>
        [q.kind, q.question, q.options.map(choice => [choice.letter, choice.text]), q.blanks?.length])) : '';
      repetitions = current && current === snapshot ? repetitions + 1 : 0;
      snapshot = current;
      if (repetitions >= 2) return extracted;
      await sleep(500);
    }
    throw Error(`120 秒内未识别完整测验题目（已识别 ${observedCount} 题）；请检查题型、选项及文本编辑器是否加载完整`);
  }
  function digest(value) {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619) >>> 0;
    return hash.toString(16).padStart(8, '0');
  }
  function inputFor(option) {
    return option.element.matches('input') ? option.element : option.element.querySelector('input');
  }
  function selected(option) {
    const input = inputFor(option);
    if (input) return input.checked;
    const aria = option.element.getAttribute('aria-checked');
    return aria === 'true' ? true : aria === 'false' ? false : null;
  }
  async function clickOption(option, questionNumber, shouldSelect) {
    if (!option.element.isConnected) throw Error(`第 ${questionNumber} 题选项已变化`);
    const before = selected(option);
    if (before === shouldSelect) return;
    option.element.scrollIntoView({ block: 'center' });
    option.element.click();
    await sleep(180);
    const after = selected(option);
    if (after !== shouldSelect) throw Error(`第 ${questionNumber} 题 ${option.letter} 点击后未${shouldSelect ? '选中' : '取消'}，已停止提交`);
  }
  function blankValue(field) {
    return clean('value' in field.element ? field.element.value : field.element.innerText);
  }
  async function fillBlank(field, text, number, index) {
    const el = field.element;
    if (!el.isConnected || (field.frame && (!field.frame.isConnected || field.frame.contentDocument?.body !== el)))
      throw Error(`第 ${number} 题第 ${index} 空编辑器已变化`);
    if (blankValue(field) !== clean(text)) {
      el.focus();
      const win = el.ownerDocument.defaultView;
      if ('value' in el) {
        const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
      } else {
        const selection = el.ownerDocument.getSelection();
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges(); selection.addRange(range);
        if (!el.ownerDocument.execCommand('insertText', false, text))
          throw Error(`第 ${number} 题第 ${index} 空无法输入`);
      }
      el.dispatchEvent(new win.Event('input', { bubbles: true }));
      el.dispatchEvent(new win.KeyboardEvent('keyup', { bubbles: true, key: 'Unidentified' }));
      el.dispatchEvent(new win.Event('change', { bubbles: true }));
      el.blur();
    }
    if (stopped) throw Error('已停止');
    if (field.editorId) {
      let timeout;
      try {
        await Promise.race([send('syncBlank', { editorId: field.editorId, text }), new Promise((_, reject) => {
          timeout = setTimeout(() => reject(Error(`第 ${number} 题第 ${index} 空同步请求未响应，已停止提交`)), 7000);
        })]);
      } finally { clearTimeout(timeout); }
    }
    for (let attempt = 0; attempt < 20 && !stopped; attempt++) {
      if (el.isConnected && blankValue(field) === clean(text) &&
          (!field.mirror || clean(field.mirror.textContent) === clean(text))) return;
      await sleep(100);
    }
    throw Error(`第 ${number} 题第 ${index} 空未同步保存，已停止提交`);
  }
  async function applyAnswers(questions, answers) {
    const map = new Map(answers.map((a) => [a.id, a]));
    for (const [i, q] of questions.entries()) {
      if (stopped) throw Error('已停止');
      await report(`正在填写第 ${i + 1}/${questions.length} 题（${q.kind}）`);
      const answer = map.get(i + 1);
      if (!answer) throw Error(`第 ${i + 1} 题答案缺失`);
      if (q.kind === '简答题') {
        // Keep an existing user draft; an unfinished draft can be reviewed manually.
        if (!ChaoxingTextAnswer.value(q.textField)) await ChaoxingTextAnswer.write(q.textField, answer.text, {send, cancelled:()=>stopped});
        continue;
      }
      if (q.kind === '填空题') {
        if (!Array.isArray(answer.blanks) || answer.blanks.length !== q.blanks.length)
          throw Error(`第 ${i + 1} 题填空答案数量不匹配`);
        for (const [index, field] of q.blanks.entries()) {
          if (stopped) throw Error('已停止');
          await fillBlank(field, answer.blanks[index], i + 1, index + 1);
        }
        continue;
      }
      const wanted = new Set(answer.letters);
      if (q.kind === '多选题') {
        for (const option of q.options) if (selected(option) === true && !wanted.has(option.letter)) await clickOption(option, i + 1, false);
      }
      for (const option of q.options) if (wanted.has(option.letter)) await clickOption(option, i + 1, true);
      for (const option of q.options) if (wanted.has(option.letter) && selected(option) !== true) {
        throw Error(`第 ${i + 1} 题答案无法核对，已停止提交`);
      }
    }
  }
  function incompleteWarning(text) {
    return /未作答|未做完|未答完|尚未完成|请选择|请作答/.test(text);
  }
  async function submitQuiz(questions) {
    for (const q of questions) {
      if (!q.card.isConnected) throw Error('提交前题目页面已变化');
      if (q.kind === '简答题' && (!ChaoxingTextAnswer.value(q.textField) || !ChaoxingTextAnswer.matches(q.textField, ChaoxingTextAnswer.value(q.textField))))
        throw Error('提交前简答答案未同步，已停止提交');
      for (const field of q.blanks || []) {
        if (!field.element.isConnected || !blankValue(field) ||
            (field.frame && (!field.frame.isConnected || field.frame.contentDocument?.body !== field.element)) ||
            (field.mirror && (!field.mirror.isConnected || clean(field.mirror.textContent) !== blankValue(field))))
          throw Error('提交前填空答案未同步，已停止提交');
      }
    }
    const submit = findButton(questions[0].doc, '提交');
    if (!submit) throw Error('提交按钮已消失');
    submit.scrollIntoView({ block: 'center' });
    submit.click();
    for (let i = 0; i < 40 && !stopped; i++) {
      if (quizCompleted()) return;
      for (const doc of docs()) {
        const pop = doc.querySelector('#popok');
        if (visible(pop)) {
          const message = clean(doc.querySelector('#popcontent')?.innerText);
          if (incompleteWarning(message)) throw Error(`平台发现未答题，已停止提交：${message}`);
          pop.click();
          for (let n = 0; n < 240 && !stopped; n++) {
            if (quizCompleted()) return;
            await sleep(500);
          }
          throw Error('提交后未出现成绩或完成标记');
        }
      }
      await sleep(250);
    }
    throw Error('未出现提交确认或成绩页');
  }
  async function nextStep() {
    const prior = step();
    const unit = currentUnitKey();
    const locateButton = () => docs().map((doc) => {
      const known = doc.querySelector('#prevNextFocusNext, #right1, .nextChapter');
      return visible(known) ? known : findButton(doc, '下一节');
    }).find(Boolean);
    let button = locateButton();
    if (!button && prior === '视频' && state?.recovery) {
      await tryRecovery(recoverable('navigation','没有找到“下一节”按钮'), {
        ready: () => step() === prior && !!locateButton()
      });
      button = locateButton();
    }
    if (stopped) return;
    if (!button) throw Error('没有找到“下一节”按钮');
    button.scrollIntoView({ block: 'center' });
    button.click();
    for (let i = 0; i < 240 && !stopped; i++) {
      await sleep(500);
      pendingNotice();
      if ((step() !== prior || currentUnitKey() !== unit) && step() && cardsReady(activeCardsFrame())) return;
    }
    if (prior !== '视频') throw Error('点击“下一节”后页面未切换');
    await tryRecovery(recoverable('navigation', '点击“下一节”后页面未切换'), {
      ready: () => currentUnitKey() !== unit || step() !== prior
    });
  }
  const endOfCatalog = new Error('课程目录已到末尾');
  async function nextUnit() {
    const chapter = currentUnitKey();
    const origin = step();
    const locate = () => {
      const entries = [...document.querySelectorAll('#coursetree .posCatalog_name[onclick]')];
      const active = entries.findIndex(el => el.parentElement?.classList.contains('posCatalog_active'));
      const current = active >= 0 ? active : entries.findIndex(el => el.parentElement?.id === `cur${chapter}`);
      return {entries, current};
    };
    let {entries, current} = locate();
    if (current < 0 && state?.recovery && ['视频','资料'].includes(origin)) {
      await tryRecovery(recoverable('navigation','无法在课程目录中定位当前小节'), {
        ready: () => locate().current >= 0 && step() === origin
      });
      ({entries, current} = locate());
    }
    if (stopped) return;
    if (current < 0) throw Error('无法在课程目录中定位当前小节');
    const next = entries[current + 1];
    if (!next) throw endOfCatalog;
    const target = next.parentElement?.id?.replace(/^cur/, '');
    if (!/^\d+$/.test(target || '')) throw Error('下一小节标识异常');
    next.scrollIntoView({ block: 'center' });
    next.click();
    for (let i = 0; i < 120 && !stopped; i++) {
      const frame = activeCardsFrame();
      const frameChapter = frame?.getAttribute('src')?.match(/[?&]knowledgeid=(\d+)/)?.[1];
      pendingNotice();
      if (frameChapter === target && step() && cardsReady(frame)) {
        if (step() !== '视频' && step() !== '资料' && state.mode !== 'quiz') await openTab('视频');
        return;
      }
      await sleep(500);
    }
    if (origin === '章节测验' || ![chapter,target].includes(currentUnitKey()))
      throw Error('课程目录切换后未加载下一小节');
    await tryRecovery(recoverable('navigation','课程目录切换后未加载下一小节'), {
      context: () => [chapter,target].includes(currentUnitKey()) ? target : null,
      ready: () => currentUnitKey() === target && activeCardsFrame()?.getAttribute('src')?.match(/[?&]knowledgeid=(\d+)/)?.[1] === target
    });
  }
  async function afterVideo() {
    if (await openTab('章节测验')) return;
    if (courseTabs().some(t => tabKind(t.label) === '资料')) {
      await report('本节没有测验，略过参考资料，进入下一小节');
      await nextUnit();
    } else await nextStep();
  }
  async function leaveMaterials() {
    if (state.mode === 'quiz') {
      if (!await openTab('章节测验')) throw Error('本节只有参考资料或视频，请打开目录中的章节测验');
      return;
    }
    const frame = activeCardsFrame();
    if (!cardsReady(frame)) throw recoverable('materials', '资料页尚未加载完成，请稍后再试');
    const jobs = [...frame.contentDocument.querySelectorAll('#pageDiv .ans-job-icon')];
    if (jobs.some(icon => !icon.closest('.ans-job-finished') && icon.getAttribute('aria-label') !== '任务点已完成'))
      throw Error('这份资料带有未完成任务点，请先手动查看');
    await report('已识别参考资料，检查本节视频和测验');
    if (await openTab('视频')) return;
    if (state.mode === 'course' && await openTab('章节测验')) return;
    await nextUnit();
  }
  function videoTasks() {
    try {
      return [...(activeCardsFrame()?.contentDocument?.querySelectorAll('#pageDiv .videoContainer') || [])];
    } catch { return []; }
  }
  function taskCompleted(task) {
    return !!(task?.classList?.contains('ans-job-finished') ||
      task?.querySelector?.('.ans-job-icon[aria-label="任务点已完成"]'));
  }
  function findVideo(taskIndex = null) {
    const frame = activeCardsFrame();
    if (!frame) return null;
    const search = (root, depth) => {
      if (!root || depth > 4) return null;
      const videos = [...root.querySelectorAll('video#video_html5_api,video[id*="video_html5"]')];
      const video = videos.find(visible);
      if (video) return video;
      for (const child of root.querySelectorAll('iframe')) {
        if (!visible(child)) continue;
        try {
          const found = search(child.contentDocument, depth + 1);
          if (found) return found;
        } catch { /* 跨域框架不可读 */ }
      }
      return null;
    };
    try {
      const cards = frame.contentDocument;
      if (taskIndex === null) return search(cards, 0);
      const tasks = videoTasks();
      if (!tasks[taskIndex]) return null;
      return search(tasks[taskIndex], 0) || (tasks.length === 1 ? search(cards, 0) : null);
    } catch { /* 跨域框架不可读 */ }
    return null;
  }
  function videoTaskCompleted() {
    const tasks = videoTasks();
    if (!tasks.length) return null;
    return tasks.every(taskCompleted);
  }
  async function completedVideoFlag() {
    let previous = null;
    let stable = 0;
    for (let i = 0; i < 20 && !stopped; i++) {
      const complete = videoTaskCompleted();
      if (complete !== null) {
        stable = complete === previous ? stable + 1 : 1;
        previous = complete;
        if (stable >= 2) return complete;
      }
      await sleep(250);
    }
    return false;
  }
  function currentUnitKey() {
    const frame = activeCardsFrame();
    const id = frame?.getAttribute('src')?.match(/[?&]knowledgeid=(\d+)/)?.[1];
    return id || new URL(location.href).searchParams.get('chapterId') || '';
  }
  function currentUnitTitle() {
    const chapter = currentUnitKey();
    const entry = /^\d+$/.test(chapter || '') &&
      document.querySelector(`#cur${chapter} .posCatalog_name`);
    return clean(entry?.innerText || entry?.textContent).slice(0, 120);
  }
  async function skipCompletedVideos(readStep = step, readCompleted = completedVideoFlag,
    move = nextUnit, identify = currentUnitKey, onSkipped = report) {
    const seen = new Set();
    let skipped = 0;
    while (!stopped && readStep() === '视频') {
      if (!(await readCompleted())) return skipped;
      const key = identify();
      if (!key || seen.has(key)) throw Error('课程目录未前进，已停止连续跳过');
      seen.add(key);
      await onSkipped(`已完成视频 ${key}，跳过重播（连续 ${skipped + 1} 节）`);
      await move();
      skipped++;
      if (skipped >= 200) throw Error('连续跳过已达 200 节上限，已停止');
    }
    return skipped;
  }
  function clickPlayerPlay(video) {
    const player = video.closest('.video-js');
    if (!player || !video.paused) return false;
    const button = player.querySelector('.vjs-big-play-button') ||
      (player.classList.contains('vjs-paused') ? player.querySelector('.vjs-play-control') : null);
    if (!button) return false;
    button.click();
    return true;
  }
  function isBuffering(video, current) {
    if (video.readyState < 3) return true;
    const ranges = video.buffered;
    if (!ranges?.length) return true;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= current + 0.25 && ranges.end(i) - current >= 2) return false;
    }
    return true;
  }
  function restartStalledPlayback(video) {
    if (video.seeking) return false;
    try { video.pause(); } catch { /* 播放器可能正在重建 */ }
    if (!clickPlayerPlay(video)) Promise.resolve(video.play()).catch(() => {});
    return true;
  }
  function applySpeed(video, speed = Number(state?.speed || 1)) {
    if (video && [1, 1.25, 1.5, 2].includes(speed) && Math.abs(video.playbackRate - speed) > 0.01) {
      video.playbackRate = speed;
    }
  }
  function progressMoved(current, previous) {
    return Number.isFinite(current) && Number.isFinite(previous) && Math.abs(current - previous) > 0.05;
  }
  function configureVideo(video) {
    video.muted = state?.mute !== false;
    video.defaultMuted = video.muted;
    applySpeed(video);
  }
  function pauseReminder(isActive, isFinished) {
    let timer = null, notified = false, video = null;
    const background = () => document.hidden === true || document.hasFocus?.() === false;
    const blocked = () => isActive() && !isFinished() && video?.isConnected && video.paused && !video.ended;
    const cancel = () => { if (timer !== null) clearTimeout(timer); timer = null; };
    return {
      update(next) {
        if (next !== video) { cancel(); notified = false; video = next; }
        if (!blocked()) { cancel(); notified = false; return; }
        if (!background()) { cancel(); return; }
        if (timer !== null || notified) return;
        timer = setTimeout(() => {
          timer = null;
          if (!blocked() || !background()) return;
          notified = true;
          send('playbackPaused').catch(() => {});
        }, 8000);
      },
      dispose: cancel
    };
  }
  function playbackEvents(isActive, isFinished = () => false) {
    let video = null;
    let disposed = false;
    let removers = [];
    let waiter = null;
    let pendingWake = false;
    let lastTime = 0;
    let progressAt = Date.now();
    let resumeAt = -Infinity;
    let playPending = false;
    const reminder = pauseReminder(() => !disposed && isActive(), isFinished);
    const wake = () => {
      if (waiter) waiter();
      else pendingWake = true;
    };
    const sample = () => {
      reminder.update(video);
      const current = Number(video?.currentTime || 0);
      if (progressMoved(current, lastTime)) {
        lastTime = current;
        progressAt = Date.now();
      }
    };
    const resume = () => {
      if (disposed || !isActive() || isFinished() || !video?.isConnected ||
          !video.paused || video.ended || video.readyState < 2 || video.seeking ||
          playPending || Date.now() - resumeAt < 1500) return;
      resumeAt = Date.now();
      playPending = true;
      try {
        clickPlayerPlay(video);
        Promise.resolve(video.paused ? video.play() : undefined).catch(() => {})
          .finally(() => { playPending = false; });
      } catch { playPending = false; }
    };
    const react = () => {
      wake();
      reminder.update(video);
      Promise.resolve().then(resume);
    };
    const listen = (target, name, fn) => {
      if (!target?.addEventListener) return;
      target.addEventListener(name, fn);
      removers.push(() => target.removeEventListener(name, fn));
    };
    return {
      wake, resume,
      get progressAt() { return progressAt; },
      bind(next) {
        if (disposed || next === video) return;
        removers.forEach((remove) => remove());
        removers = [];
        video = next;
        lastTime = Number(video.currentTime || 0);
        progressAt = Date.now();
        resumeAt = -Infinity;
        listen(video, 'timeupdate', sample);
        listen(video, 'seeked', sample);
        listen(video, 'playing', () => { sample(); wake(); });
        listen(video, 'ended', () => { reminder.update(video); wake(); });
        for (const name of ['pause', 'loadedmetadata', 'canplay']) listen(video, name, react);
        reminder.update(video);
        for (const doc of new Set([document, video.ownerDocument])) {
          listen(doc, 'visibilitychange', react);
          for (const name of ['blur', 'focus', 'pageshow']) listen(doc?.defaultView, name, react);
        }
      },
      wait(ms) {
        if (disposed || !isActive() || pendingWake) {
          pendingWake = false;
          return Promise.resolve();
        }
        return new Promise((resolve) => {
          const done = () => { clearTimeout(timer); waiter = null; resolve(); };
          const timer = setTimeout(done, ms);
          waiter = done;
        });
      },
      dispose() {
        disposed = true;
        reminder.dispose();
        removers.forEach((remove) => remove());
        removers = [];
        wake();
      }
    };
  }
  async function playVideo(taskIndex = null) {
    const locate = () => findVideo(taskIndex);
    const finished = () => taskIndex !== null && taskCompleted(videoTasks()[taskIndex]);
    let video = null;
    for (let i = 0; i < 60 && !stopped; i++) {
      if (finished()) return;
      video = locate();
      if (video) break;
      await sleep(500);
    }
    if (finished()) return;
    if (!video) throw recoverable('player', '30 秒内未找到视频');
    const events = playbackEvents(() => !stopped, finished);
    wakePlayback = events.wake;
    events.bind(video);
    try {
      configureVideo(video);
      await report('正在等待播放器就绪');
      let started = false;
      let lastError = '';
      let startTime = Number(video.currentTime || 0);
      for (let attempt = 0; attempt < 40 && !stopped; attempt++) {
        if (finished()) return;
        if (state?.recovery && attempt >= 4 && video.error) throw recoverable('player','播放器加载出错');
        const active = locate();
        if (active && active !== video) {
          video = active;
          startTime = Number(video.currentTime || 0);
          configureVideo(video);
          events.bind(video);
        }
        if (!video.isConnected) throw recoverable('player','视频元素已变化');
        if (video.ended) return;
        if (video.paused) {
          if (attempt % 4 === 0) clickPlayerPlay(video);
          if (attempt % 4 === 2) {
            try {
              Promise.resolve(video.play()).catch((error) => { lastError = error.message; });
            } catch (error) { lastError = error.message; }
          }
        }
        await events.wait(750);
        if (!video.paused && progressMoved(video.currentTime, startTime)) {
          started = true;
          break;
        }
      }
      if (stopped) return;
      if (!started) {
        await report('自动播放未成功，请手动点播放器的“播放”；开始后会继续监测并换节');
        for (let i = 0; i < 120 && !stopped; i++) {
          if (finished()) return;
          const active = locate();
          if (active && active !== video) {
            video = active;
            startTime = Number(video.currentTime || 0);
            configureVideo(video);
            events.bind(video);
          }
          if (!video.isConnected) throw recoverable('player','视频元素已变化');
          if (video.ended) return;
          await events.wait(1000);
          if (!video.paused && progressMoved(video.currentTime, startTime)) {
            started = true;
            break;
          }
        }
      }
      if (stopped) return;
      if (!started) throw recoverable('player',`等待手动播放超时${lastError ? `；底层错误：${lastError}` : ''}`);
      const showPlaying = () => report(`视频播放中，目标速度 ${Number(state?.speed || 1)}×`);
      let interrupted = false;
      const reportInterruption = message => {
        interrupted = true;
        return report(message);
      };
      await showPlaying();
      let lastObserved = Number(video.currentTime || 0);
      let lastProgressAt = Date.now();
      let lastRecoveryAt = 0;
      let recoveryReported = false;
      let softRestarted = false;
      let lastBufferNoticeAt = 0;
      let lastSpeedCheckAt = 0;
      let missingSince = 0;
      let lastCheckAt = Date.now();
      while (!stopped) {
        if (finished()) {
          await report('平台已确认当前视频完成，转入下一任务');
          return;
        }
        const active = locate();
        if (active && active !== video) {
          video = active;
          configureVideo(video);
          events.bind(video);
          lastObserved = Number(video.currentTime || 0);
          lastProgressAt = Date.now();
          recoveryReported = false;
          softRestarted = false;
          await reportInterruption('播放器已切换，重新监测当前视频');
        }
        if (!active) {
          missingSince ||= Date.now();
          if (Date.now() - missingSince >= 15000) throw recoverable('player', '15 秒内未找到当前可见播放器，已停止');
          await events.wait(1000);
          continue;
        }
        missingSince = 0;
        if (video.ended) return;
        if (!video.isConnected) throw recoverable('player','视频元素已变化');
        const now = Date.now();
        lastProgressAt = Math.max(lastProgressAt, events.progressAt);
        // A suspended renderer is an observation gap, not proof of playback failure.
        if (now - lastCheckAt > 15000) {
          lastProgressAt = now;
          lastObserved = Number(video.currentTime || 0);
          softRestarted = false;
        }
        lastCheckAt = now;
        if (now - lastSpeedCheckAt >= 5000) {
          lastSpeedCheckAt = now;
          applySpeed(video);
        }
        if (video.paused && now - lastRecoveryAt >= 1500) {
          lastRecoveryAt = now;
          events.resume();
        }
        const current = Number(video.currentTime || 0);
        if (progressMoved(current, lastObserved)) {
          const resumed = interrupted && current > lastObserved && !video.paused && !video.seeking;
          lastObserved = current;
          lastProgressAt = now;
          recoveryReported = false;
          softRestarted = false;
          if (resumed) {
            interrupted = false;
            await showPlaying();
          }
        } else if (!video.paused && now - lastProgressAt >= 7000) {
          if (isBuffering(video, current)) {
            if (now - lastBufferNoticeAt >= 30000) {
              lastBufferNoticeAt = now;
              await reportInterruption('视频缓冲不足，等待网络继续加载');
            }
          } else if (!softRestarted && now - lastProgressAt >= 20000) {
            softRestarted = true;
            lastRecoveryAt = now;
            await reportInterruption('播放器有缓冲但时间未前进，尝试暂停后续播一次');
            restartStalledPlayback(video);
          } else if (now - lastRecoveryAt >= 7000) {
            if (!recoveryReported) {
              await reportInterruption('播放进度停滞，尝试恢复');
              recoveryReported = true;
            }
            lastRecoveryAt = now;
            Promise.resolve(video.play()).catch(() => {});
          }
        }
        if (state?.recovery && video.error && now - lastProgressAt >= 7000)
          throw recoverable('player','播放中出现媒体加载错误');
        if (now - lastProgressAt >= 90000 && !isBuffering(video, current)) {
          throw recoverable('player', `当前播放器 90 秒无时间变化（位置 ${current.toFixed(1)} 秒、暂停 ${video.paused ? '是' : '否'}、就绪 ${video.readyState}），已停止`);
        }
        if (now - lastProgressAt >= 300000) throw recoverable('player', '播放器缓冲等待已达 5 分钟，已停止');
        await events.wait(1000);
      }
    } finally {
      events.dispose();
      if (wakePlayback === events.wake) wakePlayback = null;
    }
  }
  async function playAtCheckpoint(index = null) {
    const unit = currentUnitKey();
    for (let round = 0; !stopped; round++) {
      try {
        return await playVideo(index);
      } catch (error) {
        if (error.causeCode !== 'player' || stopped) throw error;
        if (currentUnitKey() !== unit) throw Error('小节已切换，取消异常恢复');
        if (round >= 2) throw Error('同一视频已恢复两次，停止重复尝试');
        // Retain the exact task, including the set of previous videos already played.
        const locate = () => step() === '视频' ? findVideo(index) : null;
        let observed = locate();
        let position = observed?.currentTime;
        await tryRecovery(error, {
          player: locate, label: index === null ? '当前视频' : `第 ${index+1} 个视频`,
          ready: () => {
            if (step() !== '视频') return false;
            if (index !== null && taskCompleted(videoTasks()[index])) return true;
            const live = locate();
            if (!live || live.error) return false;
            if (observed !== live) {
              observed = live;
              position = live.currentTime;
            }
            return live.ended || (!live.paused && !live.seeking && live.currentTime > position + 0.1);
          }
        });
      }
    }
  }
  async function playSectionVideos(readTasks = videoTasks, play = playAtCheckpoint) {
    const played = new Set();
    let tasks = readTasks();
    for (let i = 0; !tasks.length && i < 20 && !stopped; i++) {
      await sleep(250);
      tasks = readTasks();
    }
    if (!tasks.length) {
      await play();
      return stopped ? 0 : 1;
    }
    for (let i = 0; i < 100 && !stopped; i++) {
      tasks = readTasks();
      if (!tasks.length) {
        await tryRecovery(recoverable('player','本节视频任务列表消失'), {
          ready: () => step() === '视频' && readTasks().length > 0
        });
        continue;
      }
      const preferred = resumeVideo - 1;
      resumeVideo = 0;
      const next = tasks[preferred] && !taskCompleted(tasks[preferred]) ? preferred :
        tasks.findIndex((task, index) => !taskCompleted(task) && !played.has(index));
      if (next < 0) return played.size;
      videoNumber = next + 1;
      await report(`本节视频 ${next + 1}/${tasks.length}：准备播放`);
      await play(next);
      if (stopped) return played.size;
      played.add(next);
    }
    if (!stopped) throw Error('本节视频超过 100 个，已停止');
    return played.size;
  }
  const recoverable = (cause, message) => Object.assign(Error(message), {causeCode:cause});
  async function tryRecovery(error, {ready = () => true, context = currentUnitKey, player, label} = {}) {
    if (!state?.recovery || !error.causeCode || step() === '章节测验' || stopped) throw error;
    const topic = label || ({load:'课程加载',layout:'板块识别',navigation:'课程切换',materials:'资料加载',player:'视频列表'})[error.causeCode];
    const unit = context();
    if (unit === null) throw Error('课程已切换，未诊断');
    const permitted = () => !stopped && step() !== '章节测验' && context() === unit;
    const verified = () => {
      pendingNotice();
      return permitted() && ['视频','资料'].includes(step()) && cardsReady(activeCardsFrame()) &&
        !!document.querySelector('#coursetree > ul > li') && ready();
    };
    try {
      pendingNotice();
      await report('AI 异常诊断 · '+topic+'异常，暂停当前步骤');
      if (document.visibilityState === 'hidden') {
        await report('AI 辅助恢复 · 等待切回课程页，最多 60 秒，后台不截图');
        const deadline = Date.now()+60000;
        while (permitted() && document.visibilityState === 'hidden' && Date.now()<deadline) await sleep(500);
        if (!permitted() || Date.now()>=deadline) throw Error('等待前台超时或课程已切换');
      }
      const outcome = await globalThis.courseRecovery.recover({
        cause:error.causeCode, runId:state.runId, send, report, stopped:()=>!permitted(),
        context, player, ready:verified
      });
      if (!verified()) throw Error('页面状态再次变化');
      await report('AI 辅助恢复 · '+outcome+'，已验证，继续'+topic);
      if (!verified()) throw Error('已停止或页面已切换');
    } catch (issue) {
      if (!stopped) await report('AI 辅助恢复 · 未恢复，'+issue.message);
      throw Error(error.message+'。AI 诊断：'+issue.message);
    }
  }
  async function run() {
    if (running) return;
    running = true;
    stopped = false;
    let review = false;
    videoNumber = resumeVideo = state.checkpoint?.video || 0;
    try {
      await report(state.checkpoint ? '正在核对断点' : '页面脚本已启动，正在识别课程');
      try { await waitForPage(); } catch (error) { await tryRecovery(error); }
      if (state.checkpoint && !stopped) {
        checkResume(state.checkpoint);
        await report('断点已核对，继续当前小节');
      }
      for (let transitions = 0; transitions < 200 && !stopped; transitions++) {
        try {
          const current = step();
          if (transitions > 0) videoNumber = resumeVideo = 0;
          await report('正在检查' + (current || '当前板块'));
          if (stopped) return;
          if (current === '资料') {
            await leaveMaterials();
          } else if (current === '章节测验') {
            if (state.mode === 'video') {
              await report('只刷视频模式：保留测验，进入下一小节');
              await nextUnit();
              continue;
            }
            if (!quizCompleted()) {
              if (state.requestedUnits?.includes(currentUnitKey())) throw Error('本节已请求过答案，请手动核对测验完成状态');
              await report('正在识别章节测验');
              const questions = await waitForQuestions();
              if (questions) {
                if (state.checkpoint?.unit === currentUnitKey() && questions.some(q =>
                  q.options.some(option => selected(option) === true) || q.blanks?.some(blankValue) ||
                  (q.textField && ChaoxingTextAnswer.value(q.textField)))) {
                  throw Error('检测到已有填写内容，请手动核对本节，完成后从成绩页继续');
                }
                let payload = questions.map((q, i) => ({ id: i + 1, type: q.kind, question: q.question,
                  ...(q.kind === '填空题' ? { blankCount: q.blanks.length } : {}),
                  options: q.options.map(({ letter, text }) => ({ letter, text })) }));
                const chapter = currentUnitKey();
                const signature = `${chapter}:${digest(JSON.stringify(payload))}`;
                await report('正在识题');
                const recognized = await globalThis.__chaoxingLocalOCR.prepareBatch(questions, payload,
                  png => send('ocrRecognize', { png }), () => stopped, { ...state, chapterQuiz: true });
                payload = recognized.payload;
                await report(recognized.images.length ? `识题完成，附带 ${recognized.images.length} 张局部图` : '识题完成，正在请求模型');
                if (stopped) return;
                const changed = () => currentUnitKey() !== chapter || questions.some(q =>
                  !q.card.isConnected || q.options.some(o => !o.element.isConnected));
                if (changed()) throw Error('识题期间页面已变化，请重新开始');
                const result = await send('answer', { questions: payload, images: recognized.images, signature,
                  chapterTitle: currentUnitTitle() });
                if (stopped || changed()) throw Error('测验已切换或任务已停止，未填写');
                await applyAnswers(questions, result.answers);
                const uncertain = result.uncertainIds?.length ? `；第 ${result.uncertainIds.join('、')} 题识别不确定` : '';
                await report(`已填写 ${questions.length} 道答案${uncertain}${result.autoSubmit ? '，准备提交' : '，请人工核对后提交'}`);
                if (!result.autoSubmit) { review = true; return; }
                if (stopped || currentUnitKey() !== chapter) throw Error('课程已切换或任务已停止');
                await submitQuiz(questions);
                await report('章节测验已完成');
              }
            } else await report('当前测验已完成');
            if (state.mode !== 'course') return;
            if (courseTabs().some(t => tabKind(t.label) === '资料')) await nextUnit();
            else await nextStep();
          } else if (current === '视频') {
            if (state.mode === 'quiz') {
              await report('仅测验模式：请打开“章节测验”页签');
              return;
            }
            if (state.mode === 'video') {
              const skipped = await skipCompletedVideos();
              if (stopped) break;
              if (skipped) await report(`连续跳过 ${skipped} 节已完成视频，正在检查下一项`);
              if (step() !== '视频') continue;
            } else if (await completedVideoFlag()) {
              await report('当前视频任务点已完成，跳过重播');
              await afterVideo();
              continue;
            }
            const played = await playSectionVideos();
            if (stopped) break;
            if (state.mode === 'video') {
              await report(played ? `本节 ${played} 个待看视频已结束，进入下一小节` :
                '当前视频任务点已完成，进入下一小节');
              await nextUnit();
              continue;
            }
            await report(played ? `本节 ${played} 个待看视频已结束，正在打开本节测验` :
              '当前视频任务点已完成，正在打开本节测验');
            await afterVideo();
          } else throw recoverable('layout', '当前板块无法识别，请手动确认内容后继续');
        } catch (error) { await tryRecovery(error); }
      }
      if (!stopped) throw Error('已达到 200 次学习步骤切换上限');
    } catch (error) {
      if (!stopped && error === endOfCatalog) await report('已到目录末尾，本次运行结束');
      else if (!stopped) {
        await send('runError', { reason: error.message, point:spot() }).catch(() => report(`已停止：${error.message}`));
      }
    } finally {
      if (!stopped) await send('finish', { review }).catch(() => {});
      running = false;
    }
  }
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'inspectCourseFrame') {
      try {
        if (running || step() === '章节测验') throw Error('请先停止任务并切回视频页');
        sendResponse(globalThis.courseRecovery.previewFrame());
      } catch (error) { sendResponse({ error: error.message }); }
      return;
    }
    if (message.type === 'checkResume') {
      try {
        if (running || previewingOcr) throw Error('上一轮仍在退出，请稍后重试');
        checkResume(message.checkpoint);
        sendResponse({ok:true});
      } catch (error) { sendResponse({ok:false,error:error.message}); }
      return;
    }
    if (message.type === 'courseReady') {
      sendResponse({ ok: typeof globalThis.__chaoxingLocalOCR?.prepareBatch === 'function', recoveryReady: !!globalThis.courseRecovery });
      return;
    }
    if (message.type === 'previewOcr') {
      if (running || previewingOcr) { sendResponse({ ok: false, error: '请先停止当前运行再预览' }); return; }
      previewingOcr = true;
      (async () => {
        const questions = extractQuestions();
        if (!questions.length || questions.length > 30) throw Error('请先打开完整的未提交章节测验');
        const declared = questions[0].doc.body.innerText.match(/题量\s*[:：]\s*(\d+)/)?.[1];
        if (declared && Number(declared) !== questions.length) throw Error('题目尚未加载完整或包含不支持的题型');
        const payload = questions.map((q, i) => ({ id: i + 1, type: q.kind, question: q.question,
          ...(q.kind === '填空题' ? { blankCount: q.blanks.length } : {}),
          options: q.options.map(({ letter, text }) => ({ letter, text })) }));
        return globalThis.__chaoxingLocalOCR.prepareBatch(questions, payload,
          png => send('ocrRecognize', { png, preview: true }), () => false, { preview: true, useOcr: message.useOcr !== false });
      })().then(value => sendResponse({ ok: true, value }), error => sendResponse({ ok: false, error: error.message }))
        .finally(() => { previewingOcr = false; });
      return true;
    }
    if (message.type === 'start') {
      if (running || previewingOcr) {
        sendResponse({ ok: false, error: '上一轮仍在退出，请稍后重试' });
        return;
      }
      if (message.checkpoint) {
        try { checkResume(message.checkpoint); }
        catch (error) { sendResponse({ok:false,error:error.message}); return; }
      }
      state = { mode: message.mode, cycle:message.cycle, checkpoint:message.checkpoint, requestedUnits:message.requestedUnits, recovery:message.recovery === true, runId:message.runId, speed: message.speed || 1, mute: message.mute !== false, useOcr: message.useOcr !== false, vision: message.vision === true };
      stopped = false;
      run();
      sendResponse({ ok: true });
    } else if (message.type === 'setSpeed') {
      if (!state || ![1, 1.25, 1.5, 2].includes(Number(message.speed))) {
        sendResponse({ ok: false });
        return;
      }
      state.speed = Number(message.speed);
      applySpeed(findVideo());
      sendResponse({ ok: true });
    } else if (message.type === 'stop') {
      stopped = true;
      wakePlayback?.();
      sendResponse({ ok: true });
    }
  });
  send('status').then((value) => {
    if (value.enabled && !state && !running && !stopped) { state = value; run(); }
  }).catch(() => {});
})();
