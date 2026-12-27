export interface SessionEventLike {
  readonly seq?: number
  readonly type?: string
  readonly data?: unknown
}

export interface ConversationExcerpt {
  readonly turns: readonly { role: 'user' | 'assistant' | 'error'; text: string }[]
  readonly text: string
  readonly lastSeq: number
  readonly language: 'zh' | 'en'
  readonly sessionRoute: { provider: string; model: string } | null
}

const SKIPPED_USER_SOURCES = new Set([
  'inject',
  'skill',
  'file-change',
  'cron',
  'system',
  'reminder',
  'heartbeat',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Extract plain visible text from DSH UserMessage / AssistantMessage content blocks. */
export function extractVisibleText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block === 'string') {
      parts.push(block)
      continue
    }
    if (!isRecord(block)) continue
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/** Compact long code blocks, base64 URIs, and noisy whitespace so prompt budget stays small. */
export function compactExcerptText(raw: string, maxLen: number): string {
  const cleaned = raw
    .replace(/data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=]{40,}/gi, '[二进制数据已省略]')
    .replace(/```[\s\S]*?```/g, (block) => (block.length > 260 ? '[代码块已省略]' : block))
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()

  if (cleaned.length <= maxLen) return cleaned
  const headLen = Math.floor(maxLen * 0.42)
  const tailLen = Math.max(0, maxLen - headLen - 9)
  return `${cleaned.slice(0, headLen).trimEnd()}\n…[已截断]…\n${cleaned.slice(cleaned.length - tailLen).trimStart()}`
}

export function detectLanguage(texts: readonly string[]): 'zh' | 'en' {
  let cjk = 0
  let latin = 0
  for (const t of texts) {
    for (const ch of t) {
      const code = ch.charCodeAt(0)
      if (code >= 0x4e00 && code <= 0x9fff) cjk += 1
      else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) latin += 1
    }
  }
  if (cjk >= 4) return 'zh'
  return latin > cjk * 3 ? 'en' : 'zh'
}

export function buildConversationExcerpt(
  events: readonly SessionEventLike[],
  maxChars: number,
  maxTurns = 6,
): ConversationExcerpt {
  const budget = Math.max(600, Math.min(8000, Math.round(maxChars)))
  const rawTurns: Array<{ role: 'user' | 'assistant' | 'error'; text: string; seq: number }> = []
  let sessionRoute: { provider: string; model: string } | null = null
  let lastSeq = 0

  for (const ev of events) {
    const seq = typeof ev.seq === 'number' && Number.isFinite(ev.seq) ? ev.seq : 0
    const data = isRecord(ev.data) ? ev.data : null

    if (ev.type === 'request/context' && data !== null) {
      if (typeof data.provider === 'string' && data.provider && typeof data.model === 'string' && data.model) {
        sessionRoute = { provider: data.provider, model: data.model }
      }
      continue
    }

    if (ev.type === 'request/header' && data !== null) {
      const header = isRecord(data.header) ? data.header : null
      const cfg = header !== null && isRecord(header.config) ? header.config : null
      if (cfg !== null && typeof cfg.provider === 'string' && cfg.provider && typeof cfg.model === 'string' && cfg.model) {
        sessionRoute = { provider: cfg.provider, model: cfg.model }
      }
      continue
    }

    if (ev.type === 'user/message' && data !== null) {
      const source = isRecord(data.source) ? data.source : null
      const sourceKind = typeof source?.kind === 'string' ? source.kind.toLowerCase() : ''
      if (sourceKind !== '' && SKIPPED_USER_SOURCES.has(sourceKind)) continue
      const text = extractVisibleText(data.content).trim()
      if (text !== '') {
        rawTurns.push({ role: 'user', text, seq })
        if (seq > lastSeq) lastSeq = seq
      }
      continue
    }

    if (ev.type === 'assistant/message' && data !== null) {
      const msg = isRecord(data.message) ? data.message : data
      const text = extractVisibleText(msg.content).trim()
      if (text !== '') {
        rawTurns.push({ role: 'assistant', text, seq })
        if (seq > lastSeq) lastSeq = seq
      }
      continue
    }

    if (ev.type === 'tool/result' && data !== null && isRecord(data.error)) {
      const reason = typeof data.error.reason === 'string'
        ? data.error.reason
        : (typeof data.error.code === 'string' ? data.error.code : 'tool error')
      const summary = reason.trim().slice(0, 180)
      if (summary !== '') {
        rawTurns.push({ role: 'error', text: summary, seq })
        if (seq > lastSeq) lastSeq = seq
      }
    }
  }

  const recent = rawTurns.slice(-Math.max(2, maxTurns))
  const perTurnMax = Math.max(220, Math.floor(budget / Math.max(1, recent.length)))
  const compacted = recent.map(item => ({
    role: item.role,
    text: compactExcerptText(item.text, perTurnMax),
  }))

  const selected: Array<{ role: 'user' | 'assistant' | 'error'; text: string }> = []
  let used = 0
  for (let i = compacted.length - 1; i >= 0; i--) {
    const item = compacted[i]!
    const label = item.role === 'user' ? '用户' : item.role === 'assistant' ? '助手' : '工具报错'
    const line = `[${label}] ${item.text}`
    if (selected.length > 0 && used + line.length + 2 > budget) break
    selected.unshift(item)
    used += line.length + 2
  }

  const text = selected
    .map(item => `[${item.role === 'user' ? '用户' : item.role === 'assistant' ? '助手' : '工具报错'}] ${item.text}`)
    .join('\n\n')
    .slice(0, budget)

  const userTexts = selected.filter(t => t.role === 'user').map(t => t.text)
  const language = detectLanguage(userTexts.length > 0 ? userTexts : selected.map(t => t.text))

  return {
    turns: selected,
    text,
    lastSeq,
    language,
    sessionRoute,
  }
}
