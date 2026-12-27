import type { PromptStyle } from './config.ts'

export type NoticeCode = 'empty-session' | 'no-model' | 'failed'

export interface SessionPrediction {
  readonly status: 'idle' | 'loading' | 'ready'
  readonly suggestion: string | null
  readonly style: PromptStyle
  readonly model: string | null
  readonly latencyMs: number
  readonly manualLoading: boolean
  readonly dismissed: boolean
  readonly notice: NoticeCode | null
}

export const EMPTY_PREDICTION: SessionPrediction = Object.freeze({
  status: 'idle',
  suggestion: null,
  style: 'complete',
  model: null,
  latencyMs: 0,
  manualLoading: false,
  dismissed: false,
  notice: null,
})

interface PredictApiResponse {
  readonly ok?: boolean
  readonly suggestion?: string | null
  readonly style?: PromptStyle
  readonly model?: string | null
  readonly latencyMs?: number
  readonly reason?: string
}

const NOTICE_TTL_MS = 2600

function mapReasonToNotice(reason: string | undefined): NoticeCode {
  if (reason === 'empty-session' || reason === 'session-not-found') return 'empty-session'
  if (reason === 'no-model-route') return 'no-model'
  return 'failed'
}

export class PredictionStore {
  private readonly entries = new Map<string, SessionPrediction>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly noticeTimers = new Map<string, ReturnType<typeof setTimeout>>()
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

  private clearNoticeTimer(sessionId: string): void {
    const timer = this.noticeTimers.get(sessionId)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.noticeTimers.delete(sessionId)
    }
  }

  private scheduleNoticeClear(sessionId: string): void {
    this.clearNoticeTimer(sessionId)
    const timer = setTimeout(() => {
      this.noticeTimers.delete(sessionId)
      const cur = this.entries.get(sessionId)
      if (cur !== undefined && cur.notice !== null) {
        this.entries.set(sessionId, { ...cur, notice: null })
        this.emit()
      }
    }, NOTICE_TTL_MS)
    this.noticeTimers.set(sessionId, timer)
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
    this.clearNoticeTimer(sessionId)
    const prev = this.entries.get(sessionId)
    if (prev === undefined || (prev.suggestion === null && prev.status === 'idle' && prev.notice === null)) return
    this.entries.set(sessionId, {
      ...prev,
      status: 'idle',
      suggestion: null,
      manualLoading: false,
      dismissed: true,
      notice: null,
    })
    this.emit()
  }

  clearAll(): void {
    for (const ctrl of this.controllers.values()) ctrl.abort()
    for (const timer of this.noticeTimers.values()) clearTimeout(timer)
    this.controllers.clear()
    this.noticeTimers.clear()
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
    this.clearNoticeTimer(sessionId)
    const controller = new AbortController()
    this.controllers.set(sessionId, controller)
    const isManual = Boolean(options.manual)

    const prev = this.get(sessionId)
    this.entries.set(sessionId, {
      ...prev,
      status: 'loading',
      style,
      manualLoading: isManual,
      dismissed: false,
      notice: null,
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
        const notice: NoticeCode | null = isManual ? 'failed' : null
        this.entries.set(sessionId, { ...EMPTY_PREDICTION, style, notice })
        if (notice !== null) this.scheduleNoticeClear(sessionId)
        this.emit()
        return
      }
      const data = (await resp.json()) as PredictApiResponse
      if (controller.signal.aborted) return
      const suggestion = typeof data.suggestion === 'string' && data.suggestion.trim() !== ''
        ? data.suggestion.trim()
        : null
      const notice: NoticeCode | null =
        suggestion === null && isManual ? mapReasonToNotice(data.reason) : null
      this.entries.set(sessionId, {
        status: suggestion !== null ? 'ready' : 'idle',
        suggestion,
        style: data.style ?? style,
        model: typeof data.model === 'string' ? data.model : null,
        latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : 0,
        manualLoading: false,
        dismissed: false,
        notice,
      })
      if (notice !== null) this.scheduleNoticeClear(sessionId)
      this.emit()
    } catch {
      if (controller.signal.aborted) return
      const notice: NoticeCode | null = isManual ? 'failed' : null
      this.entries.set(sessionId, { ...EMPTY_PREDICTION, style, notice })
      if (notice !== null) this.scheduleNoticeClear(sessionId)
      this.emit()
    } finally {
      if (this.controllers.get(sessionId) === controller) {
        this.controllers.delete(sessionId)
      }
    }
  }
}
