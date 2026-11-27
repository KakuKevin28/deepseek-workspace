const fs = require('node:fs');
const vm = require('node:vm');

const htmlPath = process.argv[2];
if (!htmlPath) {
  console.error('用法: node smoke.test.cjs <index.html>');
  process.exit(2);
}

const html = fs.readFileSync(htmlPath, 'utf8');
const match = html.match(/<script>([\s\S]*?)<\/script>/);
if (!match) throw new Error('未找到 <script> 标签');
const source = match[1];

const BEST_KEY = 'racingMiniBest';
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

const gradient = { addColorStop() {} };
const ctxTarget = {};
let drawCalls = 0;   // 画布绘制调用计数：render 被删掉时这里不会增长
const ctx = new Proxy(ctxTarget, {
  get(target, prop) {
    if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
    if (prop === 'measureText') return () => ({ width: 10 });
    if (prop in target) return target[prop];
    return () => { drawCalls += 1; };
  },
  set(target, prop, value) {
    target[prop] = value;
    return true;
  }
});

const canvasHandlers = {};
const canvas = {
  width: 480,
  height: 720,
  style: {},
  getContext: () => ctx,
  addEventListener(type, fn) { (canvasHandlers[type] ||= []).push(fn); },
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 720 }),
  capturedPointers: [],
  setPointerCapture(id) { canvas.capturedPointers.push(id); },
  releasePointerCapture() {}
};

const windowHandlers = {};
const documentHandlers = {};
const storage = new Map();

const doc = {
  hidden: false,
  getElementById: () => canvas,
  addEventListener(type, fn) { (documentHandlers[type] ||= []).push(fn); }
};

const win = {
  devicePixelRatio: 1,
  addEventListener(type, fn) { (windowHandlers[type] ||= []).push(fn); }
};

const sandbox = {
  document: doc,
  window: win,
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v))
  },
  performance: { now: () => clock },
  requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
  console
};

const rafQueue = [];
let clock = 0;

const context = vm.createContext(sandbox);
vm.runInContext(
  'Math.random = (() => { let s = 20260101; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; })();',
  context
);

function fire(type, payload) {
  for (const fn of windowHandlers[type] || []) fn(payload);
}
function key(name) {
  fire('keydown', { key: name, preventDefault() {} });
}
function keyUp(name) {
  fire('keyup', { key: name });
}
function snapshot() {
  return win.racing.snapshot();
}
function advance(ms) {
  let left = ms;
  while (left > 0) {
    const d = Math.min(16, left);
    win.racing.step(d);
    left -= d;
  }
}
function fireCanvas(type, payload) {
  for (const fn of canvasHandlers[type] || []) fn(payload);
}
// 真正驱动 requestAnimationFrame：每帧把时间戳交给页面自己的主循环，
// 这样才测得到时间步长、render 与真实帧间隔相关的缺陷。
function driveFrames(count, intervalMs, startMs) {
  let t = startMs;
  for (let i = 0; i < count; i++) {
    const cb = rafQueue.shift();
    assert(typeof cb === 'function', 'requestAnimationFrame 队列为空，主循环断了');
    t += intervalMs;
    clock = t;
    cb(t);
  }
  return t;
}

check('脚本可加载并注册首帧，初始为 ready', () => {
  vm.runInContext(source, context);
  assert(rafQueue.length === 1, '未注册 requestAnimationFrame');
  const s = snapshot();
  assert(s.state === 'ready', '初始状态 ' + s.state);
  assert(s.lives === 3, '初始生命 ' + s.lives);
  assert(s.best === 0, '初始最高分 ' + s.best);
  return 'ready / 3 命 / 最高分 0';
});

check('空格开始游戏', () => {
  key(' ');
  assert(snapshot().state === 'running', '实际 ' + snapshot().state);
});

check('3.5 秒内生成 AI 车', () => {
  advance(3500);
  const s = snapshot();
  assert(s.cars.length > 0, 'AI 车数量为 0');
  return 'AI 车 ' + s.cars.length + ' 辆';
});

check('AI 车向玩家方向移动', () => {
  win.racing.reset();
  win.racing.start();
  win.racing.spawnCar({ x: 240, y: 100 });
  advance(320);
  const s = snapshot();
  const moved = s.cars.some((c) => c.y > 100);
  assert(moved, '手动投放的车未向下移动');
  return '车从 y=100 向下推进';
});

check('理论速度随时间上升', () => {
  win.racing.reset();
  win.racing.start();
  advance(1000);
  const a = snapshot().baseSpeed;
  advance(5000);
  const b = snapshot().baseSpeed;
  assert(b > a, '速度没有上升: ' + a + ' -> ' + b);
  return a + ' -> ' + b + ' km/h';
});

