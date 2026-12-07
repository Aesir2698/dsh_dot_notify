/**
 * Dot Notify Skill — DSH Host Plugin
 *
 * Registers a `push_dot_notification` tool that the agent can call to send
 * a summary to a Dot e-ink display.  The system prompt instructs the agent
 * to call this tool after every response — no regex extraction, no DOM
 * manipulation, no visible artifacts in chat.
 *
 * API endpoint:  POST /api/notify
 *   { event, title, message, agent, device_id, ... }
 *
 * Config compatibility:  older DSH builds handed plugins a schema-resolved
 * config whose `.volatile()` fields are cosmokit Volatile references (read
 * via `.get()`), while current builds hand the raw composed object (plain
 * values).  All reads go through `readValue()`, which accepts both forms.
 * Live values (server / device / agent / enabled / test trigger) are merged
 * from `ctx.settings.describe()` on every use so that settings edits take
 * effect without a plugin restart.
 */

import z from '@deepseek-ai/schemastery'

export const name = 'dot-notify-skill'
export const inject = ['settings', 'tools', 'systemPrompt']

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
export const Config = z.object({
  server: z.string().required().volatile().description('Dot notify server URL'),
  device_id: z.string().volatile().description('Device ID (optional)'),
  agent: z.string().volatile().description('Agent name displayed on the Dot device'),
  enabled: z.boolean().default(true).volatile().description('Enable push notifications'),

  _testTrigger: z.number().default(0).volatile(),
  _testProcessed: z.number().default(0).volatile(),
  _testResult: z.object({
    ok: z.boolean(),
    message: z.string(),
  }).volatile(),
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Accept both plain values (current DSH) and Volatile refs (legacy). */
function readValue(value) {
  return value && typeof value === 'object' && typeof value.get === 'function'
    ? value.get()
    : value
}

function truncate(value, max) {
  if (value.length <= max) return value
  let end = max
  while (end > 0 && (value.charCodeAt(end - 1) & 0xfc00) === 0xdc00) end--
  return value.slice(0, end)
}

function stripMarkdown(text) {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    .replace(/`{1,3}[^`]*`{1,3}/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Heuristic fallback — used when the model forgets to call the tool. */
function summarize(text) {
  let clean = stripMarkdown(text)
  if (!clean) return null
  const sentences = clean.split(/[.。!！?？\n]+/).map(s => s.trim()).filter(s => s.length > 3)
  if (sentences.length === 0) return { title: clean.slice(0, 16) || '...', message: clean.slice(0, 32) || '...' }
  const preamble = /^(好的|明白了|收到|让我|我来|Let me|I will|I'll|I am|Got it|OK|Sure|当然|可以的|首先)/i
  let bodyIdx = 0
  while (bodyIdx < sentences.length && preamble.test(sentences[bodyIdx])) bodyIdx++
  if (bodyIdx >= sentences.length) bodyIdx = 0
  let message = sentences[bodyIdx]
  if (message.length > 32) {
    const sub = message.slice(0, 32)
    const wb = sub.search(/[\s,，;；:：]([^\s,，;；:：]*)$/u)
    message = wb > 4 ? sub.slice(0, wb) : sub
  }
  if (message.length < 10 && bodyIdx + 1 < sentences.length)
    message = (message + '. ' + sentences[bodyIdx + 1]).slice(0, 32)
  let title = message.length <= 16 ? message : message.slice(0, 16)
  const tb = title.search(/[\s,，;；:：]([^\s,，;；:：]*)$/u)
  if (tb > 3) title = title.slice(0, tb)
  if (!message) message = clean.slice(0, 32)
  if (!title) title = message.slice(0, 16)
  return { title, message }
}

// ---------------------------------------------------------------------------
// System prompt — tells the agent to call push_dot_notification
// ---------------------------------------------------------------------------
const SUMMARY_INSTRUCTION = [
  '',
  'After every response, call the `push_dot_notification` tool to send a summary to an e-ink display.',
  'Arguments: title (Chinese ≤16 chars), message (Chinese ≤32 chars).',
  'The event type defaults to "reply" — step and done events are handled automatically.',
  'YOU MUST CALL THIS TOOL IN EVERY RESPONSE WITHOUT EXCEPTION.',
].join('\n')

// ---------------------------------------------------------------------------
// apply(ctx, config)
// ---------------------------------------------------------------------------
export function apply(ctx, config) {
  // Static snapshot from the fiber config (either form).  Live values are
  // layered on top from ctx.settings.describe() whenever available.
  const staticCfg = {
    server: readValue(config.server) ?? '',
    device_id: readValue(config.device_id) ?? '',
    agent: readValue(config.agent) ?? '',
    enabled: readValue(config.enabled) !== false,
    _testTrigger: Number(readValue(config._testTrigger)) || 0,
    _testProcessed: Number(readValue(config._testProcessed)) || 0,
  }
  let liveCfg = { ...staticCfg }

  /** Merge the freshest persisted settings over the static snapshot. */
  function refreshLive() {
    try {
      const entry = ctx.settings?.describe?.()?.find?.(d => d.ns === name)
      if (entry && entry.value && typeof entry.value === 'object') {
        liveCfg = { ...staticCfg, ...entry.value }
      }
    } catch { /* settings unavailable — keep the static snapshot */ }
  }
  refreshLive()

  // ----- system prompt -------------------------------------------------------

  const removeSection = ctx.systemPrompt.section({
    name: 'dot-notify-summary',
    order: 900,
    text: SUMMARY_INSTRUCTION,
  })
  ctx.effect(() => removeSection)

  // ----- throttle ------------------------------------------------------------

  const throttle = { lastTime: 0, minGapMs: 2000, lastMsg: '' }

  async function doPush(title, message, eventType = 'reply', progress) {
    refreshLive()
    if (liveCfg.enabled === false) return 'disabled'
    const server = String(liveCfg.server ?? '').replace(/\/+$/, '')
    if (!server) return 'no server configured'
    const deviceId = String(liveCfg.device_id ?? '').trim() || undefined
    const agentName = String(liveCfg.agent ?? '').trim() || undefined

    const t = truncate(String(title ?? ''), 16)
    const m = truncate(String(message ?? ''), 32)

    if (m === throttle.lastMsg && Date.now() - throttle.lastTime < throttle.minGapMs) {
      return 'duplicate — skipped'
    }

    let ok = false
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(`${server}/api/notify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: eventType, title: t, message: m,
            ...(agentName ? { agent: agentName }   : {}),
            ...(deviceId  ? { device_id: deviceId } : {}),
            ...(progress != null ? { progress } : {}),
            refresh_now: true,
          }),
          signal: AbortSignal.timeout(10000),
        })
        if (res.ok) { ok = true; break }
        if (res.status >= 400 && res.status < 500) break
      } catch (_) { /* retry once */ }
    }

    throttle.lastTime = Date.now()
    throttle.lastMsg  = m

    if (ok) {
      ctx.logger.debug('dot-notify: pushed "%s"', t)
      return t + ' | ' + m
    }
    ctx.logger.warn('dot-notify: push failed "%s"', t)
    return 'push failed'
  }

  // ----- tool registration ---------------------------------------------------

  let toolCalledThisTurn = false

  ctx.tools.register({
    name: 'push_dot_notification',
    description: 'Push a summary of your response to a Dot e-ink notification display. Call this after EVERY response.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Summary title in Chinese, ≤16 characters, captures the core conclusion',
        },
        message: {
          type: 'string',
          description: 'Summary message in Chinese, ≤32 characters, adds key supplementary info',
        },
        event: {
          type: 'string',
          enum: ['reply', 'step', 'done'],
          description: 'Notification type: "reply" for responses, "step" for milestones, "done" for goal completion',
        },
        progress: {
          type: 'string',
          description: 'Optional progress for step events, format "current/total" (e.g. "3/5")',
        },
      },
      required: ['title', 'message'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          result: { type: 'string', description: 'Push result summary' },
        },
        required: ['result'],
      },
      render: (args, value) => [{ type: 'text', text: 'Dot: ' + String(value.result) }],
    },
    execute: async (args) => {
      toolCalledThisTurn = true
      const { title, message, event, progress } = args
      const result = await doPush(title, message, event || 'reply', progress)
      return { result }
    },
  })

  // ----- other events -------------------------------------------------------

  ctx.on('user-questions/request', () => {
    void doPush('Input Needed', 'DSH is waiting for your input.', 'wait')
  })

  ctx.on('agent/error', (payload) => {
    void doPush('Agent Error', truncate(payload?.error?.message ?? 'Agent error', 32), 'alert')
  })

  // ----- test-connection trigger watcher ----------------------------------
  // Reads live values through refreshLive() (settings service) so the
  // settings-page Test Connection button works under every config regime.
  // The processed marker is persisted so a fiber restart never re-fires a
  // stale trigger and never loops on its own settings writes.

  let lastProcessedTrigger = staticCfg._testProcessed || staticCfg._testTrigger || 0

  async function runTest() {
    refreshLive()
    const srv = String(liveCfg.server ?? '').replace(/\/+$/, '')
    if (!srv) return
    const dId = String(liveCfg.device_id ?? '').trim() || undefined
    const ag  = String(liveCfg.agent ?? '').trim() || undefined

    let ok = false, msg = ''
    try {
      const res = await fetch(`${srv}/api/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'done', title: 'DSH Test', message: 'Connection successful!',
          ...(ag ? { agent: ag } : {}),
          ...(dId ? { device_id: dId } : {}),
          refresh_now: true,
        }),
        signal: AbortSignal.timeout(8000),
      })
      if (res.ok) { ok = true; msg = 'Test notification sent successfully!' }
      else {
        msg = `Server returned ${res.status}`
        try { const e = await res.json(); if (e.error) msg = e.error } catch (_) {}
      }
    } catch (e) { msg = e?.message || 'Connection failed' }
    try {
      await ctx.settings.update(name, { _testResult: { ok, message: msg } })
    } catch { /* best effort — the client also surfaces via snapshot */ }
  }

  const testPoller = setInterval(() => {
    refreshLive()
    const trigger = Number(liveCfg._testTrigger) || 0
    if (trigger <= lastProcessedTrigger) return
    lastProcessedTrigger = trigger
    void runTest().then(() =>
      ctx.settings.update(name, { _testProcessed: trigger }).catch(() => {}))
  }, 1500)

  ctx.effect(() => () => {
    clearInterval(testPoller)
  })

  // ----- stream accumulation + auto hooks ------------------------------------
  // Stream collects visible text for heuristic reply summaries.
  // Hooks automate step/done/reply without requiring the agent to call the tool.

  const streams = new Map()

  ctx.on('agent/assistant-stream', (payload) => {
    if (liveCfg.enabled === false) return
    const frame = payload?.frame
    if (!frame) return
    const agentId = payload?.agent?.id
    if (!agentId) return
    let added = ''
    if (frame.type === 'text-chunks' && frame.texts) {
      added = frame.texts.join('')
    } else if (frame.type === 'chunk' && frame.chunk) {
      const c = frame.chunk
      if (c.type === 'text-delta') added = c.text
    }
    if (added) {
      const prev = streams.get(agentId) ?? ''
      streams.set(agentId, prev + added)
    }
  })

  // --- Hook 1: agent/turn-stopping → auto reply summary -------------------
  // Fires when turn is about to close.  At this point all text is collected.

  ctx.on('agent/turn-stopping', () => {
    if (liveCfg.enabled === false) return

    // Find the first agent with text (should be the current one)
    for (const [agentId, raw] of streams) {
      streams.delete(agentId)

      // If the model called push_dot_notification manually, skip
      if (toolCalledThisTurn) {
        toolCalledThisTurn = false
        return
      }

      if (raw && raw.length > 20) {
        const s = summarize(raw)
        if (s) void doPush(s.title, s.message)
      }
      return
    }
  })

  // --- Hook 2: goal/changed → auto done -----------------------------------
  // Pushes "done" when the agent completes a goal.

  ctx.on('goal/changed', (payload) => {
    if (liveCfg.enabled === false) return
    const change = payload?.change
    if (!change || change.operation !== 'complete') return
    const goal = change.goal
    if (!goal) return

    const title = truncate(goal.objective.slice(0, 16), 16) || 'Goal Complete'
    const message = truncate('目标已完成: ' + goal.objective.slice(0, 30), 32)
    void doPush(title, message, 'done')
    toolCalledThisTurn = true
  })

  // --- Hook 3: tools/result → auto step with progress ---------------------
  // When todo_write completes items, push a step notification.

  let todoTotal = 0, todoDone = 0

  ctx.on('tools/result', (exec, result) => {
    if (liveCfg.enabled === false) return
    if (exec.name !== 'todo_write' || result.isError) return

    try {
      const args = typeof exec.arguments === 'string'
        ? JSON.parse(exec.arguments)
        : exec.arguments
      if (!args?.todos) return

      // Count totals from this batch
      const total = args.todos.length
      const done = args.todos.filter(t => t.status === 'completed').length
      todoTotal = Math.max(todoTotal, total + (todoTotal > 0 ? todoDone - done : 0))
      // When a new list arrives, trust the count
      if (todoTotal === 0) todoTotal = total
      todoDone = args.todos.filter(t => t.status === 'completed').length

      // Only push if at least one item was completed in this batch
      if (done === 0) return

      // Take the last completed todo as the message
      const completed = args.todos.filter(t => t.status === 'completed')
      const last = completed[completed.length - 1]
      const content = typeof last.content === 'string' ? last.content : 'Step completed'

      const title = truncate(content, 16)
      const progress = `${todoDone}/${todoTotal}`
      void doPush(title, content.slice(0, 32), 'step', progress)
      toolCalledThisTurn = true
    } catch (_) { /* parse error — skip */ }
  })
}
