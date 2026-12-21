import loadBackground from './tools/test-background.cjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const state = new Map();
let handler;
let fetchCount = 0;
const requestBodies = [], destinations = [];
const valid = '{"answers":[{"id":1,"letters":["A"]}],"uncertainIds":[]}';
const uncertainAnswer = '{"answers":[{"id":1,"letters":["A"]}],"uncertainIds":[1]}';
const replies = [
  { finish_reason: 'stop', content: valid },
  { finish_reason: 'stop', content: uncertainAnswer }
];
const notices = [];
let noticePermission = "granted";
const chrome = {
  notifications: { async getPermissionLevel() { return noticePermission; }, async clear() {}, onClicked: { addListener() {} }, async create(id, options) { notices.push({ id, options }); } },
  runtime: { getURL: (path) => 'chrome-extension://test/' + path, onMessage: { addListener(fn) { handler = fn; } }, sendMessage: async () => ({ ok: true, value: { enabled: false } }) },
  storage: { session: {
    async get(key) { return { [key]: state.get(key) }; },
    async set(obj) { for (const [k, v] of Object.entries(obj)) state.set(k, v); },
    async remove(key) { state.delete(key); }
  } },
  tabs: { async get(id) { return { id, url: 'https://mooc1.chaoxing.com/mycourse/studentstudy?chapterId=1' }; },
    onRemoved: { addListener() {} } }
};
const fetch = async (_url, options) => {
  destinations.push(_url);
  fetchCount++;
  requestBodies.push(JSON.parse(options.body));
  const reply = replies.shift();
  assert.ok(reply, '测试模型响应不足');
  return { ok: true, json: async () => ({ choices: [{ finish_reason: reply.finish_reason,
    message: { content: reply.content } }] }) };
};
runInNewContext(loadBackground(join(root, 'background.js')),
  { chrome, fetch, console, setTimeout, clearTimeout, AbortController });
function send(message, sender = {}) {
  return new Promise((resolve) => {
    const keptOpen = handler(message, sender, resolve);
    assert.equal(keptOpen, true);
  });
}
const url = 'https://mooc1.chaoxing.com/mycourse/studentstudy?chapterId=1';
const questions = [{ id: 1, type: '单选题', question: '测试题', options: [{ letter: 'A', text: '正确' }, { letter: 'B', text: '错误' }] }];
assert.equal((await send({ type: 'start', tabId: 7, apiKey: 'test-only', mode: 'quiz', autoSubmit: false })).ok, true);
const status = await send({ type: 'status', tabId: 7 });
assert.equal(status.value.enabled, true);
assert.equal(JSON.stringify(status).includes('test-only'), false, 'Key 不应出现在公开状态');
const contentStatus = await send({ type: 'status' }, { tab: { id: 7, url } });
assert.equal(contentStatus.value.enabled, true, '内容脚本应能在页面刷新后恢复运行状态');
const first = await send({ type: 'answer', questions, signature: '1:abc' }, { tab: { id: 7, url } });
assert.deepEqual(JSON.parse(JSON.stringify(first.value.answers)), [{ id: 1, letters: ['A'] }]);
assert.equal(first.value.autoSubmit, false);
const second = await send({ type: 'answer', questions, signature: '1:abc' }, { tab: { id: 7, url } });
assert.equal(second.ok, false);
assert.match(second.error, /重复调用/);
assert.equal(fetchCount, 1, '同一测验只能调用一次模型');
await send({ type: 'stop', tabId: 7 });
assert.equal((await send({ type: 'status', tabId: 7 })).value.enabled, false);
assert.equal((await send({ type: 'start', tabId: 8, apiKey: '', mode: 'video', speed: 1.5, autoSubmit: true })).ok, true);
const videoStatus = await send({ type: 'status', tabId: 8 });
assert.equal(videoStatus.value.mode, 'video');
assert.equal(videoStatus.value.autoSubmit, false);
assert.equal(videoStatus.value.speed, 1.5);
assert.equal(videoStatus.value.mute, true, '默认静音');
assert.equal((await send({ type: 'setSpeed', tabId: 8, speed: 2 })).value.speed, 2);
assert.equal((await send({ type: 'setSpeed', tabId: 8, speed: 3 })).ok, false);
assert.equal(JSON.stringify(videoStatus).includes('apiKey'), false);
assert.equal((await send({ type: 'answer', questions, signature: '1:def' }, { tab: { id: 8, url } })).ok, false);
assert.equal(fetchCount, 1, '仅视频模式不能调用模型');
assert.equal((await send({ type: 'start', tabId: 9, apiKey: 'test-only', mode: 'quiz', autoSubmit: true })).ok, true);
const uncertain = await send({ type: 'answer', questions, signature: '1:ghi' }, { tab: { id: 9, url } });
assert.equal(uncertain.value.autoSubmit, false, '模型标记不确定时必须转人工核对');
assert.deepEqual(JSON.parse(JSON.stringify(uncertain.value.uncertainIds)), [1]);
assert.equal((await send({ type: 'finish' }, { tab: { id: 9, url } })).value.enabled, false);
assert.equal((await send({ type: 'status', tabId: 9 })).value.enabled, false);
replies.push({ finish_reason: 'stop', content: uncertainAnswer });
assert.equal((await send({ type: 'start', tabId: 10, apiKey: 'test-only', mode: 'course', autoSubmit: true,
  allowUncertainSubmit: true, mute: false })).ok, true);
