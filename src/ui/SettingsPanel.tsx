import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  CONTEXT_CHAR_LIMITS,
  DEFAULT_CONFIG,
  resolveConfig,
  sameConfig,
  type NextPromptConfig,
  type PromptStyle,
  type TriggerMode,
} from '../config.ts'
import type { PredictionStore } from '../client-store.ts'
import { createFallbackTranslator, type TranslateFn } from './i18n.ts'

const REPO_URL = 'https://github.com/jhlbzl/dsh-prompt-tab'
const SPONSOR_QR_PRIMARY = 'https://cdn.jsdelivr.net/gh/jhlbzl/dsh-prompt-tab@main/assets/sponsor.png'
const SPONSOR_QR_FALLBACK = 'https://raw.githubusercontent.com/jhlbzl/dsh-prompt-tab/main/assets/sponsor.png'

export interface ConfigFormSnapshotLike {
  readonly status: 'loading' | 'ready' | 'unavailable'
  readonly value: Record<string, unknown> | undefined
  readonly writable: boolean
  readonly revision?: number | undefined
}

export interface ConfigPathOp {
  readonly op: 'set' | 'unset'
  readonly path: readonly string[]
  readonly value?: unknown
}

export interface ConfigPageFormLike {
  readonly state: ConfigFormSnapshotLike
  mutate(ops: readonly ConfigPathOp[], expectedRevision?: number): Promise<boolean>
}

export interface SharedConfigFormLike {
  getSnapshot(): ConfigFormSnapshotLike
  subscribe(listener: () => void): () => void
  set?(field: string, value: unknown): Promise<boolean>
  mutate(ops: readonly ConfigPathOp[], expectedRevision?: number): Promise<boolean>
}

export interface SharedFormRef {
  getSnapshot(): SharedConfigFormLike | undefined
  subscribe(listener: () => void): () => void
}

interface ModelOption {
  readonly route: string
  readonly label: string
}

export interface SettingsPanelProps {
  readonly view?: 'page' | 'summary'
  readonly form?: ConfigPageFormLike
  readonly sharedFormRef?: SharedFormRef
  readonly useNextPromptConfig: <T>(selector: (config: NextPromptConfig) => T) => T
  readonly store: PredictionStore
  readonly t?: TranslateFn
}

const FALLBACK_T = createFallbackTranslator()
const NOOP_SUBSCRIBE = () => () => {}
const ABSENT_FORM_SNAPSHOT: ConfigFormSnapshotLike = Object.freeze({
  status: 'unavailable',
  value: undefined,
  writable: false,
  revision: undefined,
})

async function postHostApi(path: string, body = '{}'): Promise<Response> {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  }
  const resp = await fetch(path, init)
  if (resp.status === 404 && !path.startsWith('/')) {
    return fetch(`/${path}`, init)
  }
  return resp
}

