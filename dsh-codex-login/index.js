/**
 * dsh-codex-login — start the ChatGPT (Codex-benefit) OAuth sign-in from inside
 * DSH, so an agent can hand the human a URL and a device code and then wait for
 * the outcome.
 *
 * DSH already ships the whole flow (pi-ai's openai-codex OAuth, reached from the
 * desktop account pane); this plugin only re-exposes it as tools. The flow is
 * always started with the device_code method, which needs no localhost callback
 * port, and the browser method's code-pasting question is therefore never asked.
 *
 * Host-only: it registers tools and touches the credential store; no UI.
 *
 * @module dsh-codex-login
 */

/** Plugin name, shown by the loader. */
export const name = 'dsh-codex-login'

/** The host services this plugin needs before apply() runs. */
export const inject = ['tools', 'credentials', 'authorization']

/** Credential record written by pi-ai's openai-codex login flow. */
const RECORD_KEY = 'llm-pi-ai/openai-codex'

/** The flow method to use: device code, no localhost callback. */
const METHOD_ID = 'oauth'

/** How long codex_login waits for the device code before answering "pending". */
const NOTICE_WAIT_MS = 25_000

/** How long codex_login_status waits for the grant before answering "pending". */
const SETTLE_WAIT_MS = 300_000

/** Canonical output shape shared by all three tools. */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['state', 'message'],
  properties: {
    state: {
      type: 'string',
      enum: ['awaiting-user', 'pending', 'authorized', 'cancelled', 'failed', 'signed-in', 'not-signed-in', 'signed-out'],
    },
    message: { type: 'string' },
    url: { type: 'string' },
    code: { type: 'string' },
  },
}

/** No-argument parameter schema, shared by all three tools. */
const NO_ARGUMENTS = {
  type: 'object',
  additionalProperties: false,
  properties: {},
}

/**
 * Render a tool value for the model and the transcript.
 * @param args - the accepted arguments (unused).
 * @param value - the canonical value.
 * @returns one text block.
 */
function render(args, value) {
  const lines = [String(value?.message ?? '')]
  if (typeof value?.url === 'string' && value.url.length > 0) lines.push('URL: ' + value.url)
  if (typeof value?.code === 'string' && value.code.length > 0) lines.push('CODE: ' + value.code)
  return [{ type: 'text', text: lines.join('\n') }]
}

/**
 * Human-readable text of an unknown thrown value.
 * @param error - the thrown value.
 * @returns its message.
 */
function describeError(error) {
  return error instanceof Error ? error.message : String(error)
}

/** One in-flight sign-in attempt, with the notices the flow reported. */
class Attempt {
  constructor() {
    /** @type {{message: string, url?: string, code?: string}[]} */
    this.notices = []
    /** @type {Set<() => void>} */
    this.waiters = new Set()
    this.settled = false
    /** @type {'authorized'|'cancelled'|'failed'|undefined} */
    this.status = undefined
    /** @type {string|undefined} */
    this.error = undefined
  }

  /** Wake everyone waiting for the next event. */
  wake() {
    const waiters = [...this.waiters]
    this.waiters.clear()
    for (const wake of waiters) wake()
  }

  /**
   * Record one notice from the flow.
   * @param notice - what the flow reported.
   */
  push(notice) {
    if (notice === undefined || notice === null) return
    this.notices.push({
      message: typeof notice.message === 'string' ? notice.message : '',
      ...(typeof notice.url === 'string' ? { url: notice.url } : {}),
      ...(typeof notice.code === 'string' ? { code: notice.code } : {}),
    })
    this.wake()
  }

  /**
   * Record the final outcome.
   * @param status - how the attempt ended.
   * @param error - the failure message, when it failed.
   */
  settle(status, error) {
    if (this.settled) return
    this.settled = true
    this.status = status
    this.error = error
    this.wake()
  }

  /**
   * Wait for the next event, or for the budget to run out.
   * @param ms - budget in milliseconds.
   * @returns after an event or the budget.
   */
  wait(ms) {
    return new Promise((resolve) => {
      let timer
      const wake = () => {
        clearTimeout(timer)
        this.waiters.delete(wake)
        resolve()
      }
      this.waiters.add(wake)
      timer = setTimeout(wake, Math.max(0, ms))
    })
  }