assert.equal((await send({ type: 'status', tabId: 10 })).value.mute, false, '声音设置应在页面刷新后保留');
const uninterrupted = await send({ type: 'answer', questions, signature: '1:course', chapterTitle: '测试章节' },
  { tab: { id: 10, url } });
assert.equal(uninterrupted.value.autoSubmit, true, '连续模式显式允许后不确定题可自动提交');
assert.equal(requestBodies.at(-1).messages.find(m=>m.role==='user').content.includes('测试章节'), true);
replies.push({ finish_reason: 'length', content: '' }, { finish_reason: 'stop', content: valid });
assert.equal((await send({ type: 'start', tabId: 11, apiKey: 'test-only', mode: 'course', autoSubmit: false })).ok, true);
const retry = await send({ type: 'answer', questions, signature: '1:retry' }, { tab: { id: 11, url } });
assert.equal(retry.ok, true, '输出达到上限时应只重试一次并得到完整答案');
assert.deepEqual(requestBodies.slice(-2).map((body) => body.max_tokens), [16000, 24000]);
replies.push({ finish_reason: 'length', content: '' }, { finish_reason: 'length', content: '' });
assert.equal((await send({ type: 'start', tabId: 12, apiKey: 'test-only', mode: 'course', autoSubmit: true,
  allowUncertainSubmit: true })).ok, true);
const truncated = await send({ type: 'answer', questions, signature: '1:truncated' }, { tab: { id: 12, url } });
assert.equal(truncated.ok, false, '两次截断后不可选择或提交答案');
assert.match(truncated.error, /未完整结束/);

const twoQuestions = [questions[0], { ...questions[0], id: 2 }];
const answerChoice = (answers, uncertainIds = []) =>
  ({ finish_reason: 'stop', content: JSON.stringify({ answers, uncertainIds }) });
const runTwoQuestions = async (tabId, ...outputs) => {
  replies.push(...outputs);
  assert.equal((await send({ type: 'start', tabId, apiKey: 'test-only', mode: 'course', autoSubmit: true })).ok, true);
  return send({ type: 'answer', questions: twoQuestions, signature: 'missing-test' }, { tab: { id: tabId, url } });
};
const firstAnswer = { id: 1, letters: ['A'] };
const secondAnswer = { id: 2, letters: ['B'] };
const recovered = await runTwoQuestions(30, answerChoice([firstAnswer]), answerChoice([secondAnswer], [2]));
assert.equal(recovered.ok, true);
assert.deepEqual(JSON.parse(JSON.stringify(recovered.value.answers)), [firstAnswer, secondAnswer]);
assert.deepEqual(JSON.parse(JSON.stringify(recovered.value.uncertainIds)), [2]);
assert.equal(recovered.value.autoSubmit, false);
const retryPayload = JSON.parse(requestBodies.at(-1).messages.at(-1).content);
assert.deepEqual(retryPayload.questions.map((question) => question.id), [2]);
assert.deepEqual(retryPayload.requiredIds, [2]);
assert.equal((await send({ type: 'status', tabId: 30 })).value.completed, 1);

