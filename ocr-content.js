(() => {
  const WIDTH = 2000, FONT_SIZE = 40, LINE = 62, MAX_HEIGHT = 2300;
  const MAX_RETRIES = 8;
  const clean = x => String(x || '').replace(/\s+/g, ' ').trim();
  function sourceFor(q, option) {
    if (option?.textElement) return option.textElement;
    if (!option && q.titleElement) return q.titleElement;
    if (option) return option.element.querySelector('a.after,.after,a') || option.element;
    return q.card.querySelector('.Zy_TItle .font-cxsecret,.font-cxsecret') || q.card;
  }
  function isEncrypted(element) {
    return /font-cxsecret/i.test(element.ownerDocument.defaultView.getComputedStyle(element).fontFamily);
  }
  function collectFields(questions, payload) {
    const fields = [];
    questions.forEach((q, i) => {
      const number = q.number ?? i + 1;
      const title = sourceFor(q);
      if (isEncrypted(title)) fields.push({ key: `q${i}`, location: `第 ${number} 题题干`, text: payload[i].question, element: title });
      q.options.forEach((option, j) => {
        const element = sourceFor(q, option);
        const { letter, text } = payload[i].options[j];
        if (isEncrypted(element)) fields.push({ key: `o${i}_${j}`, location: `第 ${number} 题 ${letter} 选项`, text, element });
      });
    });
    return fields;
  }
  function validateWords(words) {
    if (!Array.isArray(words) || words.length > 10000 || words.some(w => !w || typeof w.text !== 'string' || w.text.length > 500 ||
        ![w.x, w.y, w.width, w.height].every(Number.isFinite) || w.width < 0 || w.height < 0)) throw Error('OCR 返回的文字坐标异常');
  }
  function readLine(words) {
    return words.slice().sort((a, b) => a.x - b.x).map(w => w.text).join('').trim();
  }
  function readPositionedLine(words, row, fontSize, lineHeight) {
    return readLine(words.filter(w => w.x >= row.x - 10 && w.x + w.width <= row.endX + 10 &&
      Math.abs(w.y + w.height / 2 - (row.y + fontSize / 2)) < lineHeight / 2));
  }
  function renderRetry(doc, row) {
    const canvas = doc.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('当前页面无法生成 OCR 图片');
    const single = [...row.text].length === 1;
    const size = Math.min(76, Math.floor(FONT_SIZE * 1440 / Math.max(1, row.endX - row.x)));
    const lineHeight = size + 32;
    const font = `${size}px ${row.family}`;
    const anchorFont = `${size}px sans-serif`;
    const prefix = '待识别：', suffix = '，本行结束。';
    ctx.font = anchorFont;
    const x = 48 + ctx.measureText(prefix).width + 32;
    const suffixWidth = ctx.measureText(suffix).width;
    ctx.font = font;
    const endX = x + ctx.measureText(row.text).width;
    canvas.width = Math.min(2400, Math.ceil(endX + suffixWidth + 80));
    const copies = single ? 3 : 1;
    canvas.height = copies * lineHeight + 80;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'black';
    ctx.textBaseline = 'top';
    // Render several independent lines for a one-character answer and require agreement.
    const positions = Array.from({ length: copies }, (_, i) => ({ x, endX, y: 40 + i * lineHeight }));
    for (const position of positions) {
      ctx.font = anchorFont;
      ctx.fillText(prefix, 48, position.y);
      ctx.fillText(suffix, endX + 32, position.y);
      ctx.font = font;
      ctx.fillText(row.text, x, position.y);
    }
    return { png: canvas.toDataURL('image/png').split(',')[1], positions, size, lineHeight };
  }
  async function prepare(questions, payload, recognize, cancelled = () => false) {
    const started = performance.now();
    const fields = collectFields(questions, payload);
    if (!fields.length) return { payload, diagnostics: { fields: 0, pages: 0, retries: 0, renderMs: 0, ocrMs: 0, totalMs: 0, hidden: document.hidden }, changes: [] };
    for (const doc of new Set(fields.map(f => f.element.ownerDocument))) {
      await doc.fonts.ready;
      if (![...doc.fonts].some(font => /font-cxsecret/i.test(font.family) && font.status === 'loaded')) throw Error('替换字体尚未成功加载，请稍后重试');
    }
    const pages = [], replacements = new Map();
    let rows = [], ocrMs = 0, renderMs = 0, retries = 0;
    const doc = fields[0].element.ownerDocument;
    const canvas = doc.createElement('canvas');
    canvas.width = WIDTH;
    let ctx = canvas.getContext('2d');
    if (!ctx) throw Error('当前页面无法生成 OCR 图片');
    const recognizeImage = async png => {
      if (cancelled()) throw Error('已停止 OCR');
      const reply = await recognize(png);
      if (cancelled()) throw Error('已停止 OCR');
      validateWords(reply.words);
      ocrMs += Number(reply.elapsedMs || 0);
      return reply.words;
    };
    const retryRow = async row => {
      if (retries >= MAX_RETRIES) throw Error(`OCR 已达到补识上限，${row.location}仍有漏读。请核对原题`);
      retries++;
      const start = performance.now();
      const { png, positions, size, lineHeight } = renderRetry(doc, row);
      renderMs += performance.now() - start;
      const words = await recognizeImage(png);
      const texts = positions.map(position => readPositionedLine(words, position, size, lineHeight));
      if (positions.length === 1) return texts[0];
      const chars = texts.filter(text => [...text].length === 1);
      return chars.length >= 2 && chars.every(char => char === chars[0]) ? chars[0] : '';
    };
    const flush = async () => {
      if (!rows.length) return;
      if (cancelled()) throw Error('已停止 OCR');
      const renderStart = performance.now();
      canvas.height = rows.length * LINE + 40;
      ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white'; ctx.fillRect(0, 0, WIDTH, canvas.height);
      ctx.fillStyle = 'black'; ctx.textBaseline = 'top';
      rows.forEach((row, i) => {
        row.y = 20 + i * LINE;
        // Anchors prevent adjacent one-character answers being treated as a vertical text column.
        ctx.font = `${FONT_SIZE}px sans-serif`;
        const prefix = `第${i + 1}行：`; row.x = 40 + ctx.measureText(prefix).width + 4; ctx.fillText(prefix, 40, row.y);
        ctx.font = row.font; ctx.fillText(row.text, row.x, row.y); row.endX = row.x + ctx.measureText(row.text).width; ctx.font = `${FONT_SIZE}px sans-serif`; ctx.fillText("，结束。", row.endX + 4, row.y);
      });
      const png = canvas.toDataURL('image/png').split(',')[1];
      renderMs += performance.now() - renderStart;
      const words = await recognizeImage(png);
      for (const row of rows) {
        let text = readPositionedLine(words, row, FONT_SIZE, LINE);
        if (!text) text = await retryRow(row);
        if (!text) throw Error(`OCR 重试后仍未识别${row.location}，已停止本次处理。请核对原题`);
        replacements.set(row.key, (replacements.get(row.key) || '') + text);
      }
      pages.push({ rows: rows.length, width: WIDTH, height: canvas.height });
      rows = [];
    };
    for (const field of fields) {
      if (!field.element.isConnected) throw Error('OCR 期间题目已变化，请重新预览');
      const family = field.element.ownerDocument.defaultView.getComputedStyle(field.element).fontFamily;
      const font = `${FONT_SIZE}px ${family}`;
      ctx.font = font;
      const wrapped = [];
      let line = '';
      for (const char of field.text) {
        if (ctx.measureText(line + char).width > WIDTH - 440 && line) { wrapped.push(line); line = char; }
        else line += char;
      }
      if (line) wrapped.push(line);
      if (!wrapped.length || wrapped.length * LINE + 40 > MAX_HEIGHT) throw Error('单个题目字段过长，无法安全分块');
      if ((rows.length + wrapped.length) * LINE + 40 > MAX_HEIGHT) await flush();
      if (pages.length >= 20) throw Error('OCR 图片数量达到实验上限');
      rows.push(...wrapped.map(text => ({ key: field.key, location: field.location, text, font, family })));
    }
    await flush();
    const result = payload.map((q, i) => ({ ...q, question: replacements.get(`q${i}`) || q.question,
      options: q.options.map((o, j) => ({ ...o, text: replacements.get(`o${i}_${j}`) || o.text })) }));
    if (result.some(q => !q.question || q.question.length > 500 || q.options.some(o => !o.text || o.text.length > 500))) throw Error('OCR 文字长度异常');
    return { payload: result,
      changes: fields.map(f => ({ key: f.key, original: clean(f.text), recognized: replacements.get(f.key) })),
      diagnostics: { fields: fields.length, pages: pages.length, retries, renderMs: Math.round(renderMs), ocrMs,
        totalMs: Math.round(performance.now() - started), hidden: document.hidden } };
  }
  globalThis.__chaoxingLocalOCR = { prepare, supportsLineRetry: true };
})();
