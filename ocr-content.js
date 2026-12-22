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
  // The question wrapper can use a normal font even when its inner text uses
  // a replacement font. Keep the complete stem, but draw with the text node's font.
  function fieldFont(root, text) {
    if (isEncrypted(root)) return root;
    const scan = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const content = clean(text);
    for (let node = scan.nextNode(); node; node = scan.nextNode()) {
      const el = node.parentElement;
      const part = clean(node.textContent);
      if (!el || !part || !content.includes(part) || !el.getClientRects().length) continue;
      if (isEncrypted(el) && el.ownerDocument.defaultView.getComputedStyle(el).visibility === 'visible') return el;
    }
    return null;
  }
  function collectFields(questions, payload) {
    const fields = [];
    questions.forEach((q, i) => {
      const number = q.number ?? i + 1;
      const title = fieldFont(sourceFor(q), payload[i].question);
      if (title) fields.push({ key: `q${i}`, location: `第 ${number} 题题干`, text: payload[i].question, element: title });
      q.options.forEach((option, j) => {
        const { letter, text } = payload[i].options[j];
        const element = fieldFont(sourceFor(q, option), text);
        if (element) fields.push({ key: `o${i}_${j}`, location: `第 ${number} 题 ${letter} 选项`, text, element });
      });
    });
    return fields;
  }
  function validateWords(words) {
    if (!Array.isArray(words) || words.length > 10000 || words.some(w => !w || typeof w.text !== 'string' || w.text.length > 500 ||
        ![w.x, w.y, w.width, w.height].every(Number.isFinite) || w.width < 0 || w.height < 0)) throw Error('OCR 返回的文字坐标异常');
  }
  // Only retain source text when removing the page font leaves the same visible glyph.
  function glyphChecker(doc) {
    const canvas = doc.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('当前页面无法核对字体');
    const cache = new Map();
    function draw(char, family) {
      ctx.clearRect(0, 0, 64, 64);
      ctx.font = `${FONT_SIZE}px ${family}`;
      ctx.fillText(char, 6, 46);
      return new Uint32Array(ctx.getImageData(0, 0, 64, 64).data.buffer);
    }
    return (char, family) => {
      if (/\s/u.test(char)) return true;
      const key = family + '\n' + char;
      if (!cache.has(key)) {
        const fallback = family.split(',').filter(name => !/font-cxsecret/i.test(name)).join(',') || 'sans-serif';
        const pixels = draw(char, family);
        const reference = draw(char, fallback);
        cache.set(key, pixels.some(Boolean) && pixels.every((value, i) => value === reference[i]));
      }
      return cache.get(key);
    };
  }
  function readPositionedLine(words, row, size, lineHeight, ctx, position = row) {
    const line = words.filter(w => w.x >= position.x - 10 && w.x + w.width <= position.endX + 10 &&
      Math.abs(w.y + w.height / 2 - (position.y + size / 2)) < lineHeight / 2);
    // Use glyph locations, so OCR merging brackets into a zero or splitting one Han
    // character cannot shift the rest of the text by one position.
    const chars = [];
    for (const word of line) {
      const letters = Array.from(word.text.trim());
      letters.forEach((text, index) => {
        chars.push({ text, center: word.x + word.width * (index + 0.5) / letters.length });
      });
    }
    ctx.font = position.font;
    let source = '', output = '', left = position.x;
    for (const char of row.text) {
      source += char;
      const right = position.x + ctx.measureText(source).width;
      if (row.preserved.has(char)) output += char;
      else {
        const hits = chars.filter(item => item.center >= left && item.center < right);
        if (hits.length !== 1 || (/\p{Script=Han}/u.test(char) && !/\p{Script=Han}/u.test(hits[0].text))) return '';
        output += hits[0].text;
      }
      left = right;
    }
    return output;
  }
  function renderRetry(doc, row) {
    const canvas = doc.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('当前页面无法生成 OCR 图片');
    const single = [...row.text].length === 1;
    const size = Math.min(76, Math.floor(FONT_SIZE * 1440 / Math.max(1, row.endX - row.x)));
    const lineHeight = size + 32;
    const font = `bold ${size}px ${row.family}`;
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
    const positions = Array.from({ length: copies }, (_, i) => ({ x, endX, y: 40 + i * lineHeight, font }));
    for (const position of positions) {
      ctx.font = anchorFont;
      ctx.fillText(prefix, 48, position.y);
      ctx.fillText(suffix, endX + 32, position.y);
      ctx.font = font;
      ctx.fillText(row.text, x, position.y);
    }
    return { png: canvas.toDataURL('image/png').split(',')[1], positions, size, lineHeight };
  }
  async function prepare(questions, payload, recognize, cancelled = () => false, fallback = null) {
    const started = performance.now();
    const fields = collectFields(questions, payload);
    if (!fields.length) return { payload, diagnostics: { fields: 0, preservedFields: 0, pages: 0, retries: 0, renderMs: 0, ocrMs: 0, totalMs: 0, hidden: document.hidden }, changes: [] };
    for (const doc of new Set(fields.map(f => f.element.ownerDocument))) {
      await doc.fonts.ready;
      if (![...doc.fonts].some(font => /font-cxsecret/i.test(font.family) && font.status === 'loaded')) throw Error('替换字体尚未成功加载，请稍后重试');
    }
    const pages = [], replacements = new Map();
    let rows = [], ocrMs = 0, renderMs = 0, retries = 0;
    let doc, canvas, ctx, unchanged;
    let preservedFields = 0;
    let offline = false;
    const recognizeImage = async png => {
      if (cancelled()) throw Error('已停止 OCR');
      if (offline) return [];
      let reply;
      try { reply = await recognize(png); }
      catch (error) {
        if (!fallback || cancelled()) throw error;
        offline = true;
        return [];
      }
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
      const texts = positions.map(position => readPositionedLine(words, row, size, lineHeight, ctx, position));
      if (positions.length === 1) return texts[0];
      const chars = texts.filter(text => [...text].length === 1);
      return chars.length >= 2 && chars.every(char => char === chars[0]) ? chars[0] : '';
    };
    // Compare repeated glyphs only within the same document and font.
    const glyphs = new WeakMap();
    let conflicts = 0;
    const checkRepeated = async (row, text) => {
      let seen = glyphs.get(doc);
      if (!seen) glyphs.set(doc, seen = new Map());
      const original = [...row.text], recognized = [...text];
      for (const [i, char] of original.entries()) {
        if (row.preserved.has(char) || !/\p{Script=Han}/u.test(char)) continue;
        const key = row.family + '\n' + char;
        let record = seen.get(key);
        if (!record) {
          record = { value: recognized[i], verified: false, positions: [] };
          seen.set(key, record);
        }
        record.positions.push({ recognized, i });
        if (record.value === recognized[i]) continue;
        if (!record.verified) {
          const single = await retryRow({ ...row, text: char, x: 0, endX: FONT_SIZE });
          if (!single || (single !== record.value && single !== recognized[i]))
            throw Error('OCR 同字结果冲突，请核对' + row.location);
          record.value = single;
          record.verified = true;
          conflicts++;
          for (const item of record.positions) item.recognized[item.i] = single;
        }
        recognized[i] = record.value;
      }
      return recognized;
    };
    const segments = new Map();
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
        let text = readPositionedLine(words, row, FONT_SIZE, LINE, ctx);
        if (!text && !offline && (retries < MAX_RETRIES || !fallback)) text = await retryRow(row);
        if (!text && fallback) {
          if (!segments.has(row.key)) segments.set(row.key, []);
          segments.get(row.key).push([fallback(row, canvas)]);
          continue;
        }
        if (!text) throw Error(`OCR 重试后仍未识别${row.location}，已停止本次处理。请核对原题`);
        if (!segments.has(row.key)) segments.set(row.key, []);
        segments.get(row.key).push(await checkRepeated(row, text));
      }
      pages.push({ rows: rows.length, width: WIDTH, height: canvas.height });
      rows = [];
    };
    for (const field of fields) {
      if (cancelled()) throw Error('已停止 OCR');
      if (!field.element.isConnected) throw Error('OCR 期间题目已变化，请重新预览');
      if (field.element.ownerDocument !== doc) {
        await flush();
        doc = field.element.ownerDocument;
        canvas = doc.createElement('canvas');
        canvas.width = WIDTH;
        ctx = canvas.getContext('2d');
        if (!ctx) throw Error('当前页面无法生成 OCR 图片');
        unchanged = glyphChecker(doc);
      }
      const family = doc.defaultView.getComputedStyle(field.element).fontFamily;
      const unique = new Set(field.text);
      const preserved = new Set([...unique].filter(char => unchanged(char, family)));
      if (unique.size === preserved.size) {
        replacements.set(field.key, field.text);
        preservedFields++;
        continue;
      }
      // Heavier strokes reduce false splits between a radical and the rest of a character.
      const font = `bold ${FONT_SIZE}px ${family}`;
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
      rows.push(...wrapped.map((text, index) => ({ line: index + 1, key: field.key, location: field.location, text, font, family, preserved })));
    }
    await flush();
    for (const [key, lines] of segments) replacements.set(key, lines.map(chars => chars.join('')).join(''));
    if (fields.some(field => !field.element.isConnected)) throw Error('OCR 期间题目已变化，请重新预览');
    const result = payload.map((q, i) => ({ ...q, question: replacements.get(`q${i}`) || q.question,
      options: q.options.map((o, j) => ({ ...o, text: replacements.get(`o${i}_${j}`) || o.text })) }));
    if (result.some(q => !q.question || q.question.length > 500 || q.options.some(o => !o.text || o.text.length > 500))) throw Error('OCR 文字长度异常');
    return { payload: result,
      changes: fields.map(f => ({ key: f.key, original: clean(f.text), recognized: replacements.get(f.key) })),
      diagnostics: { fields: fields.length - preservedFields, preservedFields, pages: pages.length, retries, conflicts, renderMs: Math.round(renderMs), ocrMs,
        totalMs: Math.round(performance.now() - started), hidden: document.hidden } };
  }
  function pictures(element) {
    if (!element) return [];
    return [...(element.matches('img') ? [element] : element.querySelectorAll('img'))].filter(img => {
      const style = img.ownerDocument.defaultView.getComputedStyle(img);
      return img.isConnected && img.getClientRects().length && style.visibility === 'visible' &&
        style.opacity !== '0' && !img.closest('[hidden],[aria-hidden=true],button,[contenteditable=true]');
    });
  }

  async function raster(img, cancelled) {
    const src = img.currentSrc || img.src;
    if (!src) throw Error('图片未加载');
    let timer;
    const decode = asset => Promise.race([asset.decode(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('图片加载超时')), 5000);
    })]).finally(() => clearTimeout(timer));
    function draw(asset) {
      if (cancelled() || !img.isConnected || src !== (img.currentSrc || img.src)) throw Error('题图已变化');
      if (!asset.naturalWidth || !asset.naturalHeight) throw Error('图片无法读取');
      const scale = Math.min(1, 1600 / Math.max(asset.naturalWidth, asset.naturalHeight));
      const surface = img.ownerDocument.createElement('canvas');
      surface.width = Math.max(1, Math.round(asset.naturalWidth * scale));
      surface.height = Math.max(1, Math.round(asset.naturalHeight * scale));
      const brush = surface.getContext('2d');
      brush.fillStyle = '#fff';
      brush.fillRect(0, 0, surface.width, surface.height);
      brush.drawImage(asset, 0, 0, surface.width, surface.height);
      return surface.toDataURL('image/png');
    }
    await decode(img);
    try { return draw(img); } catch (error) {
      // Some public course images allow anonymous CORS but were embedded without crossorigin.
      if (error.name !== 'SecurityError' || !/^https:\/\/([\w-]+\.)*chaoxing\.com\//i.test(src)) throw error;
      const copy = new Image();
      copy.crossOrigin = 'anonymous';
      copy.referrerPolicy = 'no-referrer';
      copy.src = src;
      await decode(copy);
      return draw(copy);
    }
  }

  async function prepareBatch(questions, payload, recognize, cancelled, { useOcr = true, vision = false, preview = false, chapterQuiz = false } = {}) {
    const images = [], pending = [];
    let size = 0;
    const add = image => {
      size += image.data.length;
      // Bound memory before sending the quiz to the worker. It validates every request separately.
      if (chapterQuiz) {
        if (images.length >= 72 || size > 24 * 1024 * 1024)
          throw Error('本测验局部图超过' + (images.length >= 72 ? ' 72 张' : ' 24 MiB') + '，请检查本地 OCR 或手动核对');
      } else if (images.length >= 12 || size > 8 * 1024 * 1024) {
        throw Error('本批局部图超过' + (images.length >= 12 ? ' 12 张' : ' 8 MiB') + '，请分批处理或手动核对');
      }
      images.push(image);
    };
    for (const [i, q] of questions.entries()) {
      for (const option of [null, ...q.options]) {
        const root = option ? (option.textElement || option.element) : (q.imageRoot || q.titleElement);
        for (const img of pictures(root)) {
          const where = '第 ' + (q.number ?? i + 1) + ' 题' + (option ? '选项 ' + option.letter : '题干');
          if (!preview && !vision) throw Error(where + '含图片，请启用 Flash 视觉识别或手动核对');
          pending.push({ img, id: i + 1, letter: option?.letter, where });
        }
      }
    }
    const fallback = vision && !preview ? (row, canvas) => {
      const [, index, option] = /^[qo](\d+)(?:_(\d+))?$/.exec(row.key);
      const crop = canvas.ownerDocument.createElement('canvas');
      const x = Math.max(0, Math.floor(row.x) - 3);
      crop.width = Math.ceil(row.endX) - x + 3;
      crop.height = LINE;
      crop.getContext('2d').drawImage(canvas, x, row.y - 8, crop.width, LINE, 0, 0, crop.width, LINE);
      add({ id: Number(index) + 1, letter: payload[index].options?.[option]?.letter,
        line: row.line, data: crop.toDataURL('image/png') });
      return '【见文字行图' + row.line + '】';
    } : null;
    const result = useOcr ? await prepare(questions, payload, recognize, cancelled, fallback)
      : { payload, diagnostics: { fields: 0, totalMs: 0 } };
    result.diagnostics.pictures = pending.length;
    if (preview) return result;
    for (const { img, id, letter, where } of pending) {
      if (cancelled()) throw Error('已停止');
      let data;
      try { data = await raster(img, cancelled); }
      catch { throw Error(where + '的图片未加载或不允许读取，请手动核对'); }
      add({id, letter, data});
    }
    if (cancelled()) throw Error('已停止');
    return { ...result, images };
  }
  globalThis.__chaoxingLocalOCR = { prepare, prepareBatch, pictures, supportsLineRetry: true };
})();