const incomplete = await runTwoQuestions(31, answerChoice([secondAnswer]), answerChoice([]));
assert.equal(incomplete.ok, false);
assert.match(incomplete.error, /补问后仍缺第 1 题/);
assert.equal((await send({ type: 'status', tabId: 31 })).value.completed, 0);
const beforeDuplicate = fetchCount;
const duplicate = await runTwoQuestions(32, answerChoice([firstAnswer, firstAnswer]));
assert.equal(duplicate.ok, false);
assert.match(duplicate.error, /答案格式异常/);
assert.equal(fetchCount - beforeDuplicate, 1);
const wrongId = await runTwoQuestions(33, answerChoice([firstAnswer]), answerChoice([firstAnswer]));
assert.equal(wrongId.ok, false, '补问时用错题号不能覆盖已校验答案');
assert.equal((await send({ type: 'status', tabId: 33 })).value.completed, 0);

// External models have separate credentials and cannot use the DeepSeek search tool.
const panel = { url: chrome.runtime.getURL('popup.html') };
let permission = false;
chrome.permissions = { contains: async ({origins}) => permission && origins.length === 1 };
const startModel = engine => send({type:'start', mode:'quiz', tabId:44, engine, apiKey:'test-only'}, panel);
assert.equal((await startModel({ provider:'constructor' })).ok, false);
assert.equal((await startModel({ provider:'qwen' })).ok, false);
permission = true;
for (const [engine, endpoint, id] of [
  [{provider:'qwen'}, 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen-plus'],
  [{provider:'silicon',model:'Qwen/Test'}, 'https://api.siliconflow.cn/v1', 'Qwen/Test'],
  [{provider:'router',model:'test/model'}, 'https://openrouter.ai/api/v1', 'test/model'],
  [{provider:'deepseek',model:'deepseek-v4-pro'}, 'https://api.deepseek.com','deepseek-v4-pro'],
  [{effort:'high'}, 'https://api.deepseek.com','deepseek-flash']
]) {
  const started = await startModel(engine);
  assert.equal(started.ok,true,started.error);
  const prior = destinations.length;
  replies.push({finish_reason:'stop',content:'\x60\x60\x60json\n'+uncertainAnswer+'\n\x60\x60\x60'});
  const result = await send({type:'answer',questions,signature:'model-test'}, {tab:{id:44,url}});
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(destinations.slice(prior),[endpoint+'/chat/completions']);
  const body = requestBodies.at(-1);
  assert.equal(body.model,id);
  if (!id.startsWith('deepseek-')) assert.equal('thinking' in body || 'reasoning_effort' in body,false);
  if (engine.effort) assert.equal(body.reasoning_effort,engine.effort);
  await send({type:'stop',tabId:44});
}
console.log('通过：多服务路由、权限拒绝、模型参数、JSON 代码块');

// Synthetic one-pixel PNG. Only an opted-in Flash job may receive image parts.
const data = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const startVision = (vision,engine={}) => send({type:'start',tabId:45,mode:'quiz',apiKey:'test-only',vision,engine},panel);
const imageRequest = images => send({type:'answer',questions,signature:'img',images},{tab:{id:45,url}});
const images = [{id:1,letter:'B',data},{id:1,line:1,data}];
const beforeVision = fetchCount;
assert.equal((await startVision(true,{provider:'qwen'})).ok,false);
assert.equal((await startVision(true,{model:'deepseek-v4-pro'})).ok,false);
assert.equal((await startVision(false)).ok,true);
assert.equal((await imageRequest(images)).ok,false);
await send({type:'stop',tabId:45});
assert.equal((await startVision(true)).ok,true);
for (const invalid of [[{id:1,data:'https://example.org/test.png'}],[{id:3,data}],
  [{id:1,letter:'Z',data}],Array(13).fill(images[0])]) {
  assert.equal((await imageRequest(invalid)).ok,false);
}
assert.equal(fetchCount,beforeVision);
replies.push({finish_reason:'stop',content:valid});
const visionResult=await imageRequest(images);
assert.equal(visionResult.ok,true,visionResult.error);
const parts=requestBodies.at(-1).messages.at(-1).content;
assert.deepEqual(parts.map(p=>p.type),['text','text','image_url','text','image_url']);
assert.match(parts[1].text,/选项 B/);
assert.match(parts[3].text,/文字行 1/);
assert.equal(parts[2].image_url.url,data);
assert.equal(parts[2].image_url.detail,'high');
assert(!JSON.stringify(state.get('tab_45')).includes('base64'));
await send({type:'stop',tabId:45});
console.log('通过：视觉启用限制、图片数量与来源、题号和选项绑定、会话不保存图片');

let content = readFileSync(join(root, 'content.js'), 'utf8');
content = content.replace(/\}\)\(\);\s*$/, 'window.__test = { step, afterVideo, leaveMaterials, nextUnit, setMode: mode => {state={mode}}, incompleteWarning, clickOption, playVideo, playSectionVideos, isBuffering, restartStalledPlayback, progressMoved, findVideo, applySpeed, skipCompletedVideos };})();');
const win = {};
let playAttempts = 0;
const video = {
  isConnected: true, readyState: 3, currentTime: 0, paused: true,
  closest: () => null,
  get ended() { return this.currentTime >= 1; },
  async play() {
    playAttempts++;
    if (playAttempts === 1) throw Error('The play() request was interrupted by a call to pause()');
    this.paused = false;
    this.currentTime = 1;
  }
};
let activeVideo = video;
let simulatedTicks = 0;
const visibleElement = (element) => {
  element.isConnected = true;
  element.getClientRects = () => [{}];
  element.ownerDocument = { defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) } };
  return element;
};
visibleElement(video);
const cards = { querySelectorAll: (selector) => selector.startsWith('video') ? [activeVideo] : [] };
const frame = visibleElement({ contentDocument: cards });
const staleFrame = visibleElement({ contentDocument: { querySelectorAll: () => [video] } });
staleFrame.getClientRects = () => [];
const document = {
  querySelectorAll: (selector) => selector.startsWith('iframe[src*="/knowledge/cards"]') ? [staleFrame, frame] : [],
  querySelector: () => null
};
const noticeSender = { tab: { id: 88, url } };
await send({type:'start',tabId:88,mode:'video'});
assert.equal((await send({type:'playbackPaused'},noticeSender)).value.notified,true);
assert.equal((await send({type:'playbackPaused'},noticeSender)).value.notified,false);
assert.equal(notices.length,1);
await send({type:'stop',tabId:88});
assert.match(state.get('tab_88').status, /手动暂停/);
assert.equal((await send({type:'playbackPaused'},noticeSender)).value.notified,false);
assert.equal((await send({type:'playbackPaused'},{tab:{id:88,url:'https://example.com'}})).ok,false);
console.log('通过：通知创建、限频、停止后不通知、来源校验');