check('左键把车推到左边界并停住', () => {
  win.racing.reset();
  win.racing.start();
  key('ArrowLeft');
  advance(900);
  keyUp('ArrowLeft');
  const s = snapshot();
  assert(s.playerX === 61, '玩家位置 ' + s.playerX + '，应为 61');
  return 'playerX = 61';
});

check('右键把车推到右边界并停住', () => {
  key('ArrowRight');
  advance(1000);
  keyUp('ArrowRight');
  const s = snapshot();
  assert(s.playerX === 419, '玩家位置 ' + s.playerX + '，应为 419');
  return 'playerX = 419';
});

check('撞车扣一条命', () => {
  win.racing.reset();
  win.racing.start();
  const s0 = snapshot();
  win.racing.spawnCar({ x: s0.playerX, y: s0.playerY });
  win.racing.step(16);
  const s1 = snapshot();
  assert(s1.lives === 2, '生命 ' + s1.lives + '，应为 2');
  assert(s1.state === 'running', '状态 ' + s1.state);
  return '生命 3 -> 2';
});

check('无敌期间不重复扣命', () => {
  const s0 = snapshot();
  win.racing.spawnCar({ x: s0.playerX, y: s0.playerY });
  win.racing.step(16);
  assert(snapshot().lives === 2, '无敌期仍扣命，生命 ' + snapshot().lives);
  return '1.5 秒无敌生效';
});

check('三条命耗尽后游戏结束', () => {
  advance(1550);
  win.racing.spawnCar({ x: 240, y: snapshot().playerY });
  win.racing.step(16);
  assert(snapshot().lives === 1, '第二次撞后生命 ' + snapshot().lives);
  advance(1550);
  win.racing.spawnCar({ x: 240, y: snapshot().playerY });
  win.racing.step(16);
  const s = snapshot();
  assert(s.state === 'over', '状态 ' + s.state);
  assert(s.lives === 0, '生命 ' + s.lives);
  return '结束，分数 ' + s.score + ' m';
});

check('最高分写入 localStorage', () => {
  const stored = storage.get(BEST_KEY);
  assert(stored !== undefined && stored !== null, 'localStorage 没有最高分');
  assert(Number(stored) > 0, '最高分 ' + stored);
  return BEST_KEY + ' = ' + stored;
});

check('结束后按空格重开，回到 3 命 0 分', () => {
  key(' ');
  const s = snapshot();
  assert(s.state === 'running', '状态 ' + s.state);
  assert(s.lives === 3, '生命 ' + s.lives);
  assert(s.score === 0, '分数 ' + s.score);
  return 'running / 3 命 / 0 m';
});

check('AI 车会变道', () => {
  win.racing.reset();
  win.racing.start();
  win.racing.spawnCar({ x: 400, y: 0 });
  advance(3600);
  const cars = snapshot().cars;
  const changed = cars.some((c) => c.targetX !== undefined && Math.abs(c.targetX - 400) > 1);
  assert(changed, '3.6 秒内没有任何车改变目标车道');
  return '存在变道中的 AI 车';
});

check('连续 60 秒运行无异常', () => {
  win.racing.reset();
  win.racing.start();
  advance(60000);
  const s = snapshot();
  assert(s.state === 'running' || s.state === 'over', '未知状态 ' + s.state);
  assert(Number.isFinite(s.score), '分数非数字');
  assert(Number.isFinite(s.speed), '速度非数字');
  return 'state=' + s.state + '，分数 ' + s.score + ' m，速度 ' + s.speed + ' km/h';
});

check('分数随时间增长', () => {
  win.racing.reset();
  win.racing.start();
  advance(1000);
  const a = snapshot().score;
  advance(2000);
  const b = snapshot().score;
  assert(b > a, '分数没有增长: ' + a + ' -> ' + b);
  return a + ' m -> ' + b + ' m';
});

check('主循环驱动 30 帧，render 每帧都在画且不抛错', () => {
  win.racing.reset();
  win.racing.start();
  let t = 500000;
  t = driveFrames(1, 16, t);
  // 逐帧比对绘制调用增量：任何一帧没画，就说明 render 没在该帧跑
  let minPerFrame = Infinity;
  let total = 0;
  for (let i = 0; i < 30; i += 1) {
    const before = drawCalls;
    t = driveFrames(1, 16, t);
    const perFrame = drawCalls - before;
    total += perFrame;
    if (perFrame < minPerFrame) minPerFrame = perFrame;
  }
  assert(snapshot().state === 'running', '状态 ' + snapshot().state);
  assert(minPerFrame > 0, '存在没有绘制调用的帧，render 未每帧执行');
  return '30 帧共 ' + total + ' 次绘制，单帧最少 ' + minPerFrame + ' 次';
});

