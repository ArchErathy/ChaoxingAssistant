const copyButton = document.getElementById('copy-id');
const checkButton = document.getElementById('check-ocr');
const result = document.getElementById('ocr-status');

copyButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(chrome.runtime.id);
    result.textContent = '已复制 ID。双击扩展目录中的 OCR工作台.cmd，粘贴后点「一键安装 / 更新 OCR」。';
  } catch {
    result.textContent = '请手动复制扩展 ID ' + chrome.runtime.id;
  }
});

checkButton.addEventListener('click', async () => {
  checkButton.disabled = true;
  result.textContent = '正在连接本地 OCR…';
  try {
    const reply = await chrome.runtime.sendMessage({ type: 'checkOcr' });
    if (!reply?.ok) throw Error(reply?.error || '连接失败，请打开 OCR工作台.cmd 检查注册。');
    result.textContent = '本地 OCR 连接正常 · ' + reply.value.language;
  } catch (error) {
    result.textContent = error.message;
  } finally {
    checkButton.disabled = false;
  }
});