const stateBeforeTest = JSON.stringify([...state]);
const fetchBeforeTest = fetchCount;
const popupSender = { url: 'chrome-extension://test/popup.html' };
assert.equal((await send({type:'testNotification'},popupSender)).value.sent,true);
assert.equal(notices.at(-1).id,'notification-test');
assert.equal(JSON.stringify([...state]),stateBeforeTest,'测试通知不得修改运行状态');
assert.equal(fetchCount,fetchBeforeTest,'测试通知不得调用 AI');
assert.equal((await send({type:'testNotification'},noticeSender)).ok,false);
noticePermission='denied';
assert.equal((await send({type:'testNotification'},popupSender)).ok,false);
noticePermission='granted';
console.log('通过：独立测试通知、拒绝网页来源、权限错误、运行状态保持不变');

await send({type:'start',tabId:91,mode:'course',apiKey:'test-only',quizLimit:30});
assert.equal(state.get('tab_91').quizLimit,30);
assert.equal((await send({type:'start',tabId:92,mode:'course',apiKey:'test-only',quizLimit:0})).ok,false);
state.get('tab_91').completed=30;
const limited=await send({type:'answer',questions,signature:'limit-test'},{tab:{id:91,url}});
assert.equal(limited.ok,false);
assert.match(limited.error,/30 份上限/);
const beforeError=notices.length;
assert.equal((await send({type:'runError',reason:limited.error},{tab:{id:91,url}})).value.notified,true);
assert.equal(state.get('tab_91').enabled,false);
assert.equal(state.get('tab_91').apiKey,'');
assert.equal(notices.at(-1).id,'task-stopped-91');
await send({type:'runError',reason:limited.error},{tab:{id:91,url}});
assert.equal(notices.length,beforeError+1,'同一停止错误不重复通知');
console.log('通过：可选份数上限、到限拒绝请求、停止通知与状态清理');

