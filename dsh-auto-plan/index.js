/**
 * dsh-auto-plan — host half.
 *
 * Every fresh session is a new task. When its FIRST user message reads like an
 * instruction to do something (build/fix/refactor/...), open plan mode before
 * the agent starts, so the agent presents a plan first instead of charging in.
 * Questions and chit-chat stay in the normal mode.
 *
 * The switch is the core plan-mode service: ctx.get('planMode').set(agent, true).
 * It queues itself when a turn is already open, so this listener never has to
 * care about turn boundaries.
 */

const NAME = 'dsh-auto-plan'

export const name = NAME

/** Only the first user message of a session is ever judged, once. */
const judged = new WeakSet()

/**
 * Leading politeness / request wrappers stripped before the verb test.
 * Repeated so "麻烦你帮我..." / "please can you..." still reach the verb.
 */
const LEADING_WRAPPERS = [
  /^(?:你好|您好|嗨|在吗|那个|嗯+|好的|ok(?:ay)?|hi|hello)\s*[,，.。!！~\s]*/iu,
  /^(?:麻烦(?:你)?|劳驾|请|帮我|帮忙|给我|你帮我|你能|你可以|能不能|可不可以|可以帮我|希望(?:你)?|我想(?:要)?|我要|我需要|需要你?|please|could\s+you|can\s+you|would\s+you|i\s+(?:want|need)\s+(?:to|you\s+to))\s*[,，:：]?\s*/iu,
]

/** Imperative verbs that mark an instruction to act, Chinese. */
const ZH_VERBS = [
  '实现', '开发', '编写', '创建', '新建', '建立', '搭建', '重构', '重写',
  '修复', '修改', '调整', '优化', '迁移', '部署', '发布', '上线', '升级', '降级',
  '替换', '接入', '集成', '添加', '增加', '新增', '删除', '移除', '清理',
  '整理', '生成', '设计', '排查', '调试', '定位', '安装', '配置', '设置', '更新',
  '封装', '拆分', '合并', '完善', '补全', '补上', '完成', '执行', '运行', '跑',
  '做一个', '写一个', '写个', '做个', '改成', '改一下', '改个', '改好', '画一个', '画个',
  '做成', '检查一下', '测试一下', '跑一下',
]

/** Imperative verbs that mark an instruction to act, English (plain words only). */
const EN_VERBS = [
  'implement', 'develop', 'write', 'create', 'build', 'add', 'remove', 'delete',
  'fix', 'refactor', 'rewrite', 'rename', 'move', 'migrate', 'deploy', 'release',
  'upgrade', 'install', 'configure', 'setup', 'update', 'change', 'optimize',
  'improve', 'debug', 'investigate', 'generate', 'design', 'split', 'merge',
  'extract', 'integrate', 'test', 'run', 'check', 'make',
]

/** "把 X 改成 Y" style instructions start with 把, not with the verb. */
const BA_PATTERN = /^把.{1,60}(?:改成|改为|换成|换为|换掉|删掉|删除|去掉|加上|增加|移到|挪到|修改|修复|优化|重写|重构|拆开|合并|替换)/u

/** Openers that mean "explain this to me", never "go do this". */
const QUESTION_OPENERS = /^(?:什么|啥|为什么|为何|哪|谁|何时|多少|是不是|是否|有没有|能否|怎么|怎样|如何|介绍|解释|讲讲|说说|聊聊|对比|比较|总结|what|why|how|when|where|who|which|is|are|can|could|should|do|does|did)(?:\b|$)/iu

const EN_VERB_PATTERN = new RegExp('^(?:' + EN_VERBS.join('|') + ')(?:\\b|$)', 'iu')

/**
 * Whether one message reads as an instruction to do work.
 *
 * @param text - the plain text of the user message.
 * @returns true when the message should open plan mode.
 */
