window.__ModuleLoader__.load({
  id: 'dsh-task-progress',
  factory(require) {
    const { createElement: h, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } = require('react')
    const { createPortal } = require('react-dom')
    const namespace = 'dsh-task-progress'
    const slot = 'conversation.input.dock'
    const resultDuration = 4000
    const emptyActivity = Object.freeze({ phase: 'starting', percent: 5, executed: 0 })
    const emptySource = { getSnapshot: () => emptyActivity, subscribe: () => () => {} }

    const zh = {
      label: '任务进度',
      starting: '正在准备任务',
      thinking: '正在分析下一步',
      writing: '正在撰写回复',
      preparingTool: '正在准备调用工具',
      processing: '正在处理工具结果',
      compacting: '正在整理会话上下文',
      retrying: '正在重试模型请求',
      approval: '等待你确认工具操作',
      waiting: '等待你的回复',
      wrapping: '正在收尾',
      read: '正在读取文件',
      edit: '正在修改文件',
      find: '正在查找文件或内容',
      terminal: '正在运行命令',
      web: '正在查阅网页',
      plan: '正在更新待办',
      tool: '正在执行 {name}',
      preparingNamedTool: '即将执行 {name}',
      parallel: '{activity} · 共 {count} 项并行',
      devClaude: '正在调用 Claude 做设计',
      devGemini: '正在调用 Antigravity 写代码',
      devCodex: '正在调用 Codex 做评审',
      devQuickTest: '正在运行项目快测',
      devOther: '正在调用协作工具 {name}',
      completed: '本轮已完成',
      partial: '本轮已结束，仍有待办未完成',
      aborted: '任务已停止',
      blocked: '任务已阻止',
      failed: '任务未完成',
      estimated: '根据本轮执行事件估算',
      counted: '已完成 {done} / {total} 步',
      executed: '已执行 {steps} 步',
      checklist: '任务步骤',
      'todo.completed': '已完成',
      'todo.in_progress': '进行中',
      'todo.pending': '待处理',
    }
    const en = {
      label: 'Task progress',
      starting: 'Preparing the task',
      thinking: 'Working out the next step',
      writing: 'Writing a reply',
      preparingTool: 'Preparing a tool call',
      processing: 'Processing tool results',
      compacting: 'Compacting the conversation context',
      retrying: 'Retrying the model request',
      approval: 'Waiting for your approval',
      waiting: 'Waiting for your reply',
      wrapping: 'Wrapping up',
      read: 'Reading files',
      edit: 'Editing files',
      find: 'Searching files or content',
      terminal: 'Running a command',
      web: 'Browsing the web',
      plan: 'Updating the task list',
      tool: 'Running {name}',
      preparingNamedTool: 'Preparing {name}',
      parallel: '{activity} · {count} in parallel',
      devClaude: 'Calling Claude for the design',
      devGemini: 'Calling Antigravity to implement',
      devCodex: 'Calling Codex to review',
      devQuickTest: 'Running the project quick test',
      devOther: 'Calling collaboration tool {name}',
      completed: 'Turn complete',
      partial: 'Turn ended with tasks remaining',
      aborted: 'Task stopped',
      blocked: 'Task blocked',
      failed: 'Task did not complete',
      estimated: 'Estimated from the activity in this turn',
      counted: '{done} of {total} steps complete',
      executed: 'Steps run: {steps}',
      checklist: 'Task steps',
      'todo.completed': 'Complete',
      'todo.in_progress': 'In progress',
      'todo.pending': 'Pending',
    }

    const toolLabels = new Map([
      ['read', 'read'], ['read_image', 'read'],
      ['edit', 'edit'], ['write', 'edit'], ['apply_patch', 'edit'],
      ['glob', 'find'], ['grep', 'find'], ['ls', 'find'],
      ['bash', 'terminal'], ['shell', 'terminal'], ['exec_command', 'terminal'],
      ['web_search', 'web'], ['web_fetch', 'web'],
      ['todo_write', 'plan'], ['update_plan', 'plan'],
      ['ask_user_question', 'waiting'],
    ])
    // 三工具协作（dev_team）把工具名翻成"正在调用谁"；未登记的工具仍回落到原始名字。
    const collabLabels = new Map([
      ['claude_design', 'devClaude'],
      ['gemini_develop', 'devGemini'],
      ['codex_review', 'devCodex'],
      ['project_quick_test', 'devQuickTest'],
    ])
    function collabOf(name) {
      if (!name) return undefined
      const raw = String(name)
      const bare = raw.startsWith('mcp__dev_team__') ? raw.slice('mcp__dev_team__'.length) : raw
      const direct = collabLabels.get(bare)
      if (direct) return { key: direct }
      // 前缀有多种写法（dev_team__、mcp__dev_team__、带命名空间后缀等），按结尾再兜一次。
      for (const key of collabLabels.keys()) {
        if (raw === key || raw.endsWith('__' + key) || raw.endsWith('.' + key)) return { key: collabLabels.get(key) }
      }
      // 桥接新增了没登记的协作入口时，说清"在调用协作工具"，不要把原始工具名当成人话抛给用户。
      if (raw.includes('dev_team__')) return { key: 'devOther', name: bare }
      return undefined
    }
    const advancingPhases = new Set(['writing', 'preparingTool', 'processing', 'wrapping'])

    const css = `
      .dsh-task-progress-dock {
        /* Match the composer's padded wrapper so its width cap resolves against the same space. */
        padding-inline: var(--dsh-composer-side-clearance, 0px);
      }
      .dsh-task-progress-takeover .dsh-task-progress-dock {
        padding-block-end: 6px;
      }
      .dsh-task-progress {
        box-sizing: border-box;
        container-type: inline-size;
        width: 100%;
        max-width: var(--dsh-composer-card-max-width, 100%);
        min-width: 0;
        margin-inline: auto;
        padding: 8px 12px 7px;
        border: 1px solid var(--dsw-alias-border-l3, #d5dbe4);
        border-radius: 10px;
        background: var(--dsw-alias-bg-layer-2, #f5f7fa);
        color: var(--dsw-alias-label-primary, inherit);
        font-size: 12px;
        line-height: 1.4;
      }
      .dsh-task-progress[data-collab]:not([data-result]) {
        border-color: var(--dsw-alias-brand-primary, #4d6bfe);
      }
      .dsh-task-progress[data-collab]:not([data-result]) .dsh-task-progress__label {
        font-weight: 600;
      }
      .dsh-task-progress__row {
        display: flex;
        align-items: center;
        gap: 8px;
        min-height: 20px;
      }
      summary.dsh-task-progress__row {
        cursor: pointer;
        list-style: none;
        border-radius: 4px;
      }
      .dsh-task-progress__row::-webkit-details-marker { display: none; }
      summary.dsh-task-progress__row:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary, #4d6bfe);
        outline-offset: 3px;
      }
      .dsh-task-progress__label,
      .dsh-task-progress__detail {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dsh-task-progress__label {
        flex: 1;
        font-weight: 500;
      }
      .dsh-task-progress__detail {
        flex: 0 2 auto;
        max-width: 33%;
        color: var(--dsw-alias-label-secondary, inherit);
      }
      .dsh-task-progress__count {
        flex: none;
        color: var(--dsw-alias-label-secondary, inherit);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .dsh-task-progress__value {
        flex: none;
        font-variant-numeric: tabular-nums;
        font-weight: 600;
      }
      .dsh-task-progress__chevron {
        box-sizing: border-box;
        flex: none;
        width: 7px;
        height: 7px;
        margin: -3px 3px 0 2px;
        border: solid currentColor;
        border-width: 0 1.5px 1.5px 0;
        transform: rotate(45deg);
      }
      .dsh-task-progress details[open] .dsh-task-progress__chevron {
        margin-block: 3px 0;
        transform: rotate(225deg);
      }
      .dsh-task-progress__list {
        max-height: 160px;
        overflow-y: auto;
        overscroll-behavior: contain;
        list-style: none;
        margin: 6px 0 0;
        padding: 4px 0 0;
        border-top: 1px solid var(--dsw-alias-border-l3, #d5dbe4);
      }
      .dsh-task-progress__item {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr);
        align-items: baseline;
        gap: 8px;
        padding: 4px 0;
        overflow-wrap: anywhere;
      }
      .dsh-task-progress__state {
        border-radius: 4px;
        padding: 1px 5px;
        background: var(--dsw-alias-bg-layer-1, #fff);
        color: var(--dsw-alias-label-secondary, inherit);
        font-size: 11px;
      }
      .dsh-task-progress__item[data-status="in_progress"] .dsh-task-progress__state {
        color: var(--dsw-alias-brand-primary, #4d6bfe);
        font-weight: 600;
      }
      .dsh-task-progress__item[data-status="completed"] .dsh-task-progress__state {
        color: var(--dsw-alias-state-success-primary, #19804b);
      }
      .dsh-task-progress__announcement {
        position: absolute;
        overflow: hidden;
        clip-path: inset(50%);
        width: 1px;
        height: 1px;
        white-space: nowrap;
      }
      @container (max-width: 400px) {
        .dsh-task-progress__detail { display: none; }
        .dsh-task-progress__row { gap: 6px; }
      }
      .dsh-task-progress__track {
        height: 3px;
        margin-top: 6px;
        border-radius: 999px;
        overflow: hidden;
        background: var(--dsw-alias-border-l3, #d5dbe4);
      }
      .dsh-task-progress__fill {
        height: 100%;
        border-radius: inherit;
        background: var(--dsw-alias-brand-primary, #4d6bfe);
        transition: width 180ms ease-out;
      }
      .dsh-task-progress[data-result="completed"] .dsh-task-progress__fill {
        background: var(--dsw-alias-state-success-primary, #19804b);
      }
      @media (prefers-reduced-motion: reduce) {
        .dsh-task-progress__fill { transition: none; }
      }
    `

    function createActivitySource(events) {
      if (!events) return emptySource
      let revision = -1
      let turn
      let hasTurnStart
      let step
      let executed
      let phase
      let preparingName
      let peak
      let end
      let endedAt
      const calls = new Map()
      let view = emptyActivity

      function reset() {
        turn = undefined
        hasTurnStart = false
        step = 0
        executed = 0
        phase = 'starting'
        preparingName = undefined
        peak = 5
        end = undefined
        endedAt = undefined
        calls.clear()
      }

      function apply(event) {
        const data = event.data ?? {}
        if (event.type === 'turn/start') {
          reset()
          turn = data.turn
          hasTurnStart = true
          return
        }
        if (end || (turn !== undefined && data.turn !== undefined && data.turn !== turn)) return
        if (Number.isInteger(data.step)) step = Math.max(step, data.step)
        switch (event.type) {
          case 'step/start':
            phase = 'thinking'
            preparingName = undefined
            break
          case 'assistant/live-chunk':
            if (data.chunk.type === 'text-delta') phase = 'writing'
            if (data.chunk.type === 'reasoning-delta') phase = 'thinking'
            if (data.chunk.type === 'tool-call-delta') {
              phase = 'preparingTool'
              preparingName = data.chunk.name || preparingName
            }
            break
          case 'assistant/message':
            phase = data.message.content.some(block => block.type === 'tool-call') ? 'preparingTool' : 'writing'
            break
          case 'assistant/attempt':
            phase = 'thinking'
            preparingName = undefined
            break
          case 'tool/call':
            calls.set(String(data.callId), data.name)
            break
          case 'tool/result':
            calls.delete(String(data.message.source.callId))
            phase = 'processing'
            break
          case 'step/end':
            executed = Math.max(executed, data.step)
            calls.clear()
            if (phase === 'writing') phase = 'wrapping'
            break
          case 'compaction/start':
            phase = 'compacting'
            break
          case 'compaction/end':
            phase = 'thinking'
            break
          case 'llm/retry':
          case 'llm/retry-started':
            phase = 'retrying'
            preparingName = undefined
            break
          case 'turn/end':
            end = data.reason.kind
            endedAt = event.time
            calls.clear()
            break
        }
        // A model turn has no known number of steps. Later steps move the estimate
        // by less, and an active turn stays below 100%.
        const activity = calls.size > 0 || advancingPhases.has(phase)
        const ticks = step + (activity ? 0.6 : 0)
        peak = Math.max(peak, Math.round(8 + 88 * ticks / (ticks + 5)))
      }

      function getSnapshot() {
        const snapshot = events.getSnapshot()
        if (snapshot.revision === revision) return view
        const { change } = snapshot
        if (snapshot.revision === revision + 1 && change.kind === 'append') {
          for (const entry of change.entries) apply(entry.event)
        } else if (snapshot.revision === revision + 1 && change.kind === 'prepend' && hasTurnStart) {
          // Older history cannot affect the turn already loaded.
        } else if (snapshot.revision === revision + 1 && change.kind === 'settle-assistant' && change.entry) {
          apply(change.entry.event)
        } else {
          reset()
          const entries = snapshot.entries
          let start = entries.length - 1
          while (start > 0 && entries[start].event.type !== 'turn/start') start -= 1
          for (; start >= 0 && start < entries.length; start += 1) apply(entries[start].event)
        }
        revision = snapshot.revision
        const tool = calls.values().next().value ?? (phase === 'preparingTool' ? preparingName : undefined)
        const count = calls.size
        if (view.phase !== phase || view.tool !== tool || view.count !== count || view.executed !== executed
          || view.percent !== peak || view.end !== end || view.endedAt !== endedAt) {
          view = { phase, tool, count, percent: peak, executed, end, endedAt }
        }
        return view
      }

      return { getSnapshot, subscribe: listener => events.subscribe(listener) }
    }

    function activityLabel(activity, interaction, t) {
      if (interaction) return t(interaction.kind === 'approval' ? 'approval' : 'waiting')
      if (!activity.tool) return t(activity.phase)
      const collab = collabOf(activity.tool)
      const kind = toolLabels.get(activity.tool)
      const label = collab ? t(collab.key, collab.name ? { name: collab.name } : undefined)
        : !activity.count ? t('preparingNamedTool', { name: activity.tool })
        : kind ? t(kind) : t('tool', { name: activity.tool })
      return activity.count > 1 ? t('parallel', { activity: label, count: activity.count }) : label
    }

    function TaskProgress({ activitySource, useSession, useSessionStatus, useProjection, sessionId, t }) {
      const running = useSession(state => state.running || state.awaitingFirstTurn)
      const open = useSession(state => state.openState === 'open')
      const interaction = useSessionStatus(status => status.get(sessionId)?.pendingInteraction)
      const todos = useProjection('todos') ?? []
      const activity = useSyncExternalStore(activitySource.subscribe, activitySource.getSnapshot)
      const [expiredResult, setExpiredResult] = useState()
      const [expanded, setExpanded] = useState(false)
      const [takeoverHost, setTakeoverHost] = useState(null)
      const dockRef = useRef(null)
      const endedAt = activity.endedAt
      const waiting = Boolean(interaction)

      useEffect(() => {
        if (running || !endedAt) return
        const remaining = resultDuration - Math.max(0, Date.now() - endedAt)
        if (remaining <= 0) return
        const timer = setTimeout(() => setExpiredResult(endedAt), remaining)
        return () => clearTimeout(timer)
      }, [running, endedAt])

      useLayoutEffect(() => {
        if (!waiting) {
          setTakeoverHost(null)
          return
        }
        const seat = dockRef.current?.closest('[data-composer-seat]')
        if (!seat) return
        // DSH hides the regular dock when an approval or question replaces the input card.
        const host = seat.ownerDocument.createElement('div')
        host.className = 'dsh-task-progress-takeover'
        seat.prepend(host)
        setTakeoverHost(host)
        return () => host.remove()
      }, [waiting])

      const showResult = open && !running && !waiting && endedAt !== undefined
        && expiredResult !== endedAt && Date.now() - endedAt < resultDuration
      const active = activity.end && !showResult ? emptyActivity : activity
      const plan = active === emptyActivity ? [] : todos
      const total = plan.length

      useEffect(() => {
        if (!total) setExpanded(false)
      }, [total])

      if (!running && !waiting && !showResult) return null

      const done = plan.filter(item => item.status === 'completed').length
      const current = plan.find(item => item.status === 'in_progress')
      const completed = showResult && activity.end === 'completed' && (total === 0 || done === total)
      const estimate = total === 0 && !completed
      const percent = completed ? 100
        : total > 0 ? Math.min(99, Math.round(100 * done / total)) : active.percent
      const result = completed ? 'completed'
        : activity.end === 'completed' ? 'partial'
        : activity.end === 'aborted' ? 'aborted'
        : activity.end === 'blocked' ? 'blocked' : 'failed'
      const liveLabel = activityLabel(active, interaction, t)
      const needsAttention = waiting || active.phase === 'retrying'
      const wrapping = total > 0 && done === total && !active.count
      const label = showResult ? t(result)
        : needsAttention ? liveLabel
        : wrapping ? t('wrapping')
        : current?.content ?? liveLabel
      // 协作状态下首行说"正在调用谁"，原始工具名放到 detail，便于核对具体是哪一个。
      const collabKey = showResult ? undefined : collabOf(active.tool)
      const detail = collabKey ? active.tool
        : !showResult && current ? (needsAttention ? current.content : liveLabel) : undefined
      const count = total > 0 ? t('counted', { done, total }) : t('executed', { steps: active.executed })
      const progressLabel = total > 0 ? count : estimate ? t('estimated') : t('label')
      const value = `${estimate ? '≈' : ''}${percent}%`
      const summary = h(total > 0 ? 'summary' : 'div', { className: 'dsh-task-progress__row' },
        h('span', { className: 'dsh-task-progress__label', title: label }, label),
        detail && h('span', { className: 'dsh-task-progress__detail', title: detail }, detail),
        h('span', { className: 'dsh-task-progress__count' }, count),
        h('span', { className: 'dsh-task-progress__value', title: progressLabel }, value),
        total > 0 && h('span', { className: 'dsh-task-progress__chevron', 'aria-hidden': true }))
      const checklist = total > 0 ? h('details', {
        open: expanded,
        onToggle: event => setExpanded(event.currentTarget.open),
      }, summary,
        h('ol', { className: 'dsh-task-progress__list', 'aria-label': t('checklist'), role: 'list' },
          plan.map(item => h('li', {
            className: 'dsh-task-progress__item',
            key: item.content,
            'data-status': item.status,
          }, h('span', { className: 'dsh-task-progress__state' }, t(`todo.${item.status}`)),
          h('span', null, item.content))))) : summary

      const dock = h('div', { className: 'dsh-task-progress-dock', ref: dockRef },
        h('style', null, css),
        h('section', {
          className: 'dsh-task-progress',
          'aria-label': t('label'),
          'data-result': showResult ? result : undefined,
          'data-collab': collabKey ? '' : undefined,
        },
        h('span', { className: 'dsh-task-progress__announcement', role: 'status' }, label),
        checklist,
        h('div', {
          className: 'dsh-task-progress__track',
          role: 'progressbar',
          'aria-label': t('label'),
          'aria-valuenow': percent,
          'aria-valuetext': `${value} · ${progressLabel}`,
        }, h('div', { className: 'dsh-task-progress__fill', style: { width: `${percent}%` } }))))
      return waiting && takeoverHost ? createPortal(dock, takeoverHost) : dock
    }

    return {
      name: namespace,
      inject: ['slots', 'sessions', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, { zh, en }), 'task-progress.locale')
        ctx.slots.inject(slot, () => ctx.slots.register({
          name: slot,
          id: 'task-progress',
          order: 100,
          locale: namespace,
          inject: sessionId => ({
            activitySource: createActivitySource(ctx.sessions.binding(sessionId)?.eventSource),
          }),
        }, TaskProgress))
      },
    }
  },
})