runInNewContext(content, { window: win, document, chrome, console, URL, location: {href:url},
  setTimeout: (fn) => setTimeout(() => {
    if (activeVideo !== video) {
      simulatedTicks++;
      if (simulatedTicks === 1) activeVideo.currentTime = 1;
      if (simulatedTicks === 2) activeVideo.paused = true;
    }
    fn();
  }, 0), clearTimeout });
await win.__test.playVideo();
assert.equal(playAttempts, 2, '播放器初始化打断首次 play 时应重试');
video.currentTime = 0;
video.paused = true;
video.readyState = 0;
let playerClicks = 0;
const button = { click() { playerClicks++; video.paused = false; video.currentTime = 1; } };
video.closest = () => ({ querySelector: () => button, classList: { contains: () => true } });
await win.__test.playVideo();
assert.equal(playerClicks, 1, '应优先通过播放器控件启动视频');
assert.equal(playAttempts, 2, '播放器控件成功时不应重复调用底层 play');
let resumeClicks = 0;
activeVideo = visibleElement({
  isConnected: true, readyState: 3, currentTime: 0, paused: false,
  get ended() { return this.currentTime >= 2; },
  closest() { return { classList: { contains: () => true },
    querySelector: () => ({ click() { resumeClicks++; activeVideo.paused = false; activeVideo.currentTime = 2; } }) }; }
});
await win.__test.playVideo();
assert.equal(resumeClicks, 1, '播放期间暂停时应在下一次检查恢复');
assert.equal(win.__test.progressMoved(20, 100), true, '回退后继续播放也应算进度');
assert.equal(win.__test.progressMoved(100.01, 100), false);
assert.equal(win.__test.findVideo(), activeVideo, '监测应选当前可见课程框架中的视频');
// A real player can start, briefly buffer, and continue without firing a new play event.
{
  const savedVideo = activeVideo;
  const playbackWindow = {};
  const messages = [];
  let clock = 100000;
  let tick = 0;
  activeVideo = visibleElement({
    readyState: 4, paused: false, currentTime: 0, closest: () => null,
    get ended() { return tick >= 7; }
  });
  runInNewContext(content, {
    window: playbackWindow, document, chrome, URL, location: { href: url },
    console: { log: (_, message) => messages.push([tick, message]) },
    Date: { now: () => clock },
    setTimeout: fn => setTimeout(() => {
      tick++;
      clock += tick === 2 ? 8000 : 1000;
      activeVideo.seeking = tick === 3;
      if (tick !== 2) activeVideo.currentTime++;
      fn();
    }, 0), clearTimeout
  });
  await playbackWindow.__test.playVideo();
  activeVideo = savedVideo;
  assert.deepEqual(messages, [
    [0, '正在等待播放器就绪'], [1, '视频播放中，目标速度 1×'],
    [2, '视频缓冲不足，等待网络继续加载'], [4, '视频播放中，目标速度 1×']
  ], '恢复后应清除过期的缓冲提示，连续播放时不重复上报');
}
const speedVideo = { playbackRate: 1 };
win.__test.applySpeed(speedVideo, 1.5);
assert.equal(speedVideo.playbackRate, 1.5, '所选倍速应应用到播放器');
win.__test.applySpeed(speedVideo, 3);
assert.equal(speedVideo.playbackRate, 1.5, '不支持的倍速不能写入播放器');
const units = [true, true, true, false];
let unitIndex = 0;
const skipped = await win.__test.skipCompletedVideos(() => '视频', async () => units[unitIndex],
  async () => { unitIndex++; }, () => `unit-${unitIndex}`, async () => {});
