import type { PromptStyle } from './config.ts'

export interface SessionPrediction {
  readonly status: 'idle' | 'loading' | 'ready'
  readonly suggestion: string | null
  readonly style: PromptStyle
  readonly model: string | null
  readonly latencyMs: number
  readonly manualLoading: boolean
  readonly dismissed: boolean
}

export const EMPTY_PREDICTION: SessionPrediction = Object.freeze({
  status: 'idle',
  suggestion: null,
  style: 'complete',
  model: null,
  latencyMs: 0,
  manualLoading: false,
  dismissed: false,
})

interface PredictApiResponse {
  readonly ok?: boolean
  readonly suggestion?: string | null
  readonly style?: PromptStyle
  readonly model?: string | null
  readonly latencyMs?: number
}

export class PredictionStore {
  private readonly entries = new Map<string, SessionPrediction>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly styleOverrides = new Map<string, PromptStyle>()
  private readonly listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  get(sessionId: string): SessionPrediction {
    return this.entries.get(sessionId) ?? EMPTY_PREDICTION
  }

  getEffectiveStyle(sessionId: string, defaultStyle: PromptStyle): PromptStyle {
    return this.styleOverrides.get(sessionId) ?? defaultStyle
  }

  toggleStyle(sessionId: string, defaultStyle: PromptStyle): PromptStyle {
    const current = this.getEffectiveStyle(sessionId, defaultStyle)
    const next: PromptStyle = current === 'complete' ? 'concise' : 'complete'
    this.styleOverrides.set(sessionId, next)
    return next
  }

  abort(sessionId: string): void {
    const prev = this.controllers.get(sessionId)
    if (prev !== undefined) {
      prev.abort()
      this.controllers.delete(sessionId)
    }
  }

  dismiss(sessionId: string): void {
    this.abort(sessionId)
    const prev = this.entries.get(sessionId)
    if (prev === undefined || (prev.suggestion === null && prev.status === 'idle')) return
    this.entries.set(sessionId, {
      ...prev,
      status: 'idle',
      suggestion: null,
      manualLoading: false,
      dismissed: true,
    })
    this.emit()
  }

  clearAll(): void {
    for (const ctrl of this.controllers.values()) ctrl.abort()
    this.controllers.clear()
    this.entries.clear()
    this.styleOverrides.clear()
    this.emit()
  }

  async request(
    sessionId: string,
    style: PromptStyle,
    options: { readonly force?: boolean; readonly manual?: boolean } = {},
  ): Promise<void> {
    if (!sessionId) return
    this.abort(sessionId)
    const controller = new AbortController()
    this.controllers.set(sessionId, controller)

    const prev = this.get(sessionId)
    this.entries.set(sessionId, {
      ...prev,
      status: 'loading',
      style,
      manualLoading: Boolean(options.manual),
      dismissed: false,
    })
    this.emit()

    try {
      const init: RequestInit = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          style,
          force: Boolean(options.force),
        }),
        signal: controller.signal,
      }
      let resp = await fetch('api/dsh-next-prompt/predict', init)
      if (resp.status === 404 && !controller.signal.aborted) {
        resp = await fetch('/api/dsh-next-prompt/predict', init)
      }
      if (controller.signal.aborted) return
      if (!resp.ok) {
        this.entries.set(sessionId, {
          ...EMPTY_PREDICTION,
          style,
        })
        this.emit()
        return
      }
      const data = (await resp.json()) as PredictApiResponse
      if (controller.signal.aborted) return
      const suggestion = typeof data.suggestion === 'string' && data.suggestion.trim() !== ''
        ? data.suggestion.trim()
        : null
      this.entries.set(sessionId, {
        status: suggestion !== null ? 'ready' : 'idle',
        suggestion,
        style: data.style ?? style,
        model: typeof data.model === 'string' ? data.model : null,
        latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : 0,
        manualLoading: false,
        dismissed: false,
      })
      this.emit()
    } catch {
      if (controller.signal.aborted) return
      this.entries.set(sessionId, {
        ...EMPTY_PREDICTION,
        style,
      })
      this.emit()
    } finally {
      if (this.controllers.get(sessionId) === controller) {
        this.controllers.delete(sessionId)
      }
    }
  }
}
