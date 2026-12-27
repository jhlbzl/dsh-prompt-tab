import {
  CONFIG_FIELDS,
  resolveConfig,
  sameConfig,
  type NextPromptConfig,
} from './config.ts'
import { PredictionStore } from './client-store.ts'
import { GhostPlaceholder, PromptController } from './ui/GhostPlaceholder.tsx'
import { EN_MESSAGES, LOCALE_NAMESPACE, ZH_MESSAGES } from './ui/i18n.ts'
import { SettingsPanel, type SharedConfigFormLike } from './ui/SettingsPanel.tsx'
import { NEXT_PROMPT_STYLES } from './ui/styles.ts'

export const inject = ['slots']

interface SyncedConfigRef<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

type SyncedNextPromptConfig = {
  readonly [K in keyof NextPromptConfig]?: SyncedConfigRef<NextPromptConfig[K]>
}

interface ClientContextLike {
  readonly slots: {
    inject(slotName: string, setup: () => () => void): () => void
    register(entry: Record<string, unknown>, component: unknown): () => void
  }
  readonly locale?: {
    register(namespace: string, lang: string, dict: Readonly<Record<string, string>>): () => void
  }
  readonly configForms?: {
    get(rowId: string): SharedConfigFormLike | undefined
  }
  effect(setup: () => (() => void) | void, label?: string): void
  inject(deps: readonly string[], callback: (subCtx: ClientContextLike) => void): void
}

function createConfigObservable(refs: SyncedNextPromptConfig) {
  const readRaw = (): Record<string, unknown> => {
    const raw: Record<string, unknown> = {}
    for (const field of CONFIG_FIELDS) {
      const ref = refs[field]
      if (ref !== undefined && typeof ref.getSnapshot === 'function') raw[field] = ref.getSnapshot()
    }
    return raw
  }
  let cached = resolveConfig(readRaw())
  return {
    getSnapshot(): NextPromptConfig {
      const next = resolveConfig(readRaw())
      if (!sameConfig(next, cached)) cached = next
      return cached
    },
    subscribe(listener: () => void): () => void {
      const disposers: Array<() => void> = []
      for (const field of CONFIG_FIELDS) {
        const ref = refs[field]
        if (ref !== undefined && typeof ref.subscribe === 'function') {
          disposers.push(ref.subscribe(listener))
        }
      }
      return () => {
        for (const d of disposers.splice(0)) d()
      }
    },
  }
}

export function apply(ctx: ClientContextLike, config?: Partial<SyncedNextPromptConfig>): void {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-dsh-prompt-tab-styles', '')
    style.textContent = NEXT_PROMPT_STYLES
    document.head.appendChild(style)
    return () => { style.remove() }
  }, 'dsh-prompt-tab: styles')

  const store = new PredictionStore()
  ctx.effect(() => () => {
    store.clearAll()
  }, 'dsh-prompt-tab: prediction store cleanup')

  const nextPromptConfig = createConfigObservable((config ?? {}) as SyncedNextPromptConfig)

  let currentSharedForm: SharedConfigFormLike | undefined
  const formListeners = new Set<() => void>()
  const sharedFormRef = {
    getSnapshot: () => currentSharedForm,
    subscribe: (listener: () => void) => {
      formListeners.add(listener)
      return () => { formListeners.delete(listener) }
    },
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['locale'], (subCtx) => {
      const loc = subCtx.locale
      if (loc === undefined || typeof loc.register !== 'function') return
      subCtx.effect(() => {
        const offZh = loc.register(LOCALE_NAMESPACE, 'zh', ZH_MESSAGES)
        const offEn = loc.register(LOCALE_NAMESPACE, 'en', EN_MESSAGES)
        return () => {
          offZh()
          offEn()
        }
      }, 'dsh-prompt-tab: locale dictionaries')
    })

    ctx.inject(['configForms'], (subCtx) => {
      const service = subCtx.configForms
      if (service === undefined || typeof service.get !== 'function') return
      const next = service.get('prompt-tab')
      if (next !== currentSharedForm) {
        currentSharedForm = next
        for (const l of formListeners) l()
      }
      subCtx.effect(() => () => {
        if (currentSharedForm !== undefined) {
          currentSharedForm = undefined
          for (const l of formListeners) l()
        }
      }, 'dsh-prompt-tab: detach shared form')
    })
  }
  ctx.effect(() => () => {
    currentSharedForm = undefined
    formListeners.clear()
  }, 'dsh-prompt-tab: shared form ref')

  ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
    name: 'conversation.input.overlay',
    id: 'prompt-tab-controller',
    order: 30,
    inject: () => ({
      hooks: { nextPromptConfig },
      store,
    }),
  }, PromptController))

  ctx.slots.inject('conversation.input.placeholder', () => ctx.slots.register({
    name: 'conversation.input.placeholder',
    id: 'prompt-tab-ghost',
    order: 20,
    locale: LOCALE_NAMESPACE,
    select: (owner: { readonly sessionId?: string }) => (
      nextPromptConfig.getSnapshot().enabled && owner?.sessionId ? owner.sessionId : null
    ),
    inject: () => ({
      hooks: { nextPromptConfig },
      store,
    }),
  }, GhostPlaceholder))

  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config',
    key: '@jamesdasd/dsh-prompt-tab',
    locale: LOCALE_NAMESPACE,
    inject: () => ({
      hooks: { nextPromptConfig },
      sharedFormRef,
      store,
    }),
  }, SettingsPanel))

  ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
    name: 'plugins.row.config',
    key: '@jamesdasd/dsh-prompt-tab#prompt-tab',
    locale: LOCALE_NAMESPACE,
    inject: () => ({
      hooks: { nextPromptConfig },
      sharedFormRef,
      store,
    }),
  }, SettingsPanel))
}
