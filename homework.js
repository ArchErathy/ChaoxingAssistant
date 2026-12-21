(() => {
  if (globalThis.__chaoxingHomeworkLoaded) return;
  globalThis.__chaoxingHomeworkLoaded = true;

  const batchSize = 8;
  const limitAll = 100;
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const visible = element => !!(element?.isConnected && element.getClientRects().length &&
    element.ownerDocument.defaultView.getComputedStyle(element).visibility === 'visible');
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const types = new Map([['单选题', '单选题'], ['多选题', '多选题'], ['判断题', '判断题'],
    ['填空题', '填空题'], ['简答题', '简答题'], ['简述题', '简答题'], ['问答题', '简答题']]);
  const readLetter = marker => clean(marker?.innerText).normalize('NFKC').toUpperCase().replace(/[.、]$/, '');
  let running = false;
  let previewing = false;
  let stopped = false;

  async function send(type, data = {}) {
    const reply = await chrome.runtime.sendMessage({ type, ...data });
    if (!reply?.ok) throw Error(reply?.error || '作业页与扩展通信失败');
    return reply.value;
  }

  function questionText(value) {
    const text = clean(value).normalize('NFKC');
    return /[\p{L}\p{N}]/u.test(text) && text.length <= 500 &&
      !/^(?:\d+[.、]?\s*)?\(\s*(?:单选题|多选题|判断题|填空题|简答题|简述题|问答题)\s*[,)]/.test(text);
  }

  function readAssignment(vision = false) {
    const form = document.querySelector('form#submitForm');
    const heading = document.querySelector('#fanyaMarking .detailsHead .mark_title');
    const countText = clean(heading?.parentElement.querySelector('.infoHead')?.innerText);
    const declared = Number(countText.match(/题量\s*[:：]\s*(\d+)/)?.[1]);
    const cards = Array.from(form?.querySelectorAll('.singleQuesId[id^="question"]') || [])
      .filter(card => /^question\d+$/.test(card.id) && visible(card));
    if (!visible(form) || !visible(heading) || !cards.length) throw Error('请打开已加载的作业作答页');
    if (!Number.isInteger(declared) || declared !== cards.length)
      throw Error(`作业题目尚未加载完整（已发现 ${cards.length} 题），请等页面加载后重试`);
    if (new Set(cards.map(card => card.id)).size !== cards.length) throw Error('作业题目编号重复');

    const supported = [];
    const unsupported = [];
    cards.forEach((card, index) => {
      const title = card.querySelector(':scope > h3.mark_name');
      const questionNumber = clean(title?.firstChild?.textContent).match(/^(\d+)[.、．]$/);
      const number = questionNumber ? Number(questionNumber[1]) : index + 1;
      const label = clean(title?.querySelector(':scope > .colorShallow')?.innerText).normalize('NFKC');
      const type = types.get(label.match(/^\(\s*([^,)]+?)\s*[,)]/)?.[1]);
      const stems = Array.from(title?.querySelectorAll(':scope > p, :scope > div') || []).filter(visible)
        .filter(element => clean(element.innerText));
      const question = clean(stems.map(element => element.innerText).join(' ')) ||
        (globalThis.__chaoxingLocalOCR.pictures(title).length ? '【题干配图】' : '');
      const titleElement = stems[0] || title;
      const reject = reason => unsupported.push({ number, reason });
      if (!type) return reject('题型暂未适配');
      if (!questionText(question)) return reject('题干缺失、过长或只有题型信息');
      if (!vision && (title.querySelector('img') || card.querySelector('.stem_answer .answer_p img')))
        return reject('含图片，请开启 Flash 视觉识别');
      if (title.querySelector('math, svg, video, audio') ||
          card.querySelector('.stem_answer .answer_p math, .stem_answer .answer_p svg'))
        return reject('含图片、公式或多媒体');

      const entry = { card, id: card.id.slice('question'.length), number, type, question, titleElement, imageRoot: title, options: [] };
      if (type === '填空题' || type === '简答题') {
        const containers = type === '填空题' ? Array.from(card.querySelectorAll('.blankItemDiv')) : [card];
        const declaredBlanks = Number(card.querySelector('input[name^="tiankongsize"]')?.value || containers.length);
        const fields = containers.map(container => globalThis.ChaoxingTextAnswer.find(container));
        if (!fields.length || fields.length > 20 || fields.length !== declaredBlanks || fields.some(field => !field))
          return reject('文本编辑器未就绪或空位数量不匹配');
        entry.fields = fields;
      } else {
        const answerField = card.querySelector(`input[type="hidden"][id="answer${entry.id}"]`);
        const role = type === '多选题' ? 'checkbox' : 'radio';
        const rows = Array.from(card.querySelectorAll('.stem_answer .answerBg')).filter(visible);
        const options = rows.map(element => {
          const marker = element.querySelector(':scope > span[data]');
          const textElement = element.querySelector(':scope > .answer_p');
          const letter = readLetter(marker);
          return { letter, element, marker, textElement, text: clean(textElement?.innerText) ||
            (globalThis.__chaoxingLocalOCR.pictures(textElement).length ? '【选项配图】' : ''), code: marker?.getAttribute('data') };
        });
        const allowedCode = type === '判断题' ? /^(?:true|false)$/ : /^[A-H]$/;
        if (!answerField || options.length < 2 || options.length > 8 || (type === '判断题' && options.length !== 2) ||
            options.some(option => !/^[A-H]$/.test(option.letter) || !allowedCode.test(option.code || '') ||
              !option.text || option.text.length > 500 || option.element.getAttribute('role') !== role ||
              option.element.getAttribute('aria-disabled') === 'true') ||
            new Set(options.map(option => option.letter)).size !== options.length ||
            new Set(options.map(option => option.code)).size !== options.length)
          return reject('选项或作答控件结构异常');
        entry.options = options;
        entry.answerField = answerField;
      }
      supported.push(entry);
    });
    return { title: clean(heading.innerText), count: cards.length, supported, unsupported };
  }

  function answered(question) {
    return question.fields ? question.fields.some(field => globalThis.ChaoxingTextAnswer.value(field)) :
      !!clean(question.answerField.value) || question.options.some(option =>
        option.element.getAttribute('aria-checked') === 'true' ||
        option.marker.classList.contains('check_answer') || option.marker.classList.contains('check_answer_dx'));
  }

  function checkCurrent(question) {
    if (stopped) throw Error('已停止');
    if (!visible(question.card) || !question.card.contains(question.titleElement) ||
        (question.fields ? question.fields.some(field => !globalThis.ChaoxingTextAnswer.connected(field)) :
          !question.card.contains(question.answerField) || question.options.some(option =>
            !visible(option.element) || !question.card.contains(option.element) || !option.element.contains(option.marker) ||
            option.marker.getAttribute('data') !== option.code || readLetter(option.marker) !== option.letter ||
            option.element.getAttribute('aria-disabled') === 'true')))
      throw Error(`第 ${question.number} 题作答区域已变化，请重新预览`);
  }

  async function prepare(questions, { useOcr, preview = false, vision = false }) {
    const payload = questions.map((question, index) => ({ id: index + 1, type: question.type,
      question: question.question, options: question.options.map(({ letter, text }) => ({ letter, text })),
      ...(question.type === '填空题' ? { blankCount: question.fields.length } : {}) }));
    const result = await globalThis.__chaoxingLocalOCR.prepareBatch(questions, payload,
      png => send('ocrRecognize', { png, preview }), () => stopped, { useOcr, preview, vision });
    result.payload.forEach((item, index) => {
      if (!questionText(item.question)) throw Error(`第 ${questions[index].number} 题未读到有效题干`);
    });
    return result;
  }

  async function apply(question, answer) {
    checkCurrent(question);
    if (answered(question)) return false;
    if (question.fields) {
      const texts = question.type === '填空题' ? answer.blanks : [answer.text];
      if (!Array.isArray(texts) || texts.length !== question.fields.length) throw Error('文本答案与输入框数量不符');
      for (const [index, field] of question.fields.entries()) {
        checkCurrent(question);
        if (globalThis.ChaoxingTextAnswer.value(field)) throw Error(`第 ${question.number} 题填写期间已有新输入`);
        await globalThis.ChaoxingTextAnswer.write(field, texts[index], { send, cancelled: () => stopped });
      }
      return true;
    }

    const desired = question.options.filter(option => answer.letters?.includes(option.letter));
    if (!desired.length || desired.length !== answer.letters.length || (question.type !== '多选题' && desired.length !== 1))
      throw Error('选项答案与当前页面不符');
    const expected = [];
    for (const option of desired) {
      checkCurrent(question);
      option.element.click();
      expected.push(option.code);
      const matches = () => {
        const value = clean(question.answerField.value);
        return question.type === '多选题' ? [...value].sort().join('') === [...expected].sort().join('') : value === option.code;
      };
      for (let attempt = 0; attempt < 12 && !matches(); attempt++) {
        await pause(50);
        checkCurrent(question);
      }
      if (!matches()) throw Error(`第 ${question.number} 题选项回读不一致`);
    }
    return true;
  }

  async function preview(message) {
    const assignment = readAssignment(message.vision);
    const pending = assignment.supported.filter(question => !answered(question));
    const sample = pending.slice(0, batchSize);
    const prepared = sample.length ? await prepare(sample, { useOcr: message.useOcr, preview: true }) :
      { payload: [], diagnostics: { totalMs: 0, fields: 0 } };
    return { ...prepared, numbers: sample.map(question => question.number), count: assignment.count, pending: pending.length,
      answered: assignment.supported.length - pending.length, unsupported: assignment.unsupported };
  }

  async function run(message) {
    const assignment = readAssignment(message.vision);
    const pending = assignment.supported.filter(question => !answered(question));
    const selected = pending.slice(0, message.limit === limitAll ? limitAll : batchSize);
    const review = [];
    const unsupported = assignment.unsupported.map(item => item.number);
    let written = 0;
    let preserved = assignment.supported.length - pending.length;
    try {
      for (let offset = 0; offset < selected.length && !stopped; offset += batchSize) {
        const batch = selected.slice(offset, offset + batchSize).filter(question => {
          checkCurrent(question);
          if (!answered(question)) return true;
          preserved++;
          return false;
        });
        if (!batch.length) continue;
        const { payload, images } = await prepare(batch, message);
        for (const question of batch) checkCurrent(question);
        await send('report', { status: `作业第 ${batch[0].number}–${batch.at(-1).number} 题，正在请求模型` });
        const result = await send('answer', { questions: payload, images, signature: `homework:${batch.map(question => question.id).join(',')}`,
          chapterTitle: assignment.title });
        if (stopped) break;
        for (const [index, question] of batch.entries()) {
          const answer = result.answers[index];
          if (answer?.id !== index + 1) throw Error(`第 ${question.number} 题缺少对应答案`);
          if (await apply(question, answer)) {
            written++;
            if (result.uncertainIds.includes(answer.id)) review.push(question.number);
          } else preserved++;
        }
        await send('report', { status: `已填写 ${written} 题`, homeworkReview: review, homeworkUnsupported: unsupported });
      }
      if (!stopped) {
        const remaining = pending.length - selected.length;
        const unavailable = assignment.unsupported.length;
        const status = `已填 ${written} 题，保留原作答 ${preserved} 题，剩余 ${remaining} 题` +
          (unavailable ? `，${unavailable} 题需手动填写` : '') + '。请核对后手动提交。';
        await send('report', { status, homeworkReview: review, homeworkUnsupported: unsupported });
      }
    } catch (error) {
      if (!stopped) {
        await send('report', { status: `已填写 ${written} 题`, homeworkReview: review,
          homeworkUnsupported: unsupported }).catch(() => {});
        throw Error(`已填写 ${written} 题。${error.message}`);
      }
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message.type === 'homeworkPreview') {
      if (running || previewing) { reply({ ok: false, error: '作业辅助正在运行' }); return; }
      previewing = true;
      stopped = false;
      preview(message).then(value => reply({ ok: true, value }), error => reply({ ok: false, error: error.message }))
        .finally(() => { previewing = false; });
      return true;
    }
    if (message.type === 'homeworkStart') {
      if (message.limit !== batchSize && message.limit !== limitAll) { reply({ ok: false, error: '作业题数上限无效' }); return; }
      if (running || previewing) { reply({ ok: false, error: '作业辅助正在运行' }); return; }
      running = true;
      stopped = false;
      run(message).catch(error => {
        if (!stopped) return send('runError', { reason: error.message }).catch(() => {});
      }).finally(async () => {
        if (!stopped) await send('finish').catch(() => {});
        running = false;
      });
      reply({ ok: true });
    }
    if (message.type === 'stop') {
      stopped = true;
      reply({ ok: true });
    }
  });
})();
