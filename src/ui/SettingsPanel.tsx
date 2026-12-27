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
}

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
  const { view = 'page', form: directForm, sharedFormRef, useNextPromptConfig, store } = props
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
  const [modelsHint, setModelsHint] = useState<string>('')
  const [statusMsg, setStatusMsg] = useState<string>('')
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingPatchRef = useRef<Partial<NextPromptConfig>>({})

  useEffect(() => {
    if (!sameConfig(saved, draftRef.current) && Object.keys(pendingPatchRef.current).length === 0) {
      setDraft(saved)
    }
  }, [saved])

  const loadModels = useCallback(async () => {
    setModelsState('loading')
    setModelsHint('')
    try {
      const resp = await postHostApi('api/dsh-next-prompt/models')
      if (!resp.ok) {
        setModelsState('error')
        setModelsHint(`模型列表读取失败 (HTTP ${resp.status})`)
        return
      }
      const data = (await resp.json()) as { ok?: boolean; models?: ModelOption[] }
      const list = Array.isArray(data?.models) ? data.models : []
      setModels(list)
      setModelsState('ready')
      if (list.length === 0) {
        setModelsHint('未检测到已启用的模型，请检查模型供应商或点击刷新。')
      }
    } catch {
      setModelsState('error')
      setModelsHint('模型列表读取失败，请点击刷新重试。')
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
      setStatusMsg(ok ? '已自动保存' : '保存被拒绝，已回退')
      if (!ok) setDraft(saved)
    } catch {
      setStatusMsg('保存失败')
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
    void postHostApi('api/dsh-next-prompt/clear-cache')
      .then(r => setStatusMsg(r.ok ? '内存缓存已清空' : '本地状态已清空'))
      .catch(() => setStatusMsg('本地状态已清空'))
  }, [store])

  const handleReset = useCallback(() => {
    commit({ ...DEFAULT_CONFIG }, 0)
    setStatusMsg('已恢复默认设置')
  }, [commit])

  if (view === 'summary') {
    const modeLabel = saved.triggerMode === 'auto' ? '自动' : '仅手动'
    const styleLabel = saved.style === 'complete' ? '完整版' : '精简版'
    return (
      <span style={{ color: 'var(--dsw-alias-label-secondary)', fontSize: 12 }}>
        {saved.enabled ? `已启用 · ${modeLabel} · ${styleLabel}` : '已关闭'}
      </span>
    )
  }

  const config = draft
  const selectedRouteMissing = config.modelOverride !== '' && !models.some(m => m.route === config.modelOverride)

  return (
    <div className="dsh-np-settings">
      <div className="dsh-np-head">
        <div>
          <div className="dsh-np-title-row">
            <h2 className="dsh-np-title">下一句提示</h2>
            <span className="dsh-np-ver">v0.1.0</span>
          </div>
          <p className="dsh-np-sub">
            根据当前会话上下文在空输入框中呈现灰色幽灵提示词，按 <span className="dsh-np-kbd">Tab</span> 填入（绝不自动发送，可 <span className="dsh-np-kbd">Ctrl+Z</span> 撤回）。
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={config.enabled}
          aria-label="启用下一句提示"
          className="dsh-np-switch"
          disabled={readOnly}
          onClick={() => commit({ enabled: !config.enabled })}
        />
      </div>

      <div className="dsh-np-card">
        <div className="dsh-np-row">
          <div className="dsh-np-copy">
            <span className="dsh-np-label">触发方式</span>
            <span className="dsh-np-hint">自动模式仅在每轮回复结束时预测一次，浏览历史不重复消耗额度。</span>
          </div>
          <div className="dsh-np-seg">
            {([
              ['auto', '自动'],
              ['manual', '仅手动 (Alt+P)'],
            ] as Array<[TriggerMode, string]>).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                disabled={readOnly}
                className={`dsh-np-seg-btn${config.triggerMode === mode ? ' dsh-np-seg-btn-active' : ''}`}
                onClick={() => commit({ triggerMode: mode })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="dsh-np-row">
          <div className="dsh-np-copy">
            <span className="dsh-np-label">提示词风格</span>
            <span className="dsh-np-hint">完整版自动补齐目标、范围与验收标准；聊天中按 Alt+S 可随时切换。</span>
          </div>
          <div className="dsh-np-seg">
            {([
              ['complete', '完整工程版'],
              ['concise', '精简 1 句'],
            ] as Array<[PromptStyle, string]>).map(([st, label]) => (
              <button
                key={st}
                type="button"
                disabled={readOnly}
                className={`dsh-np-seg-btn${config.style === st ? ' dsh-np-seg-btn-active' : ''}`}
                onClick={() => commit({ style: st })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="dsh-np-row">
          <div className="dsh-np-copy">
            <span className="dsh-np-label">预测专用轻量模型</span>
            <span className="dsh-np-hint">
              {modelsHint || '推荐指定一个快速低价模型（如 Flash）；留空则跟随当前会话模型。'}
            </span>
          </div>
          <div className="dsh-np-model-ctrl">
            <select
              className="dsh-np-select"
              disabled={readOnly}
              value={config.modelOverride}
              onChange={e => commit({ modelOverride: e.target.value })}
            >
              <option value="">
                {modelsState === 'loading' ? '正在读取可用模型…' : '跟随当前会话模型（默认）'}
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
              className="dsh-np-btn"
              disabled={modelsState === 'loading'}
              onClick={() => { void loadModels() }}
            >
              {modelsState === 'loading' ? '…' : '刷新'}
            </button>
          </div>
        </div>

        <div className="dsh-np-row">
          <div className="dsh-np-copy">
            <span className="dsh-np-label">输入上下文字符上限</span>
            <span className="dsh-np-hint">仅截取最近几轮精简文本，自动剔除大段代码与二进制附件以节省 Token。</span>
          </div>
          <div className="dsh-np-range-wrap">
            <input
              type="range"
              className="dsh-np-range"
              disabled={readOnly}
              min={CONTEXT_CHAR_LIMITS.min}
              max={CONTEXT_CHAR_LIMITS.max}
              step={200}
              value={config.maxContextChars}
              onChange={e => commit({ maxContextChars: Number(e.target.value) }, 160)}
            />
            <span className="dsh-np-val">{config.maxContextChars} 字</span>
          </div>
        </div>

        <div className="dsh-np-row">
          <div className="dsh-np-copy">
            <span className="dsh-np-label">显示右侧 Tab 提示标签</span>
            <span className="dsh-np-hint">在幽灵字最右侧固定显示极淡的「Tab · 完整/精简」角标。</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.showBadge}
            aria-label="显示右侧 Tab 提示标签"
            className="dsh-np-switch"
            disabled={readOnly}
            onClick={() => commit({ showBadge: !config.showBadge })}
          />
        </div>

        <div className="dsh-np-row">
          <div className="dsh-np-copy">
            <span className="dsh-np-label">快捷热键（Alt+P / Alt+S）</span>
            <span className="dsh-np-hint">空框按 Alt+P 手动预测/换一句，按 Alt+S 切换风格，Esc 隐藏。</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.hotkeysEnabled}
            aria-label="启用快捷热键"
            className="dsh-np-switch"
            disabled={readOnly}
            onClick={() => commit({ hotkeysEnabled: !config.hotkeysEnabled })}
          />
        </div>
      </div>

      <div className="dsh-np-footer">
        <span className="dsh-np-status">
          {readOnly
            ? (effectiveSource?.status === 'loading' ? '正在同步配置…' : '当前配置表单为只读状态。')
            : (statusMsg || '预测结果仅驻留内存，绝不写入会话日志。')}
        </span>
        <div className="dsh-np-actions">
          <button type="button" className="dsh-np-btn" onClick={handleClearCache}>
            清空内存缓存
          </button>
          <button type="button" className="dsh-np-btn" disabled={readOnly} onClick={handleReset}>
            恢复默认
          </button>
        </div>
      </div>
    </div>
  )
}
