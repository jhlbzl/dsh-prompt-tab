import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { NextPromptConfig } from '../config.ts'
import type { NoticeCode, PredictionStore } from '../client-store.ts'
import { createFallbackTranslator, type TranslateFn } from './i18n.ts'

export interface InputActionsLike {
  captureInsertion?: () => unknown
  insertText?: (text: string, span: unknown) => boolean
  setDraft?: (text: string) => void
}

export interface InputStateLike {
  readonly draft?: string
  readonly phase?: string
}

export interface SessionSnapshotLike {
  readonly running?: boolean
}

export interface PromptControllerProps {
  readonly sessionId: string
  readonly useSession?: <T>(selector: (snapshot: SessionSnapshotLike | undefined) => T) => T
  readonly useInput?: <T>(selector: (snapshot: InputStateLike | undefined) => T) => T
  readonly inputActions?: InputActionsLike
  readonly useNextPromptConfig: <T>(selector: (config: NextPromptConfig) => T) => T
  readonly store: PredictionStore
}

export interface GhostPlaceholderProps {
  readonly sessionId: string
  readonly useNextPromptConfig: <T>(selector: (config: NextPromptConfig) => T) => T
  readonly store: PredictionStore
  readonly t?: TranslateFn
}

const FALLBACK_T = createFallbackTranslator()

function isTriggerMenuOpen(): boolean {
  if (typeof document === 'undefined') return false
  return document.querySelector(
    '[data-composer-overlay] [role="listbox"], [data-composer-overlay] [role="menu"], [data-composer-overlay] [role="option"]',
  ) !== null
}

function isFocusInsideComposer(): boolean {
  if (typeof document === 'undefined') return false
  const active = document.activeElement
  if (!(active instanceof Element)) return false
  return active.closest('[data-composer-card]') !== null
}

function matchesAltKey(event: KeyboardEvent, code: string, keyChar: string): boolean {
  if (!event.altKey || event.ctrlKey || event.metaKey) return false
  return event.code === code || event.key.toLowerCase() === keyChar
}

function noticeKeyOf(code: NoticeCode): string {
  if (code === 'empty-session') return 'ghost.emptySession'
  if (code === 'no-model') return 'ghost.noModel'
  return 'ghost.failed'
}

