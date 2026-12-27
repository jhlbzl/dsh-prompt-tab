import {
  parseModelRoute,
  type NextPromptConfig,
  type PromptStyle,
} from '../config.ts'
import { buildConversationExcerpt, type SessionEventLike } from './context-slice.ts'
import { buildPredictionPrompt, cleanPrediction } from './prompt-builder.ts'

export interface HostLlmModelInfo {
  readonly id: string
  readonly name?: string
  readonly reasoning?: {
    /** DSH 0.4+ ordered from least to greatest reasoning effort. */
    readonly efforts?: readonly { readonly id: string; readonly name?: string }[]
    readonly defaultEffort?: string
    /** Legacy compatibility shape. */
    readonly supportedEfforts?: readonly string[]
    readonly canDisableThinking?: boolean
  }
}

export interface HostLlmProviderInfo {
  readonly id: string
  readonly name?: string
}

export interface HostPreparedCall {
  readonly config: Record<string, unknown>
  stream(options: Record<string, unknown>): AsyncIterable<{
    readonly type?: string
    readonly text?: string
    readonly block?: { readonly type?: string; readonly text?: string }
  }>
}

export interface HostLlmServiceLike {
  listProviders(): HostLlmProviderInfo[]
  listModels(provider: string): Promise<readonly HostLlmModelInfo[]>
  prepareCall(
    config: Record<string, unknown>,
    signal?: AbortSignal,
    configure?: (controls: Record<string, unknown>, model: HostLlmModelInfo) => Record<string, unknown>,
  ): Promise<HostPreparedCall>
}

export interface HostSessionLike {
  readonly id: string
  readonly seq: number
  readEvents(fromSeq?: number, toSeqExclusive?: number): Promise<readonly SessionEventLike[]>
}

export interface HostSessionsServiceLike {
  get(id: string): HostSessionLike | undefined
}

export interface AvailableModelOption {
  readonly route: string
  readonly provider: string
  readonly model: string
  readonly label: string
}

export interface PredictResponse {
  readonly ok: boolean
  readonly suggestion: string | null
  readonly style: PromptStyle
  readonly model: string | null
  readonly cached: boolean
  readonly latencyMs: number
  readonly reason?: string
}

interface CacheEntry {
  readonly suggestion: string
  readonly model: string
  readonly createdAt: number
}

const REQUEST_TIMEOUT_MS = 15_000
const MAX_CACHE_ENTRIES = 64
const REASONING_OUTPUT_FLOOR = 1024
const ZERO_THINKING_EFFORTS = new Set(['none', 'off', 'disabled', 'no', '0'])

export function selectFastReasoningControls(
  controls: Record<string, unknown>,
  modelInfo: HostLlmModelInfo | undefined,
): Record<string, unknown> {
  const reasoning = modelInfo?.reasoning
  if (!reasoning) return controls

  const effortIds: string[] = []
  if (Array.isArray(reasoning.efforts)) {
    for (const item of reasoning.efforts) {
      if (item && typeof item.id === 'string' && item.id.length > 0) {
        effortIds.push(item.id)
      }
    }
  }
  if (effortIds.length === 0 && Array.isArray(reasoning.supportedEfforts)) {
    for (const id of reasoning.supportedEfforts) {
      if (typeof id === 'string' && id.length > 0) effortIds.push(id)
    }
  }

  let selectedEffort: string | undefined
  for (const id of effortIds) {
    if (ZERO_THINKING_EFFORTS.has(id.toLowerCase())) {
      selectedEffort = id
      break
    }
  }
  if (selectedEffort === undefined) {
    for (const preferred of ['minimal', 'low']) {
      const hit = effortIds.find(id => id.toLowerCase() === preferred)
      if (hit !== undefined) {
        selectedEffort = hit
        break
      }
    }
  }
  if (selectedEffort === undefined && effortIds.length > 0) {
    // DSH contract: `reasoning.efforts` is ordered from least to greatest effort.
    selectedEffort = effortIds[0]
  }

  const thinkingOff = selectedEffort !== undefined && ZERO_THINKING_EFFORTS.has(selectedEffort.toLowerCase())
  const next: Record<string, unknown> = selectedEffort !== undefined
    ? { ...controls, reasoningEffort: selectedEffort }
    : { ...controls }

  if (!thinkingOff) {
    const curMax = typeof next.maxTokens === 'number' && Number.isFinite(next.maxTokens) ? next.maxTokens : 0
    if (curMax < REASONING_OUTPUT_FLOOR) {
      next.maxTokens = REASONING_OUTPUT_FLOOR
    }
  }
  return next
}

export class NextPromptPredictor {
  private readonly cache = new Map<string, CacheEntry>()
  private readonly inFlight = new Map<string, Promise<PredictResponse>>()

