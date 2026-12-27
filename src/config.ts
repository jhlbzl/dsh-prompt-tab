export const TRIGGER_MODES = ['auto', 'manual'] as const
export type TriggerMode = (typeof TRIGGER_MODES)[number]

export const PROMPT_STYLES = ['concise', 'complete'] as const
export type PromptStyle = (typeof PROMPT_STYLES)[number]

export interface NextPromptConfig {
  enabled: boolean
  triggerMode: TriggerMode
  style: PromptStyle
  /** Optional `provider/model` route for fast low-cost prediction. Empty = follow active session model. */
  modelOverride: string
  /** Hard cap on extracted conversation characters sent to the auxiliary model. */
  maxContextChars: number
  /** Show subtle `Tab` keycap hint at the right edge of ghost text. */
  showBadge: boolean
  /** Enable `Alt+P` (manual predict/refresh) and `Alt+S` (toggle concise/complete). */
  hotkeysEnabled: boolean
}

export const DEFAULT_CONFIG: Readonly<NextPromptConfig> = Object.freeze({
  enabled: true,
  triggerMode: 'auto',
  style: 'complete',
  modelOverride: '',
  maxContextChars: 3200,
  showBadge: true,
  hotkeysEnabled: true,
})

export type NextPromptConfigKey = keyof NextPromptConfig

export const CONFIG_FIELDS: readonly NextPromptConfigKey[] = [
  'enabled',
  'triggerMode',
  'style',
  'modelOverride',
  'maxContextChars',
  'showBadge',
  'hotkeysEnabled',
]

export const CONTEXT_CHAR_LIMITS = Object.freeze({ min: 1200, max: 6000 })

export function parseModelRoute(value: string): { provider: string; model: string } | null {
  const trimmed = value.trim()
  if (trimmed === '') return null
  const slash = trimmed.indexOf('/')
  if (slash <= 0 || slash === trimmed.length - 1) return null
  const provider = trimmed.slice(0, slash).trim()
  const model = trimmed.slice(slash + 1).trim()
  if (provider === '' || model === '') return null
  return { provider, model }
}

export function resolveConfig(raw: unknown): NextPromptConfig {
  const obj = (raw !== null && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const triggerMode: TriggerMode = obj.triggerMode === 'manual' ? 'manual' : 'auto'
  const style: PromptStyle = obj.style === 'concise' ? 'concise' : 'complete'
  const rawModel = typeof obj.modelOverride === 'string' ? obj.modelOverride.trim() : DEFAULT_CONFIG.modelOverride
  const modelOverride = rawModel === '' || parseModelRoute(rawModel) !== null ? rawModel : ''
  const rawChars = typeof obj.maxContextChars === 'number' && Number.isFinite(obj.maxContextChars)
    ? Math.round(obj.maxContextChars)
    : DEFAULT_CONFIG.maxContextChars
  const maxContextChars = Math.min(CONTEXT_CHAR_LIMITS.max, Math.max(CONTEXT_CHAR_LIMITS.min, rawChars))

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_CONFIG.enabled,
    triggerMode,
    style,
    modelOverride,
    maxContextChars,
    showBadge: typeof obj.showBadge === 'boolean' ? obj.showBadge : DEFAULT_CONFIG.showBadge,
    hotkeysEnabled: typeof obj.hotkeysEnabled === 'boolean' ? obj.hotkeysEnabled : DEFAULT_CONFIG.hotkeysEnabled,
  }
}

export function sameConfig(a: NextPromptConfig, b: NextPromptConfig): boolean {
  return a.enabled === b.enabled
    && a.triggerMode === b.triggerMode
    && a.style === b.style
    && a.modelOverride === b.modelOverride
    && a.maxContextChars === b.maxContextChars
    && a.showBadge === b.showBadge
    && a.hotkeysEnabled === b.hotkeysEnabled
}
