import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  CONTEXT_CHAR_LIMITS,
  DEFAULT_CONFIG,
  resolveConfig,
  type NextPromptConfig,
  type PromptStyle,
  type TriggerMode,
} from '../config.ts'
import type { PredictionStore } from '../client-store.ts'

export interface SharedConfigFormLike {
  useFields?: () => Record<string, unknown>
  useStatus?: () => { readonly dirty?: boolean; readonly saving?: boolean; readonly error?: string }
  setField?: (key: string, value: unknown) => void
  save?: () => Promise<void> | void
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
  readonly form?: SharedConfigFormLike
  readonly sharedFormRef?: SharedFormRef
  readonly useNextPromptConfig: <T>(selector: (config: NextPromptConfig) => T) => T
  readonly store: PredictionStore
}

export function SettingsPanel(props: SettingsPanelProps) {
  const { view = 'page', form: directForm, sharedFormRef, useNextPromptConfig, store } = props
  const syncedConfig = useNextPromptConfig(c => c)
  const sharedForm = useSyncExternalStore(
    sharedFormRef?.subscribe ?? (() => () => {}),
    () => sharedFormRef?.getSnapshot(),
    () => sharedFormRef?.getSnapshot(),
  )
  const form = directForm ?? sharedForm
  const formFields = form?.useFields?.()
  const config = formFields !== undefined ? resolveConfig({ ...syncedConfig, ...formFields }) : syncedConfig

  const [models, setModels] = useState<ModelOption[]>([])
  const [statusMsg, setStatusMsg] = useState<string>('')
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (view !== 'page') return undefined
    let active = true
    void fetch('api/dsh-next-prompt/models', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
      .then(r => (r.ok ? r.json() : null))
      .then((data: { models?: ModelOption[] } | null) => {
        if (!active || !data || !Array.isArray(data.models)) return
        setModels(data.models)
      })
      .catch(() => {})
    return () => { active = false }
  }, [view])

  useEffect(() => () => {
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current)
  }, [])

  const commit = useCallback((patch: Partial<NextPromptConfig>, debounceMs = 0) => {
    if (!form?.setField) return
    for (const [key, val] of Object.entries(patch)) {
      form.setField(key, val)
    }
    const doSave = () => {
      try {
        const res = form.save?.()
        if (res && typeof (res as Promise<void>).then === 'function') {
          void (res as Promise<void>).then(() => setStatusMsg('已自动保存')).catch(() => setStatusMsg('保存失败'))
        } else {
          setStatusMsg('已自动保存')
        }
      } catch {
        setStatusMsg('保存失败')
      }
    }
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current)
    if (debounceMs > 0) {
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null
        doSave()
      }, debounceMs)
    } else {
      doSave()
    }
  }, [form])

  const handleClearCache = useCallback(() => {
    store.clearAll()
    void fetch('api/dsh-next-prompt/clear-cache', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
      .then(() => setStatusMsg('内存缓存已清空'))
      .catch(() => setStatusMsg('本地状态已清空'))
  }, [store])

  const handleReset = useCallback(() => {
    commit({ ...DEFAULT_CONFIG }, 0)
    setStatusMsg('已恢复默认设置')
  }, [commit])

  if (view === 'summary') {
    const modeLabel = config.triggerMode === 'auto' ? '自动' : '仅手动'
    const styleLabel = config.style === 'complete' ? '完整版' : '精简版'
    return (
      <span style={{ color: 'var(--dsw-alias-label-secondary)', fontSize: 12 }}>
        {config.enabled ? `已启用 · ${modeLabel} · ${styleLabel}` : '已关闭'}
      </span>
    )
  }

  const readOnly = form === undefined || typeof form.setField !== 'function'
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
            <span className="dsh-np-hint">推荐指定一个快速低价模型（如 Flash）；留空则跟随当前会话模型。</span>
          </div>
          <select
            className="dsh-np-select"
            disabled={readOnly}
            value={config.modelOverride}
            onChange={e => commit({ modelOverride: e.target.value })}
          >
            <option value="">跟随当前会话模型（默认）</option>
            {selectedRouteMissing && (
              <option value={config.modelOverride}>{config.modelOverride}</option>
            )}
            {models.map(m => (
              <option key={m.route} value={m.route}>
                {m.label}
              </option>
            ))}
          </select>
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
          {readOnly ? '请从“包含的组件 → next-prompt”进入以修改配置。' : (statusMsg || '预测结果仅驻留内存，绝不写入会话日志。')}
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