export function PromptController(props: PromptControllerProps) {
  const { sessionId, useSession, useInput, inputActions, useNextPromptConfig, store } = props
  const config = useNextPromptConfig(c => c)
  const running = useSession ? useSession(s => Boolean(s?.running)) : false
  const draft = useInput ? useInput(s => s?.draft ?? '') : ''
  const phase = useInput ? useInput(s => s?.phase ?? 'plain') : 'plain'

  const prevRunningRef = useRef<boolean>(running)
  const prevSessionRef = useRef<string>(sessionId)
  const stateRef = useRef({ sessionId, config, running, draft, phase, inputActions })
  stateRef.current = { sessionId, config, running, draft, phase, inputActions }

  useEffect(() => {
    const prev = prevSessionRef.current
    if (prev !== sessionId) {
      store.abort(prev)
      prevSessionRef.current = sessionId
      prevRunningRef.current = running
    }
  }, [sessionId, running, store])

  useEffect(() => {
    const wasRunning = prevRunningRef.current
    prevRunningRef.current = running

    if (!config.enabled) {
      store.dismiss(sessionId)
      return undefined
    }
    if (running) {
      store.dismiss(sessionId)
      return undefined
    }
    if (wasRunning && !running && config.triggerMode === 'auto' && draft === '') {
      const style = store.getEffectiveStyle(sessionId, config.style)
      const timer = setTimeout(() => {
        if (stateRef.current.draft === '' && !stateRef.current.running && stateRef.current.config.enabled) {
          void store.request(sessionId, style, { force: false, manual: false })
        }
      }, 420)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [running, sessionId, config.enabled, config.triggerMode, config.style, draft, store])

  useEffect(() => {
    if (draft !== '') store.abort(sessionId)
  }, [draft, sessionId, store])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const cur = stateRef.current
      if (!cur.config.enabled) return
      if (event.isComposing || event.keyCode === 229) return
      if (cur.draft !== '' || cur.phase !== 'plain' || cur.running) return
      if (!isFocusInsideComposer()) return

      if (
        event.key === 'Tab'
        && !event.shiftKey
        && !event.ctrlKey
        && !event.altKey
        && !event.metaKey
      ) {
        if (isTriggerMenuOpen()) return
        const entry = store.get(cur.sessionId)
        if (entry.suggestion === null || entry.dismissed) return
        const text = entry.suggestion
        const actions = cur.inputActions
        if (!actions) return

        event.preventDefault()
        event.stopPropagation()

        let inserted = false
        if (typeof actions.captureInsertion === 'function' && typeof actions.insertText === 'function') {
          try {
            inserted = actions.insertText(text, actions.captureInsertion())
          } catch {
            inserted = false
          }
        }
        if (!inserted && typeof actions.setDraft === 'function') {
          actions.setDraft(text)
        }
        store.dismiss(cur.sessionId)
        return
      }

      if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const entry = store.get(cur.sessionId)
        if ((entry.suggestion !== null || entry.notice !== null) && !entry.dismissed) {
          event.preventDefault()
          store.dismiss(cur.sessionId)
        }
        return
      }

      if (!cur.config.hotkeysEnabled) return

      if (matchesAltKey(event, 'KeyP', 'p')) {
        event.preventDefault()
        event.stopPropagation()
        const style = store.getEffectiveStyle(cur.sessionId, cur.config.style)
        void store.request(cur.sessionId, style, { force: true, manual: true })
        return
      }

      if (matchesAltKey(event, 'KeyS', 's')) {
        event.preventDefault()
        event.stopPropagation()
        const nextStyle = store.toggleStyle(cur.sessionId, cur.config.style)
        void store.request(cur.sessionId, nextStyle, { force: false, manual: true })
      }
    }

    const onCompositionStart = () => {
      const cur = stateRef.current
      if (isFocusInsideComposer()) store.dismiss(cur.sessionId)
    }

    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('compositionstart', onCompositionStart, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('compositionstart', onCompositionStart, true)
    }
  }, [store])

  return null
}

export function GhostPlaceholder(props: GhostPlaceholderProps) {
  const { sessionId, useNextPromptConfig, store, t = FALLBACK_T } = props
  const config = useNextPromptConfig(c => c)
  const entry = useSyncExternalStore(
    store.subscribe,
    () => store.get(sessionId),
    () => store.get(sessionId),
  )
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const nativePlaceholderRef = useRef<string>('')

  useEffect(() => {
    const el = anchorRef.current
    if (el === null) return
    const holder = el.closest('[data-composer-placeholder]')
    const editor = holder?.previousElementSibling
    const nativeText = editor?.getAttribute('data-placeholder')
    if (nativeText) nativePlaceholderRef.current = nativeText
  }, [sessionId])

  if (config.enabled && entry.suggestion !== null && !entry.dismissed) {
    return (
      <span
        ref={anchorRef}
        className="dsh-np-ghost"
        data-dsh-next-prompt="ready"
      >
        <span className="dsh-np-text">{entry.suggestion}</span>
        {config.showBadge && (
          <span className="dsh-np-badge">
            {entry.style === 'complete' ? t('ghost.badgeComplete') : t('ghost.badgeConcise')}
          </span>
        )}
      </span>
    )
  }

  if (config.enabled && entry.status === 'loading' && entry.manualLoading) {
    return (
      <span ref={anchorRef} className="dsh-np-ghost" data-dsh-next-prompt="status">
        <span className="dsh-np-text dsh-np-loading">{t('ghost.loading')}</span>
      </span>
    )
  }

  if (config.enabled && entry.notice !== null && !entry.dismissed) {
    return (
      <span ref={anchorRef} className="dsh-np-ghost" data-dsh-next-prompt="status">
        <span className="dsh-np-text dsh-np-loading">{t(noticeKeyOf(entry.notice))}</span>
      </span>
    )
  }

  const fallback = nativePlaceholderRef.current || t('ghost.fallback')
  return <span ref={anchorRef}>{fallback}</span>
}