export function SettingsPanel(props: SettingsPanelProps) {
  const { view = 'page', form: directForm, sharedFormRef, useNextPromptConfig, store, t = FALLBACK_T } = props
  const syncedConfig = useNextPromptConfig(c => c)

  const sharedForm = useSyncExternalStore(
    sharedFormRef ? sharedFormRef.subscribe : NOOP_SUBSCRIBE,
    sharedFormRef ? sharedFormRef.getSnapshot : () => undefined,
    sharedFormRef ? sharedFormRef.getSnapshot : () => undefined,
  )

  const sharedSnapshot = useSyncExternalStore(
    sharedForm ? listener => sharedForm.subscribe(listener) : NOOP_SUBSCRIBE,
    sharedForm ? () => sharedForm.getSnapshot() : () => ABSENT_FORM_SNAPSHOT,
    sharedForm ? () => sharedForm.getSnapshot() : () => ABSENT_FORM_SNAPSHOT,
  )

  const effectiveSource: ConfigFormSnapshotLike | undefined =
    directForm?.state ?? (sharedForm ? sharedSnapshot : undefined)
  const hasWriter = directForm !== undefined || sharedForm !== undefined

  const saved = useMemo(
    () => (effectiveSource?.value !== undefined ? resolveConfig(effectiveSource.value) : syncedConfig),
    [effectiveSource?.value, syncedConfig],
  )
  const [draft, setDraft] = useState<NextPromptConfig>(() => saved)
  const draftRef = useRef<NextPromptConfig>(draft)
  draftRef.current = draft

  const [models, setModels] = useState<ModelOption[]>([])
  const [modelsState, setModelsState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [modelsHintKey, setModelsHintKey] = useState<string>('')
  const [modelsHttpCode, setModelsHttpCode] = useState<number | null>(null)
  const [statusKey, setStatusKey] = useState<string>('')
  const [showQr, setShowQr] = useState(false)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingPatchRef = useRef<Partial<NextPromptConfig>>({})

  useEffect(() => {
    if (!sameConfig(saved, draftRef.current) && Object.keys(pendingPatchRef.current).length === 0) {
      setDraft(saved)
    }
  }, [saved])

  const loadModels = useCallback(async () => {
    setModelsState('loading')
    setModelsHintKey('')
    setModelsHttpCode(null)
    try {
      const resp = await postHostApi('api/dsh-prompt-tab/models')
      if (!resp.ok) {
        setModelsState('error')
        setModelsHintKey('model.error')
        setModelsHttpCode(resp.status)
        return
      }
      const data = (await resp.json()) as { ok?: boolean; models?: ModelOption[] }
      const list = Array.isArray(data?.models) ? data.models : []
      setModels(list)
      setModelsState('ready')
      if (list.length === 0) setModelsHintKey('model.empty')
    } catch {
      setModelsState('error')
      setModelsHintKey('model.error')
    }
  }, [])

  useEffect(() => {
    if (view !== 'page') return undefined
    let active = true
    void (async () => {
      if (!active) return
      await loadModels()
    })()
    return () => { active = false }
  }, [view, loadModels])

  useEffect(() => () => {
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current)
  }, [])

  const ready = effectiveSource?.status === 'ready'
  const readOnly = !(hasWriter && ready && effectiveSource?.writable === true)

  const flushPatch = useCallback(async (patch: Partial<NextPromptConfig>) => {
    const entries = Object.entries(patch)
    if (entries.length === 0) return
    const ops: ConfigPathOp[] = entries.map(([key, value]) => ({
      op: 'set',
      path: [key],
      value,
    }))
    try {
      let ok = false
      if (directForm !== undefined) {
        ok = await directForm.mutate(ops)
      } else if (sharedForm !== undefined) {
        ok = await sharedForm.mutate(ops)
      }
      setStatusKey(ok ? 'status.saved' : 'status.rejected')
      if (!ok) setDraft(saved)
    } catch {
      setStatusKey('status.saveFailed')
      setDraft(saved)
    }
  }, [directForm, sharedForm, saved])

  const commit = useCallback((patch: Partial<NextPromptConfig>, debounceMs = 0) => {
    if (readOnly) return
    setDraft(prev => resolveConfig({ ...prev, ...patch }))
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch }

    const run = () => {
      const toSend = pendingPatchRef.current
      pendingPatchRef.current = {}
      void flushPatch(toSend)
    }
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current)
    if (debounceMs > 0) {
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null
        run()
      }, debounceMs)
    } else {
      run()
    }
  }, [readOnly, flushPatch])

  const handleClearCache = useCallback(() => {
    store.clearAll()
    void postHostApi('api/dsh-prompt-tab/clear-cache')
      .then(r => setStatusKey(r.ok ? 'status.cacheCleared' : 'status.localCleared'))
      .catch(() => setStatusKey('status.localCleared'))
  }, [store])

  const handleReset = useCallback(() => {
    commit({ ...DEFAULT_CONFIG }, 0)
    setStatusKey('status.reset')
  }, [commit])

  if (view === 'summary') {
    const key = !saved.enabled
      ? 'summary.off'
      : saved.triggerMode === 'auto'
        ? (saved.style === 'complete' ? 'summary.onAutoComplete' : 'summary.onAutoConcise')
        : (saved.style === 'complete' ? 'summary.onManualComplete' : 'summary.onManualConcise')
    return (
      <span style={{ color: 'var(--dsw-alias-label-secondary)', fontSize: 12 }}>
        {t(key)}
      </span>
    )
  }

  const config = draft
  const selectedRouteMissing = config.modelOverride !== '' && !models.some(m => m.route === config.modelOverride)
  const modelHintText = modelsHintKey !== ''
    ? `${t(modelsHintKey)}${modelsHttpCode !== null ? ` (HTTP ${modelsHttpCode})` : ''}`
    : t('model.hint')

  return (
    <div className="dsh-pt-settings">
      <div className="dsh-pt-head">
        <div>
          <div className="dsh-pt-title-row">
            <h2 className="dsh-pt-title">{t('title')}</h2>
            <span className="dsh-pt-ver">{t('version')}</span>
          </div>
          <p className="dsh-pt-sub">
            {t('subtitlePrefix')}
            <span className="dsh-pt-kbd">Tab</span>
            {t('subtitleMid')}
            <span className="dsh-pt-kbd">Ctrl+Z</span>
            {t('subtitleSuffix')}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={config.enabled}
          aria-label={t('enable.aria')}
          className="dsh-pt-switch"
          disabled={readOnly}
          onClick={() => commit({ enabled: !config.enabled })}
        />
      </div>

      <div className="dsh-pt-card">
        <div className="dsh-pt-row">
          <div className="dsh-pt-copy">
            <span className="dsh-pt-label">{t('trigger.label')}</span>
            <span className="dsh-pt-hint">{t('trigger.hint')}</span>
          </div>
          <div className="dsh-pt-seg">
            {([
              ['auto', t('trigger.auto')],
              ['manual', t('trigger.manual')],
            ] as Array<[TriggerMode, string]>).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                disabled={readOnly}
                className={`dsh-pt-seg-btn${config.triggerMode === mode ? ' dsh-pt-seg-btn-active' : ''}`}
                onClick={() => commit({ triggerMode: mode })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="dsh-pt-row">
          <div className="dsh-pt-copy">
            <span className="dsh-pt-label">{t('style.label')}</span>
            <span className="dsh-pt-hint">{t('style.hint')}</span>
          </div>
          <div className="dsh-pt-seg">
            {([
              ['complete', t('style.complete')],
              ['concise', t('style.concise')],
            ] as Array<[PromptStyle, string]>).map(([st, label]) => (
              <button
                key={st}
                type="button"
                disabled={readOnly}
                className={`dsh-pt-seg-btn${config.style === st ? ' dsh-pt-seg-btn-active' : ''}`}
                onClick={() => commit({ style: st })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="dsh-pt-row">
          <div className="dsh-pt-copy">
            <span className="dsh-pt-label">{t('model.label')}</span>
            <span className="dsh-pt-hint">{modelHintText}</span>
          </div>
          <div className="dsh-pt-model-ctrl">
            <select
              className="dsh-pt-select"
              disabled={readOnly}
              value={config.modelOverride}
              onChange={e => commit({ modelOverride: e.target.value })}
            >
              <option value="">
                {modelsState === 'loading' ? t('model.loading') : t('model.default')}
              </option>
              {selectedRouteMissing && (
                <option value={config.modelOverride}>{config.modelOverride}</option>
              )}
              {models.map(m => (
                <option key={m.route} value={m.route}>
                  {m.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="dsh-pt-btn"
              disabled={modelsState === 'loading'}
              onClick={() => { void loadModels() }}
            >
              {modelsState === 'loading' ? '…' : t('model.refresh')}
            </button>
          </div>
        </div>

        <div className="dsh-pt-row">
          <div className="dsh-pt-copy">
            <span className="dsh-pt-label">{t('chars.label')}</span>
            <span className="dsh-pt-hint">{t('chars.hint')}</span>
          </div>
          <div className="dsh-pt-range-wrap">
            <input
              type="range"
              className="dsh-pt-range"
              disabled={readOnly}
              min={CONTEXT_CHAR_LIMITS.min}
              max={CONTEXT_CHAR_LIMITS.max}
              step={200}
              value={config.maxContextChars}
              onChange={e => commit({ maxContextChars: Number(e.target.value) }, 160)}
            />
            <span className="dsh-pt-val">{config.maxContextChars} {t('chars.unit')}</span>
          </div>
        </div>

        <div className="dsh-pt-row">
          <div className="dsh-pt-copy">
            <span className="dsh-pt-label">{t('badge.label')}</span>
            <span className="dsh-pt-hint">{t('badge.hint')}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.showBadge}
            aria-label={t('badge.aria')}
            className="dsh-pt-switch"
            disabled={readOnly}
            onClick={() => commit({ showBadge: !config.showBadge })}
          />
        </div>

        <div className="dsh-pt-row">
          <div className="dsh-pt-copy">
            <span className="dsh-pt-label">{t('hotkeys.label')}</span>
            <span className="dsh-pt-hint">{t('hotkeys.hint')}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.hotkeysEnabled}
            aria-label={t('hotkeys.aria')}
            className="dsh-pt-switch"
            disabled={readOnly}
            onClick={() => commit({ hotkeysEnabled: !config.hotkeysEnabled })}
          />
        </div>
      </div>

      <div className="dsh-pt-footer">
        <span className="dsh-pt-status">
          {readOnly
            ? (effectiveSource?.status === 'loading' ? t('status.loading') : t('status.readonly'))
            : (statusKey !== '' ? t(statusKey) : t('status.default'))}
        </span>
        <div className="dsh-pt-actions">
          <button type="button" className="dsh-pt-btn" onClick={handleClearCache}>
            {t('btn.clearCache')}
          </button>
          <button type="button" className="dsh-pt-btn" disabled={readOnly} onClick={handleReset}>
            {t('btn.reset')}
          </button>
        </div>
      </div>

      <div className="dsh-pt-support-footer">
        <span>{t('support.note')}</span>
        <span className="dsh-pt-support-links">
          <a className="dsh-pt-support-link" href={REPO_URL} target="_blank" rel="noreferrer">
            {t('support.star')}
          </a>
          <button
            type="button"
            className="dsh-pt-support-link"
            aria-expanded={showQr}
            onClick={() => setShowQr(v => !v)}
          >
            {t(showQr ? 'support.hide' : 'support.coffee')}
          </button>
        </span>
      </div>

      {showQr && (
        <div className="dsh-pt-sponsor-box">
          <img
            className="dsh-pt-sponsor-img"
            src={SPONSOR_QR_PRIMARY}
            alt={t('support.coffee')}
            onError={e => { if (e.currentTarget.src !== SPONSOR_QR_FALLBACK) e.currentTarget.src = SPONSOR_QR_FALLBACK }}
          />
          <p className="dsh-pt-sponsor-cap">{t('support.caption')}</p>
        </div>
      )}
    </div>
  )
}
