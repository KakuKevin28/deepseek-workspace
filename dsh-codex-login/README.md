# dsh-codex-login

给 DSH 装一个「用 ChatGPT 订阅登录 Codex」的入口：设备码流程（device_code），不走 localhost:1455 回调，不需要浏览器插件。

## 它做什么

在 DSH 里注册三个工具，直接操作 `llm-pi-ai/openai-codex` 这条凭据记录：

| 工具 | 作用 |
| --- | --- |
| `codex_login` | 发起登录，返回一次性 `url` + `code`（25 秒内没等到就走后台，之后用 status 查） |
| `codex_login_status` | 等结果（最长 300 秒），返回 authorized / cancelled / failed |
| `codex_logout` | 取消进行中的登录并删除已存的凭据 |

登录成功后，DSH 的 `openai-codex` 路由即可用 ChatGPT 订阅直接当模型用（不用 API Key、不按 token 计费）。

## 为什么不复用内置登录页

DSH 内置的 `openai-codex` 登录要起一个本地 HTTP 回调监听 1455 端口；那扇门只在桌面端设置-模型页面里开着。设备码方式只需要「显示一串码 + 轮询」，用工具暴露出来最省事，也不需要改前端。

## 安装

1. 在 profile 的 `package.json`（`C:\Users\guoxi\.dsh\profiles\desktop\package.json`）的 `dependencies` 里加一行：

   ```json
   "dsh-codex-login": "link:C:/Users/guoxi/Desktop/deepseek/dsh-codex-login"
   ```

2. 在同一个文件的 `dsh.profile.bundles` 数组末尾加一行：

   ```json
   "dsh-codex-login"
   ```

3. 在 profile 目录跑 `pnpm install`（用 DSH 自带的 pnpm）。
4. **完全退出** DSH Desktop 再启动（关窗口不算退出，托盘里也要退）。

## 用法

```
codex_login        → { state: "awaiting-user", url: "...", code: "XXXX-XXXX" }
codex_login_status → 阻塞等待 → { state: "authorized" }
```

把 `url` 和 `code` 给人，浏览器打开 url、填码确认即可。

## 卸载

- 从 `dsh.profile.bundles` 删掉 `"dsh-codex-login"`，从 `dependencies` 删掉那一行，再 `pnpm install`；
- 先调 `codex_logout` 清掉凭据；
- 重启 DSH。

## 当前状态（2026-11-25）

插件代码写好了但**没有安装**。原因：本机 ChatGPT 账号的 Codex 可访问模型目录里只有 `codex-auto-review`，`gpt-5.x` 全部返回 HTTP 400 `model_not_in_accessible_catalog`（`codex debug models` 与逐个试跑都已确认）。也就是说，即使登录成功，DSH 的 `openai-codex` 路由也没有能用的通用模型，装上去只会多一条会报错的路由。

因此当前的 Codex 检查走 **codex-review 技能 + 本机 codex CLI + `codex-auto-review` 模型**（已实测能出 P1/P2 级评审结论）。等账号的 Codex 权限恢复（或换成能访问 gpt-5.x 的账号）再启用本插件。

## 已知限制

- 只支持 `device_code` 这一种方法；遇到别的 prompt 会直接拒绝，而不是挂死。
- 一次 key 只允许一次登录尝试；冲突时先 `codex_logout` 再重来。
- 插件不写前端，所以没有按钮；登录是让 agent 调工具、人看码。
