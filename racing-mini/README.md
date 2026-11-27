# racing-mini

俯视竖版 2D 赛车，无限跑分。双击 `index.html` 即玩，零依赖零构建。

## 玩法

车自动加速，跑得越远越快。左右躲开 AI 车（它们会自己变道挤你）。撞三次结束。

## 操作

| 操作 | 方式 |
|---|---|
| 左右移动 | `←` `→` 或 `A` `D` |
| 跟手移动 | 鼠标按住拖动 / 手指拖动 |
| 开始、重开 | `空格` 或点击画面 |

## 文件

| 文件 | 作用 |
|---|---|
| `index.html` | 游戏本体，单文件含 HTML/CSS/JS |
| `smoke.test.cjs` | 冒烟测试，21 项，不需要浏览器 |
| `SPEC.md` | 需求、边界与验收标准 |

## 验收

```bash
node smoke.test.cjs index.html
```

全绿输出 `21 通过 / 0 失败`，退出码 0。

## 测试钩子

页面暴露 `window.racing`，供测试驱动：

```js
window.racing.snapshot()            // 当前状态快照
window.racing.reset()               // 回到 ready
window.racing.start()               // 开始
window.racing.spawnCar({ x, y })    // 投放一辆对手车
window.racing.step(ms)              // 手动推进模拟时间
```

## 改规则

所有可调数值在 `index.html` 的常量区：初速、加速度、速度上限、车道位置、撞后减速、无敌时长。