assert.equal(skipped, 3, '应连续跳过三个已完成任务点');
assert.equal(unitIndex, 3, '应停在首个未完成视频');
let repeatedMoves = 0;
await assert.rejects(() => win.__test.skipCompletedVideos(() => '视频', async () => true,
  async () => { repeatedMoves++; }, () => 'same-unit', async () => {}), /未前进/);
assert.equal(repeatedMoves, 1, '目录未前进时不能重复点击');
assert.equal(win.__test.isBuffering({ readyState: 2, buffered: { length: 1, start: () => 0, end: () => 21 } }, 20), true,
  '播放中但缓冲不足时不应反复调用 play');
assert.equal(win.__test.isBuffering({ readyState: 4, buffered: { length: 1, start: () => 0, end: () => 30 } }, 20), false);
assert.equal(win.__test.isBuffering({ readyState: 4, buffered: { length: 2,
  start: (i) => i === 0 ? 0 : 40, end: (i) => i === 0 ? 15 : 60 } }, 20), true,
  '末尾虽有缓冲但当前位置落在缺口时应判为缓冲不足');
let stalledPauses = 0;
let stalledPlays = 0;
const stalledVideo = { paused: false, seeking: false, closest: () => null,
  pause() { stalledPauses++; this.paused = true; },
  play() { stalledPlays++; this.paused = false; } };
assert.equal(win.__test.restartStalledPlayback(stalledVideo), true);
assert.equal(stalledPauses, 1);
assert.equal(stalledPlays, 1, '有缓冲却停滞时应做一次暂停后续播');
const firstVideo = visibleElement({ id: 'first' });
const secondVideo = visibleElement({ id: 'second' });
const innerFrame = visibleElement({ contentDocument: { querySelectorAll: (selector) =>
  selector.startsWith('video') ? [secondVideo] : [] } });
const taskA = { classList: { contains: () => true }, querySelectorAll: (selector) =>
  selector.startsWith('video') ? [firstVideo] : [] };
const taskB = { classList: { contains: () => false }, querySelectorAll: (selector) =>
  selector === 'iframe' ? [innerFrame] : [] };
const taskC = { classList: { contains: () => false }, querySelectorAll: (selector) =>
  selector.startsWith('video') ? [activeVideo] : [] };
cards.querySelectorAll = (selector) => selector === '#pageDiv .videoContainer'
  ? [taskA, taskB, taskC] : selector.startsWith('video') ? [activeVideo] : [];
assert.equal(win.__test.findVideo(1), secondVideo, '应定位第二个任务内嵌框架的视频');
assert.equal(win.__test.findVideo(2), activeVideo, '应定位第三个任务的视频');
const playedTasks = [];
const sectionCount = await win.__test.playSectionVideos(() => [taskA, taskB, taskC], async (index) => {
  playedTasks.push(index);
  assert.equal(win.__test.findVideo(index), index === 1 ? secondVideo : activeVideo);
});
assert.equal(sectionCount, 2);
assert.deepEqual(playedTasks, [1, 2], '同节多个视频应按顺序播放，且不依赖延迟的完成标记');
let lateMark = false;
let latePlayCalls = 0;
const lateVideo = visibleElement({
  isConnected: true, readyState: 4, currentTime: 0, paused: true,
  ended: false, playbackRate: 1, closest: () => null,
  async play() { latePlayCalls++; this.paused = false; this.currentTime = 1; lateMark = true; }
});
const lateTask = { classList: { contains: () => lateMark }, querySelectorAll: (selector) =>
  selector.startsWith('video') ? [lateVideo] : [] };
