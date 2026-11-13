(() => {
  const WIDTH = 2000, FONT_SIZE = 40, LINE = 62, MAX_HEIGHT = 2300;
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
      const title = sourceFor(q);
      if (isEncrypted(title)) fields.push({ key: `q${i}`, text: payload[i].question, element: title });
      q.options.forEach((option, j) => {
        const element = sourceFor(q, option);
        if (isEncrypted(element)) fields.push({ key: `o${i}_${j}`, text: payload[i].options[j].text, element });
      });
    });
    return fields;
  }
  function mergeWords(rows, words) {
    if (!Array.isArray(words) || words.length > 10000 || words.some(w => typeof w.text !== 'string' || w.text.length > 500 ||
        ![w.x, w.y, w.width, w.height].every(Number.isFinite) || w.width < 0 || w.height < 0)) throw Error('OCR 返回的文字坐标异常');
    const fields = new Map();
    for (const row of rows) {
      const text = words.filter(w => w.x >= (row.x || 40) - 10 && (!row.endX || w.x + w.width <= row.endX + 10) && Math.abs(w.y + w.height / 2 - (row.y + FONT_SIZE / 2)) < LINE / 2)
        .sort((a, b) => a.x - b.x).map(w => w.text).join('');
      if (!text.trim()) throw Error(`OCR 有文字行未识别（${row.key}，${row.text.length} 字符），已保留原题并停止本次处理`);
      fields.set(row.key, (fields.get(row.key) || '') + text);
    }
    return fields;
  }
  async function prepare(questions, payload, recognize, cancelled = () => false) {
    const started = performance.now();
    const fields = collectFields(questions, payload);
    if (!fields.length) return { payload, diagnostics: { fields: 0, pages: 0, renderMs: 0, ocrMs: 0, totalMs: 0, hidden: document.hidden }, changes: [] };
    for (const doc of new Set(fields.map(f => f.element.ownerDocument))) {
      await doc.fonts.ready;
      if (![...doc.fonts].some(font => /font-cxsecret/i.test(font.family) && font.status === 'loaded')) throw Error('替换字体尚未成功加载，请稍后重试');
    }
    const pages = [], replacements = new Map();
    let rows = [], ocrMs = 0, renderMs = 0;
    const doc = fields[0].element.ownerDocument;
    const canvas = doc.createElement('canvas');
    canvas.width = WIDTH;
    let ctx = canvas.getContext('2d');
    if (!ctx) throw Error('当前页面无法生成 OCR 图片');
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
      const reply = await recognize(png);
      if (cancelled()) throw Error('已停止 OCR');
      const values = mergeWords(rows, reply.words);
      for (const [key, text] of values) replacements.set(key, text);
      ocrMs += Number(reply.elapsedMs || 0);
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
      rows.push(...wrapped.map(text => ({ key: field.key, text, font })));
    }
    await flush();
    const result = payload.map((q, i) => ({ ...q, question: replacements.get(`q${i}`) || q.question,
      options: q.options.map((o, j) => ({ ...o, text: replacements.get(`o${i}_${j}`) || o.text })) }));
    if (result.some(q => !q.question || q.question.length > 500 || q.options.some(o => !o.text || o.text.length > 500))) throw Error('OCR 文字长度异常');
    return { payload: result,
      changes: fields.map(f => ({ key: f.key, original: clean(f.text), recognized: replacements.get(f.key) })),
      diagnostics: { fields: fields.length, pages: pages.length, renderMs: Math.round(renderMs), ocrMs,
        totalMs: Math.round(performance.now() - started), hidden: document.hidden } };
  }
  globalThis.__chaoxingLocalOCR = { prepare, mergeWords };
})();