check('帧率无关：1 秒真实时间在 10fps 与 60fps 下推进一致', () => {
  let t = 600000;
  t = driveFrames(1, 16, t);
  win.racing.reset();
  win.racing.start();
  const slowStart = snapshot().time;
  t = driveFrames(10, 100, t);
  const slow = snapshot().time - slowStart;

  t = driveFrames(1, 16, t);
  win.racing.reset();
  win.racing.start();
  const fastStart = snapshot().time;
  t = driveFrames(60, 1000 / 60, t);
  const fast = snapshot().time - fastStart;

  assert(Math.abs(slow - fast) < 0.08,
    '10fps 推进 ' + slow.toFixed(3) + 's，60fps 推进 ' + fast.toFixed(3) + 's，差距过大');
  assert(Math.abs(slow - 1) < 0.12, '10fps 下 1 秒真实时间只推进 ' + slow.toFixed(3) + 's');
  return '10fps ' + slow.toFixed(2) + 's / 60fps ' + fast.toFixed(2) + 's';
});

check('指针拖动控制车辆，松开后停止', () => {
  win.racing.reset();
  win.racing.start();
  canvas.capturedPointers.length = 0;
  fireCanvas('pointerdown', { clientX: 400, pointerId: 7, preventDefault() {} });
  assert(canvas.capturedPointers.length === 1 && canvas.capturedPointers[0] === 7,
    'pointerdown 未捕获指针: ' + JSON.stringify(canvas.capturedPointers));
  advance(400);
  const moved = snapshot().playerX;
  assert(moved > 330, '拖动后玩家 x=' + moved + '，未靠近 400');

  // 指针在画布内移动也要跟手
  fire('pointermove', { clientX: 120, pointerId: 7 });
  advance(400);
  const dragBack = snapshot().playerX;
  assert(dragBack < 200, 'pointermove 未生效，x=' + dragBack);

  fire('pointerup', {});   // 松开在画布外也要能结束
  advance(400);
  const after = snapshot().playerX;
  assert(Math.abs(after - dragBack) < 2, '松开后仍在移动: ' + dragBack + ' -> ' + after);
  return '拖动跟手，松开停在 x=' + Math.round(after);
});

check('结算页点一下重开，第一下拖动就生效', () => {
  win.racing.reset();
  win.racing.start();
  for (let i = 0; i < 3; i += 1) {
    win.racing.spawnCar({ x: snapshot().playerX, y: 550 });
    advance(200);      // 撞上，进入 1.5 秒无敌
    advance(1600);     // 等无敌结束再撞下一次
  }
  assert(snapshot().state === 'over', '三次撞车后状态为 ' + snapshot().state);

  fireCanvas('pointerdown', { clientX: 100, pointerId: 9, preventDefault() {} });
  assert(snapshot().state === 'running', '点击后未重开，状态 ' + snapshot().state);
  advance(500);
  const x = snapshot().playerX;
  assert(x < 220, '重开后第一下拖动没生效，x=' + x);
  return '重开后拖到 x=' + Math.round(x);
});

check('窗口失焦后按键清空，车不会自己跑', () => {
  win.racing.reset();
  win.racing.start();
  key('ArrowLeft');
  advance(200);
  const a = snapshot().playerX;
  assert(a < 238, '按住左键没有左移，x=' + a);

  fire('blur', {});
  advance(600);
  const b = snapshot().playerX;
  assert(Math.abs(b - a) < 2, '失焦后仍在移动: ' + a + ' -> ' + b);

  // 切到别的标签页（visibilitychange）也要清空
  key('ArrowRight');
  advance(300);
  const c1 = snapshot().playerX;
  assert(c1 > b, '按住右键没右移');
  doc.hidden = true;
  for (const fn of documentHandlers.visibilitychange || []) fn({});
  doc.hidden = false;
  advance(600);
  const c2 = snapshot().playerX;
  assert(Math.abs(c2 - c1) < 2, '切标签页后仍在移动: ' + c1 + ' -> ' + c2);
  return '失焦 x=' + Math.round(b) + '，切页后停 x=' + Math.round(c2);
});

check('刷新页面后最高分仍在（重新执行脚本）', () => {
  const stored = Number(storage.get(BEST_KEY));
  assert(stored > 0, 'localStorage 最高分为 ' + stored);
  vm.runInContext(source, context);
  const s = win.racing.snapshot();
  assert(s.state === 'ready', '重载后状态 ' + s.state);
  assert(s.best === stored, '重载后最高分 ' + s.best + '，localStorage 里是 ' + stored);
  return '重载后最高分 ' + s.best;
});

let passed = 0;
let failed = 0;
for (const r of results) {
  if (r.ok) {
    passed += 1;
    console.log('  PASS  ' + r.name + (r.detail ? ' — ' + r.detail : ''));
  } else {
    failed += 1;
    console.log('  FAIL  ' + r.name + ' — ' + r.detail);
  }
}
console.log('');
console.log(passed + ' 通过 / ' + failed + ' 失败 / 共 ' + results.length + ' 项');
if (failed > 0) process.exitCode = 1;