  /** The notice that carries a device code or a URL, if one arrived. */
  deviceCode() {
    return this.notices.find((notice) => typeof notice.url === 'string' || typeof notice.code === 'string')
  }
}

/**
 * Wait for an attempt event, a deadline, or caller cancellation.
 * @param attempt - the attempt.
 * @param ms - budget in milliseconds.
 * @param signal - the call's cancellation signal.
 */
async function waitFor(attempt, ms, signal) {
  if (signal?.aborted) return
  /** @type {(() => void)|undefined} */
  let onAbort
  const aborted = new Promise((resolve) => {
    if (signal === undefined || signal === null) return
    onAbort = () => resolve()
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    await Promise.race([attempt.wait(ms), aborted])
  } finally {
    if (signal !== undefined && signal !== null && onAbort !== undefined) signal.removeEventListener('abort', onAbort)
  }
}

/**
 * Mount the three sign-in tools.
 * @param ctx - the plugin context.
 */
export function apply(ctx) {
  /** @type {Attempt|null} */
  let attempt = null

  /**
   * Begin one attempt and keep it for later status reports.
   * @returns the attempt.
   */
  const start = () => {
    const started = new Attempt()
    const interaction = {
      notify(notice) {
        started.push(notice)
      },
      prompt(prompt) {
        if (prompt?.kind === 'select') {
          const options = Array.isArray(prompt.options) ? prompt.options : []
          const deviceCode = options.find((option) => option?.id === 'device_code')
          if (deviceCode !== undefined) return Promise.resolve(deviceCode.id)
          return Promise.reject(new Error('the sign-in flow offered no device_code method (options: ' + options.map((option) => String(option?.id)).join(', ') + ')'))
        }
        return Promise.reject(new Error('the sign-in flow asked a ' + String(prompt?.kind) + ' question and no human is attached: ' + String(prompt?.message ?? '')))
      },
    }
    let begun
    try {
      begun = ctx.authorization.begin({ key: RECORD_KEY, method: METHOD_ID, interaction })
    } catch (error) {
      started.settle('failed', describeError(error))
      return started
    }
    begun.then(
      (outcome) => started.settle(outcome?.status === 'authorized' ? 'authorized' : 'cancelled'),
      (error) => started.settle('failed', describeError(error)),
    )
    return started
  }

  /**
   * The "human must act now" view of a device-code notice.
   * @param notice - the notice carrying the URL and code.
   */
  const awaitingView = (notice) => ({
    state: 'awaiting-user',
    message: notice.message.length > 0 ? notice.message : '在浏览器打开下面的地址，用要授权的 ChatGPT 账号登录，并输入这段代码。',
    ...(notice.url === undefined ? {} : { url: notice.url }),
    ...(notice.code === undefined ? {} : { code: notice.code }),
  })

  /**
   * The final view of a settled attempt.
   * @param settled - the settled attempt.
   */
  const settledView = (settled) => {
    if (settled.status === 'authorized') {
      return { state: 'authorized', message: 'ChatGPT 凭据已写入；openai-codex 路由现在可以用了。' }
    }
    if (settled.status === 'cancelled') {
      return { state: 'cancelled', message: '登录被取消或超时，没有写入凭据。' }
    }
    return { state: 'failed', message: '登录失败：' + (settled.error ?? '未知原因') }
  }

  /**
   * Read the stored record without failing the tool when the store is upset.
   * @returns the record description, or undefined.
   */
  const describe = async () => {
    try {
      return await ctx.credentials.describeRecord(RECORD_KEY)
    } catch (error) {
      ctx.logger.warn('dsh-codex-login: describeRecord failed (%o)', error)
      return undefined
    }
  }

  ctx.effect(() => {
    const dispose = ctx.tools.register({
      name: 'codex_login',
      description: 'Start the ChatGPT (Codex) sign-in that DSH ships for its openai-codex provider, using the device-code flow: returns the URL and the code the human must enter. The attempt keeps running after the call returns; poll codex_login_status for the outcome. Use codex_logout to remove the stored credential.',
      parameters: NO_ARGUMENTS,
      output: { schema: OUTPUT_SCHEMA, render },
      async execute(_args, exec) {
        if (attempt !== null && !attempt.settled) {
          const running = attempt.deviceCode()
          if (running !== undefined) return { ...awaitingView(running), message: awaitingView(running).message + '（登录尝试仍在进行）' }
          return { state: 'pending', message: '已有一个登录尝试在进行，但还没有收到设备码；用 codex_login_status 等结果。' }
        }
        attempt = null
        const record = await describe()
        if (record?.present === true) {
          return { state: 'signed-in', message: '已经登录 ChatGPT，不需要重复登录；要换账号先运行 codex_logout。' }
        }
        const started = start()
        attempt = started
        const deadline = Date.now() + NOTICE_WAIT_MS
        while (!started.settled) {
          const notice = started.deviceCode()
          if (notice !== undefined) return awaitingView(notice)
          const left = deadline - Date.now()
          if (left <= 0) break
          await waitFor(started, left, exec?.signal)
        }
        if (started.settled) return settledView(started)
        const last = started.notices[started.notices.length - 1]
        return {
          state: 'pending',
          message: last !== undefined && last.message.length > 0 ? last.message : '登录尝试已开始，但 ' + Math.round(NOTICE_WAIT_MS / 1000) + ' 秒内没有收到设备码；用 codex_login_status 继续等。',
        }
      },
    })
    return () => dispose()
  })

  ctx.effect(() => {
    const dispose = ctx.tools.register({
      name: 'codex_login_status',
      description: 'Report the ChatGPT (Codex) sign-in state, waiting up to five minutes for a running attempt to finish: authorized, cancelled, failed, awaiting-user (with the URL and code), or signed-in/not-signed-in when nothing is running.',
      parameters: NO_ARGUMENTS,
      output: { schema: OUTPUT_SCHEMA, render },
      async execute(_args, exec) {
        const running = attempt
        if (running === null) {
          const record = await describe()
          if (record?.present === true) return { state: 'signed-in', message: '已登录 ChatGPT（凭据已存在）。' }
          return { state: 'not-signed-in', message: '尚未登录 ChatGPT；先运行 codex_login。' }
        }
        const deadline = Date.now() + SETTLE_WAIT_MS
        while (!running.settled) {
          if (exec?.signal?.aborted === true) break
          const left = deadline - Date.now()
          if (left <= 0) break
          await waitFor(running, left, exec?.signal)
        }
        if (running.settled) {
          attempt = null
          return settledView(running)
        }
        const notice = running.deviceCode()
        if (notice !== undefined) {
          const view = awaitingView(notice)
          return { ...view, message: view.message + '（仍在等待授权）' }
        }
        return { state: 'pending', message: '仍在等待授权结果；请让用户在浏览器里完成确认。' }
      },
    })
    return () => dispose()
  })

  ctx.effect(() => {
    const dispose = ctx.tools.register({
      name: 'codex_logout',
      description: 'Cancel any running ChatGPT (Codex) sign-in and delete the stored openai-codex credential, so the route stops working until the next codex_login.',
      parameters: NO_ARGUMENTS,
      output: { schema: OUTPUT_SCHEMA, render },
      async execute() {
        const running = attempt
        attempt = null
        if (running !== null && !running.settled) {
          try {
            await ctx.authorization.cancel(RECORD_KEY)
          } catch (error) {
            ctx.logger.warn('dsh-codex-login: cancel failed (%o)', error)
          }
        }
        const record = await describe()
        if (record?.present === true) {
          try {
            await ctx.credentials.deleteRecord(RECORD_KEY)
            return { state: 'signed-out', message: '已删除保存的 ChatGPT 凭据。' }
          } catch (error) {
            return { state: 'failed', message: '删除凭据失败：' + describeError(error) }
          }
        }
        return { state: 'signed-out', message: '没有保存的 ChatGPT 凭据需要删除。' }
      },
    })
    return () => dispose()
  })
}