cards.querySelectorAll = (selector) => selector === '#pageDiv .videoContainer'
  ? [taskA, lateTask] : selector.startsWith('video') ? [lateVideo] : [];
await win.__test.playVideo(1);
assert.equal(latePlayCalls, 1, '平台延迟确认完成时应中止重播并转入下一任务');
await win.__test.playVideo(1);
assert.equal(latePlayCalls, 1, '已标记完成的视频不应再次启动');
let allCompletePlays = 0;
assert.equal(await win.__test.playSectionVideos(() => [taskA, lateTask], async () => { allCompletePlays++; }), 0);
assert.equal(allCompletePlays, 0, '连续模式遇到已完成的整节视频应直接进入测验');
assert.equal(win.__test.incompleteWarning('您还有未做完的 单选题 ，确认提交吗？'), true);
assert.equal(win.__test.incompleteWarning('确定提交吗？'), false);
const input = { checked: true };
let clicks = 0;
const element = {
  isConnected: true, matches: () => false, querySelector: () => input,
  getAttribute: () => null, scrollIntoView() {}, click() { clicks++; input.checked = !input.checked; }
};
await win.__test.clickOption({ letter: 'A', element }, 1, true);
assert.equal(clicks, 0, '已选选项不能重复点击');
input.checked = false;
await win.__test.clickOption({ letter: 'A', element }, 1, true);
assert.equal(input.checked, true);
assert.equal(clicks, 1);
console.log('通过：Key 隐藏、答题限流、截断后一次重试、不确定题开关、章节语境、倍速、连续跳过、同节多视频、完成标记延迟、停滞续播、缓冲缺口、选项核验');

// Same card index can be a PDF, a quiz or a video. The chapter URL can lag behind.
let unit = 1, selected = 1, titles = ['课程视频', '参考资料'], required = false;
const navigated = [];
function renderUnit(chapter, index) {
  unit = chapter;
  selected = index;
  frame.src = url + '&knowledgeid=' + unit + '&num=' + index;
  cards.URL = frame.src;
  cards.readyState = 'complete';
}
renderUnit(1,1);
frame.getAttribute = () => frame.src;
cards.querySelector = () => null;
cards.querySelectorAll = () => required ? [{ closest: () => null, getAttribute: () => '任务点' }] : [];
document.querySelectorAll = selector => {
  if (selector.startsWith('iframe')) return [frame];
  if (selector.startsWith('li[id')) return titles.map((title,i) => visibleElement({
    title, id: 'dct'+(i+1), classList:{contains: c=>c==='active' && selected===i},
    click() { navigated.push(title); renderUnit(unit,i); }
  }));
  if (selector.startsWith('#coursetree')) return [1,2,3,4].map(n => ({
    parentElement:{ id:'cur'+n, classList:{ contains:()=>unit===n } },
    scrollIntoView(){}, click(){
      navigated.push(n);
      if (n === 4) titles = ['章节测验'];
      renderUnit(n,0);
    }
  }));
  return [];
};
win.__test.setMode('course');
assert.equal(win.__test.step(),'资料');
required = true;
await assert.rejects(win.__test.leaveMaterials(), /未完成任务点/);
required = false;
await win.__test.leaveMaterials();
assert.equal(win.__test.step(),'视频');
await win.__test.afterVideo();
await win.__test.afterVideo();
titles.push('章节测验');
await win.__test.afterVideo();
assert.equal(selected,2);
assert.equal(win.__test.step(),'章节测验');
await win.__test.nextUnit();
assert.equal(win.__test.step(),'章节测验');
assert.deepEqual(navigated, ['课程视频',2,3,'章节测验',4]);
titles = ['视频','章节测验'];
assert.equal(win.__test.step(),'视频');
await win.__test.afterVideo();
assert.equal(win.__test.step(),'章节测验');
console.log('通过：资料页起步、任务点保护、连续同类小节、第三页签测验、独立测验和旧双页签');
