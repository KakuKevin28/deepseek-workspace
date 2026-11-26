const fs = require('node:fs');
const vm = require('node:vm');

const htmlPath = process.argv[2];
const html = fs.readFileSync(htmlPath, 'utf8');
const match = html.match(/<script>([\s\S]*?)<\/script>/);
if (!match) throw new Error('未找到 <script> 标签');
const source = match[1];

const results = [];
function check(name, fn) {
  try {
    results.push({ ok: true, name, detail: fn() });
  } catch (error) {
    results.push({ ok: false, name, detail: error.message });
  }
}
function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const rafQueue = [];
let clock = 0;

const gradient = { addColorStop() {} };
const ctxTarget = {};
const ctx = new Proxy(ctxTarget, {
  get(target, prop) {
    if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
    if (prop === 'measureText') return () => ({ width: 10 });
    if (prop in target) return target[prop];
    return () => {};
  },
  set(target, prop, value) {
    target[prop] = value;
    return true;
  },
});

const canvasHandlers = {};
const canvas = {
  width: 0,
  height: 0,
  style: {},
  getContext: () => ctx,
  addEventListener(type, fn) { (canvasHandlers[type] ||= []).push(fn); },
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 720 }),
  setPointerCapture() {},
};

const windowHandlers = {};
const documentHandlers = {};
const storage = new Map();

const doc = {
  hidden: false,
  getElementById: () => canvas,
  addEventListener(type, fn) { (documentHandlers[type] ||= []).push(fn); },
};

const win = {
  devicePixelRatio: 1,
  addEventListener(type, fn) { (windowHandlers[type] ||= []).push(fn); },
};

const sandbox = {
  document: doc,
  window: win,
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
  },
  performance: { now: () => clock },
  requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
  console,
};

const context = vm.createContext(sandbox);
vm.runInContext(
  'Math.random = (() => { let s = 20260101; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; })();',
  context,
);

function fire(type, payload) {
  for (const fn of windowHandlers[type] || []) fn(payload);
}
function fireDoc(type, payload) {
  for (const fn of documentHandlers[type] || []) fn(payload);
}
function key(name) {
  fire('keydown', { key: name, preventDefault() {} });
}
function frame(ms = 16.7) {
  clock += ms;
  const cbs = rafQueue.splice(0);
  if (!cbs.length) throw new Error('没有排队的 requestAnimationFrame');
  for (const cb of cbs) cb(clock);
}
function frames(count) {
  for (let i = 0; i < count; i++) frame();
}
function snapshot() {
  return win.planeWar.snapshot();
}
function ensurePlaying() {
  const mode = snapshot().mode;
  if (mode === 'ready' || mode === 'over') key('Enter');
  else if (mode === 'paused') key('p');
  assert(snapshot().mode === 'playing', `无法进入游戏：${snapshot().mode}`);
}

check('脚本可加载并注册首帧', () => {
  vm.runInContext(source, context);
  assert(rafQueue.length === 1, '未注册 requestAnimationFrame');
  assert(snapshot().mode === 'ready', `初始状态 ${snapshot().mode}`);
  return '初始 ready';
});

check('Enter 开始游戏', () => {
  key('Enter');
  assert(snapshot().mode === 'playing', `实际 ${snapshot().mode}`);
});

check('自动开火产生子弹', () => {
  frames(12);
  const s = snapshot();
  assert(s.bullets > 0, '子弹数为 0');
  return `子弹 ${s.bullets}`;
});

check('3.5 秒内生成敌机', () => {
  frames(200);
  const s = snapshot();
  assert(s.enemies > 0, '敌机数为 0');
  return `敌机 ${s.enemies}`;
});

check('P 暂停后逻辑冻结', () => {
  key('p');
  const before = snapshot();
  assert(before.mode === 'paused', `实际 ${before.mode}`);
  frames(60);
  const after = snapshot();
  assert(after.score === before.score && after.enemies === before.enemies, '暂停期间仍在推进');
  return '暂停期间分数与敌机数量未变化';
});

check('再按 P 恢复', () => {
  key('p');
  assert(snapshot().mode === 'playing', `实际 ${snapshot().mode}`);
});

check('连续 35 秒运行无异常', () => {
  frames(2100);
  const s = snapshot();
  assert(['playing', 'over'].includes(s.mode), `未知状态 ${s.mode}`);
  return `状态 ${s.mode}，得分 ${s.score}，敌机 ${s.enemies}`;
});

check('Boss 生成与绘制路径无异常', () => {
  ensurePlaying();
  win.planeWar.spawnBoss();
  frames(150);
  const s = snapshot();
  assert(s.boss, 'Boss 未出现');
  return `Boss 在场，敌机 ${s.enemies}`;
});

check('三向弹道具：拾取后火力强化', () => {
  ensurePlaying();
  win.planeWar.spawnPowerup('spread');
  frames(40);
  const s = snapshot();
  assert(s.spread > 0, `spread=${s.spread}`);
  assert(s.powerups === 0, '道具未被拾取');
  frames(20);
  assert(snapshot().bullets >= 3, `子弹数 ${snapshot().bullets}`);
  return `spread ${s.spread.toFixed(1)}s，子弹 ${snapshot().bullets}`;
});

check('护盾道具：满血时转为加分', () => {
  ensurePlaying();
  const before = snapshot();
  assert(before.hp === 3, `起始血量 ${before.hp}`);
  win.planeWar.spawnPowerup('shield');
  frames(40);
  const after = snapshot();
  assert(after.powerups === 0, '护盾未被拾取');
  assert(after.score > before.score, `分数未增加：${before.score} -> ${after.score}`);
  assert(after.hp === 3, `血量异常 ${after.hp}`);
  return `分数 ${before.score} -> ${after.score}`;
});

check('切到后台自动暂停', () => {
  ensurePlaying();
  doc.hidden = true;
  fireDoc('visibilitychange');
  const mode = snapshot().mode;
  doc.hidden = false;
  assert(mode === 'paused', `实际 ${mode}`);
});

check('游戏中点击不打断当前对局', () => {
  ensurePlaying();
  const before = snapshot();
  canvasHandlers.pointerdown[0]({ pointerId: 1, clientX: 240, clientY: 600, preventDefault() {} });
  const after = snapshot();
  assert(after.mode === 'playing', `实际 ${after.mode}`);
  assert(after.score === before.score, '分数被重置');
  return `点击后仍在进行，分数 ${after.score}`;
});

check('拖动指针移动飞机不报错', () => {
  canvasHandlers.pointermove[0]({ clientX: 100, clientY: 500 });
  frames(60);
  canvasHandlers.pointerup[0]({});
  return '正常';
});

check('失焦自动暂停', () => {
  if (snapshot().mode === 'playing') {
    fire('blur', {});
    assert(snapshot().mode === 'paused', `实际 ${snapshot().mode}`);
  }
  return `状态 ${snapshot().mode}`;
});

check('600 帧逻辑耗时在合理范围', () => {
  ensurePlaying();
  const start = process.hrtime.bigint();
  frames(600);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  assert(ms < 3000, `耗时 ${ms.toFixed(0)}ms`);
  return `${ms.toFixed(0)}ms / 600 帧`;
});

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  ->  ${r.detail}` : ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) process.exitCode = 1;
