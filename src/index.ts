import z from '@deepseek-ai/schemastery'
import {
  CONTEXT_CHAR_LIMITS,
  DEFAULT_CONFIG,
  PROMPT_STYLES,
  TRIGGER_MODES,
  resolveConfig,
  type NextPromptConfig,
  type PromptStyle,
} from './config.ts'
import {
  NextPromptPredictor,
  type HostLlmServiceLike,
  type HostSessionsServiceLike,
} from './host/predictor.ts'

export const name = 'next-prompt'

export const Config = z.object({
  enabled: z.boolean().default(DEFAULT_CONFIG.enabled).volatile(),
  triggerMode: z.union(TRIGGER_MODES.map(v => z.const(v))).default(DEFAULT_CONFIG.triggerMode).volatile(),
  style: z.union(PROMPT_STYLES.map(v => z.const(v))).default(DEFAULT_CONFIG.style).volatile(),
  modelOverride: z.string().default(DEFAULT_CONFIG.modelOverride).volatile(),
  maxContextChars: z.number().min(CONTEXT_CHAR_LIMITS.min).max(CONTEXT_CHAR_LIMITS.max).default(DEFAULT_CONFIG.maxContextChars).volatile(),
  showBadge: z.boolean().default(DEFAULT_CONFIG.showBadge).volatile(),
  hotkeysEnabled: z.boolean().default(DEFAULT_CONFIG.hotkeysEnabled).volatile(),
})

interface HostConnectionFetchLike {
  register(route: {
    readonly path: string
    readonly methods: readonly string[]
    readonly requestBody: 'buffered'
    readonly fetch: (request: Request) => Promise<Response>
  }): () => void
}

interface HostContextLike {
  readonly connection?: { readonly fetch?: HostConnectionFetchLike }
  readonly sessions?: HostSessionsServiceLike
  readonly llm?: HostLlmServiceLike
  effect(setup: () => (() => void) | void, label?: string): void
  inject(deps: readonly string[], callback: (subCtx: HostContextLike) => void): void
}

type VolatileRef<T> = { get?: () => T; getSnapshot?: () => T } | T

export function readLiveConfig(raw: Record<string, VolatileRef<unknown>> | undefined): NextPromptConfig {
  if (!raw) return { ...DEFAULT_CONFIG }
  const flat: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(raw)) {
    if (val !== null && typeof val === 'object') {
      if (typeof (val as { get?: unknown }).get === 'function') {
        flat[key] = (val as { get: () => unknown }).get()
        continue
      }
      if (typeof (val as { getSnapshot?: unknown }).getSnapshot === 'function') {
        flat[key] = (val as { getSnapshot: () => unknown }).getSnapshot()
        continue
      }
    }
    flat[key] = val
  }
  return resolveConfig(flat)
}

function jsonResponse(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { 'cache-control': 'no-store' },
  })
}

export function apply(ctx: HostContextLike, rawConfig?: Record<string, VolatileRef<unknown>>): void {
  const predictor = new NextPromptPredictor()

  ctx.effect(() => () => {
    predictor.clearCache()
  }, 'dsh-next-prompt: clear cache on unload')

  ctx.inject(['connection', 'sessions', 'llm'], (subCtx) => {
    const fetchReg = subCtx.connection?.fetch?.register?.bind(subCtx.connection.fetch)
    const sessions = subCtx.sessions
    const llm = subCtx.llm
    if (!fetchReg || !sessions || !llm) return

    subCtx.effect(() => fetchReg({
      path: '/api/dsh-next-prompt/predict',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        let body: Record<string, unknown>
        try {
          body = (await request.json()) as Record<string, unknown>
        } catch {
          return jsonResponse({ ok: false, suggestion: null, reason: 'invalid-json' }, 400)
        }
        const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
        if (sessionId === '') {
          return jsonResponse({ ok: false, suggestion: null, reason: 'missing-session-id' }, 400)
        }
        const style: PromptStyle | undefined =
          body?.style === 'concise' || body?.style === 'complete' ? body.style : undefined
        const force = body?.force === true
        const config = readLiveConfig(rawConfig)
        const res = await predictor.predict({
          sessionId,
          style,
          force,
          config,
          sessions,
          llm,
          signal: request.signal,
        })
        return jsonResponse(res)
      },
    }), 'dsh-next-prompt: predict route')

    subCtx.effect(() => fetchReg({
      path: '/api/dsh-next-prompt/models',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async () => {
        const models = await predictor.listModels(llm)
        return jsonResponse({ ok: true, models })
      },
    }), 'dsh-next-prompt: models route')

    subCtx.effect(() => fetchReg({
      path: '/api/dsh-next-prompt/clear-cache',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        let sessionId: string | undefined
        try {
          const body = (await request.json()) as Record<string, unknown>
          if (typeof body?.sessionId === 'string' && body.sessionId.trim() !== '') {
            sessionId = body.sessionId.trim()
          }
        } catch {
          // Empty body clears all cache entries.
        }
        const cleared = predictor.clearCache(sessionId)
        return jsonResponse({ ok: true, cleared })
      },
    }), 'dsh-next-prompt: clear-cache route')
  })
}