  clearCache(sessionId?: string): number {
    if (!sessionId) {
      const count = this.cache.size
      this.cache.clear()
      return count
    }
    const prefix = `${sessionId}|`
    let removed = 0
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key)
        removed += 1
      }
    }
    return removed
  }

  private cacheGet(key: string): CacheEntry | undefined {
    const hit = this.cache.get(key)
    if (hit === undefined) return undefined
    this.cache.delete(key)
    this.cache.set(key, hit)
    return hit
  }

  private cacheSet(key: string, entry: CacheEntry): void {
    if (this.cache.has(key)) this.cache.delete(key)
    this.cache.set(key, entry)
    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
  }

  async listModels(llm: HostLlmServiceLike): Promise<AvailableModelOption[]> {
    let providers: HostLlmProviderInfo[] = []
    try {
      providers = llm.listProviders() ?? []
    } catch {
      return []
    }
    const groups = await Promise.all(providers.map(async (provider) => {
      if (!provider?.id) return []
      try {
        const models = (await llm.listModels(provider.id)) ?? []
        const items: AvailableModelOption[] = []
        for (const m of models) {
          if (!m?.id) continue
          const route = `${provider.id}/${m.id}`
          const pLabel = provider.name && provider.name !== provider.id ? provider.name : provider.id
          const mLabel = m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id
          items.push({
            route,
            provider: provider.id,
            model: m.id,
            label: `${pLabel} · ${mLabel}`,
          })
        }
        return items
      } catch {
        // Ignore a single failing provider without breaking model discovery.
        return []
      }
    }))
    return groups.flat()
  }

  async predict(input: {
    readonly sessionId: string
    readonly style?: PromptStyle
    readonly force?: boolean
    readonly config: NextPromptConfig
    readonly sessions: HostSessionsServiceLike
    readonly llm: HostLlmServiceLike
    readonly signal?: AbortSignal
  }): Promise<PredictResponse> {
    const started = performance.now()
    const style: PromptStyle = input.style ?? input.config.style

    if (!input.config.enabled) {
      return { ok: true, suggestion: null, style, model: null, cached: false, latencyMs: 0, reason: 'disabled' }
    }

    const session = input.sessions.get(input.sessionId)
    if (session === undefined) {
      return { ok: true, suggestion: null, style, model: null, cached: false, latencyMs: 0, reason: 'session-not-found' }
    }

    const fromSeq = Math.max(0, (typeof session.seq === 'number' ? session.seq : 0) - 80)
    const events = await session.readEvents(fromSeq)
    const excerpt = buildConversationExcerpt(events, input.config.maxContextChars, 6)
    if (excerpt.turns.length === 0 || excerpt.text.trim() === '') {
      return { ok: true, suggestion: null, style, model: null, cached: false, latencyMs: 0, reason: 'empty-session' }
    }

    let route = parseModelRoute(input.config.modelOverride) ?? excerpt.sessionRoute
    if (route === null) {
      const models = await this.listModels(input.llm)
      if (models.length > 0) {
        route = { provider: models[0]!.provider, model: models[0]!.model }
      }
    }
    if (route === null) {
      return { ok: false, suggestion: null, style, model: null, cached: false, latencyMs: 0, reason: 'no-model-route' }
    }

    const routeKey = `${route.provider}/${route.model}`
    const cacheKey = `${input.sessionId}|${excerpt.lastSeq}|${style}|${routeKey}`
    const previousCached = this.cache.get(cacheKey)?.suggestion

    if (!input.force) {
      const cached = this.cacheGet(cacheKey)
      if (cached !== undefined) {
        return {
          ok: true,
          suggestion: cached.suggestion,
          style,
          model: cached.model,
          cached: true,
          latencyMs: Math.round(performance.now() - started),
        }
      }
      const pending = this.inFlight.get(cacheKey)
      if (pending !== undefined) return pending
    }

    const run = (async (): Promise<PredictResponse> => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('timeout')), REQUEST_TIMEOUT_MS)
      const onParentAbort = () => controller.abort(input.signal?.reason)
      if (input.signal !== undefined) {
        if (input.signal.aborted) controller.abort(input.signal.reason)
        else input.signal.addEventListener('abort', onParentAbort, { once: true })
      }

      try {
        const prompt = buildPredictionPrompt(excerpt, style, input.force ? previousCached : undefined)
        const call = await input.llm.prepareCall(
          {
            provider: route.provider,
            model: route.model,
            maxTokens: prompt.maxTokens,
          },
          controller.signal,
          (controls, modelInfo) => selectFastReasoningControls(controls, modelInfo),
        )

        const messages = [
          {
            role: 'user',
            content: [{ type: 'text', text: prompt.user }],
          },
        ]

        let textOut = ''
        let fallbackBlockText = ''
        for await (const chunk of call.stream({
          ...call.config,
          messages,
          system: prompt.system,
          sessionId: session.id,
          signal: controller.signal,
        })) {
          if (controller.signal.aborted) break
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
            textOut += chunk.text
          } else if (
            chunk.type === 'block-end'
            && chunk.block?.type === 'text'
            && typeof chunk.block.text === 'string'
          ) {
            fallbackBlockText += chunk.block.text
          }
        }

        const cleaned = cleanPrediction(textOut || fallbackBlockText, style)
        const latencyMs = Math.round(performance.now() - started)
        if (cleaned === null) {
          return { ok: true, suggestion: null, style, model: routeKey, cached: false, latencyMs, reason: 'empty-output' }
        }

        this.cacheSet(cacheKey, { suggestion: cleaned, model: routeKey, createdAt: Date.now() })
        return {
          ok: true,
          suggestion: cleaned,
          style,
          model: routeKey,
          cached: false,
          latencyMs,
        }
      } catch (error) {
        const latencyMs = Math.round(performance.now() - started)
        const aborted = controller.signal.aborted
        return {
          ok: false,
          suggestion: null,
          style,
          model: routeKey,
          cached: false,
          latencyMs,
          reason: aborted ? 'aborted' : (error instanceof Error ? error.message.slice(0, 140) : 'predict-failed'),
        }
      } finally {
        clearTimeout(timer)
        input.signal?.removeEventListener('abort', onParentAbort)
      }
    })()

    if (!input.force) {
      this.inFlight.set(cacheKey, run)
      void run.finally(() => {
        if (this.inFlight.get(cacheKey) === run) this.inFlight.delete(cacheKey)
      })
    }
    return run
  }
}