export function isTaskLike(text) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (raw.length === 0) return false
  // A slash command is the user driving the harness, never a task to plan.
  if (raw.startsWith('/')) return false

  let head = raw
  for (let round = 0; round < 3; round += 1) {
    const before = head
    for (const pattern of LEADING_WRAPPERS) head = head.replace(pattern, '')
    if (head === before) break
  }
  if (head.length === 0) return false

  // "什么是 X" / "how does X work" ask for knowledge, not for work. "怎么/如何"
  // plus an action verb ("如何修改这个文件") is still a request, so the how-word
  // is stripped and the rest is judged like any other instruction.
  const HOW_PREFIX = /^(?:怎么|怎样|如何)(?:才能|可以|能|去|来|一下)?/u
  if (HOW_PREFIX.test(head)) {
    head = head.replace(HOW_PREFIX, '').trim()
    if (head.length === 0) return false
  } else if (QUESTION_OPENERS.test(head)) {
    return false
  }

  if (EN_VERB_PATTERN.test(head)) return true
  if (BA_PATTERN.test(head)) return true
  return ZH_VERBS.some((verb) => head.startsWith(verb))
}

/** Plain text of one message's content blocks. */
function textOf(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

/** Text of one logged user/message event, best effort. */
function loggedText(event) {
  const message = event?.data?.message
  return textOf(message?.content ?? event?.data?.content)
}

/**
 * Whether the session already carried an earlier user message.
 *
 * The inbox event can fire before or after the message reaches the log, so the
 * message in hand is discounted when it is already the only logged one.
 *
 * @param session - the agent's session.
 * @param text - the current message text.
 * @returns true when an earlier user message exists (the session is not fresh).
 */
function hasEarlierUserMessage(session, text) {
  let events
  try {
    events = session.snapshotEvents()
  } catch {
    // An unreadable log means history we cannot rule out: stay out of the way.
    return true
  }
  const users = events.filter((event) => event?.type === 'user/message')
  if (users.length === 0) return false
  if (users.length > 1) return true
  return loggedText(users[0]).trim() !== text.trim()
}

const DEFAULTS = {
  enabled: true,
  onlyFirstMessage: true,
  extraVerbs: [],
}

/** Normalize the plugin config with defaults. */
function readConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    enabled: source.enabled !== false,
    onlyFirstMessage: source.onlyFirstMessage !== false,
    extraVerbs: Array.isArray(source.extraVerbs)
      ? source.extraVerbs.filter((verb) => typeof verb === 'string' && verb.length > 0)
      : DEFAULTS.extraVerbs,
  }
}

/**
 * Mount the plugin: judge each session's first user message once.
 *
 * @param ctx - the plugin context.
 * @param rawConfig - the config block of this plugin's patch row.
 */
export function apply(ctx, rawConfig) {
  const config = readConfig(rawConfig)
  if (!config.enabled) {
    ctx.logger.info('dsh-auto-plan: disabled by config')
    return
  }

  const judge = (agent, message) => {
    if (message?.source?.kind !== 'user') return
    const session = agent?.session
    if (session === undefined || session === null) return
    if (judged.has(session)) return
    judged.add(session)

    const text = textOf(message.content)
    if (text.trim().length === 0) return
    if (config.onlyFirstMessage && hasEarlierUserMessage(session, text)) return
    const extraHit = config.extraVerbs.some((verb) => text.trim().startsWith(verb))
    if (!extraHit && !isTaskLike(text)) return

    const planMode = ctx.get('planMode')
    if (planMode === undefined) {
      ctx.logger.warn('dsh-auto-plan: planMode service is absent; leaving the message alone')
      return
    }
    try {
      const outcome = planMode.set(agent, true)
      if (outcome !== 'committed' && outcome !== 'queued') {
        ctx.logger.info('dsh-auto-plan: plan mode not opened (%s)', outcome)
        return
      }
      ctx.logger.info('dsh-auto-plan: opened plan mode for the first task message (%s)', outcome)
    } catch (error) {
      ctx.logger.warn('dsh-auto-plan: opening plan mode failed (%o)', error)
    }
  }

  ctx.on('agent/inbox/inserted', (payload) => {
    try {
      judge(payload?.agent, payload?.message)
    } catch (error) {
      ctx.logger.warn('dsh-auto-plan: inbox listener failed (%o)', error)
    }
  })
}
