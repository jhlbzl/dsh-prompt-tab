import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { Script } from 'node:vm'
import { build as esbuild } from 'esbuild'
import { DEFAULT_CONFIG, parseModelRoute, resolveConfig } from '../src/config.ts'
import { buildConversationExcerpt, compactExcerptText, detectLanguage } from '../src/host/context-slice.ts'
import { buildPredictionPrompt, cleanPrediction } from '../src/host/prompt-builder.ts'
import { NextPromptPredictor, selectFastReasoningControls, type HostLlmServiceLike, type HostSessionsServiceLike } from '../src/host/predictor.ts'

describe('dsh-next-prompt — Config, Context Slicer, Prompt Builder & Predictor', () => {
  it('validates config defaults, bounds, and model route parsing', () => {
    assert.deepEqual(parseModelRoute('workbuddy/deepseek-v4.1-flash'), {
      provider: 'workbuddy',
      model: 'deepseek-v4.1-flash',
    })
    assert.equal(parseModelRoute(''), null)
    assert.equal(parseModelRoute('invalid-no-slash'), null)
    assert.equal(parseModelRoute('/missing-provider'), null)

    const safe = resolveConfig({
      enabled: false,
      triggerMode: 'invalid',
      style: 'concise',
      modelOverride: 'badroute',
      maxContextChars: 99999,
    })
    assert.equal(safe.enabled, false)
    assert.equal(safe.triggerMode, 'auto')
    assert.equal(safe.style, 'concise')
    assert.equal(safe.modelOverride, '')
    assert.equal(safe.maxContextChars, 6000)
  })

  it('extracts recent turns cleanly, skips synthetic/reasoning noise, and caps context budget', () => {
    const bigCode = '```ts\n' + 'const x = 1;\n'.repeat(60) + '```'
    const events = [
      { seq: 1, type: 'request/header', data: { header: { config: { provider: 'workbuddy', model: 'deepseek-v4-pro' } } } },
      { seq: 2, type: 'user/message', data: { source: { kind: 'inject' }, content: 'Internal skill noise that must be ignored' } },
      { seq: 3, type: 'user/message', data: { source: { kind: 'human' }, content: '帮我修复 src/client.ts 里的注入报错' } },
      {
        seq: 4,
        type: 'assistant/message',
        data: {
          message: {
            content: [
              { type: 'reasoning', text: 'internal hidden chain of thought' },
              { type: 'text', text: `已完成修改：\n${bigCode}\n接下来建议运行测试。` },
            ],
          },
        },
      },
      { seq: 5, type: 'tool/result', data: { error: { code: 'ERR_TEST', reason: 'AssertionError in tests/app.test.ts:42' } } },
    ]

    const excerpt = buildConversationExcerpt(events, 1200)
    assert.equal(excerpt.language, 'zh')
    assert.equal(excerpt.lastSeq, 5)
    assert.deepEqual(excerpt.sessionRoute, { provider: 'workbuddy', model: 'deepseek-v4-pro' })
    assert.equal(excerpt.text.includes('Internal skill noise'), false)
    assert.equal(excerpt.text.includes('hidden chain of thought'), false)
    assert.equal(excerpt.text.includes('[代码块已省略]'), true)
    assert.equal(excerpt.text.includes('AssertionError'), true)
    assert.ok(excerpt.text.length <= 1200)

    assert.equal(detectLanguage(['Please run unit tests and check coverage']), 'en')
    assert.equal(compactExcerptText('data:image/png;base64,' + 'A'.repeat(100), 200), '[二进制数据已省略]')
  })

  it('builds concise and complete prompts and sanitizes LLM preambles/quotes', () => {
    const excerpt = buildConversationExcerpt([
      { seq: 1, type: 'user/message', data: { content: '帮我重构认证模块' } },
      { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已重构 src/auth.ts，是否补充单元测试？' }] } } },
    ], 2000)

    const concise = buildPredictionPrompt(excerpt, 'concise')
    const complete = buildPredictionPrompt(excerpt, 'complete')
    const fresh = buildPredictionPrompt(excerpt, 'complete', '旧的建议内容')
    assert.ok(concise.maxTokens < complete.maxTokens)
    assert.ok(complete.system.includes('边界'))
    assert.ok(fresh.user.includes('旧的建议内容'))

    assert.equal(
      cleanPrediction('建议你发送：「帮我为 src/auth.ts 补充单元测试并运行验证」', 'concise'),
      '帮我为 src/auth.ts 补充单元测试并运行验证',
    )
    assert.equal(
      cleanPrediction('Next prompt:\n- Run npm test on src/auth.ts\n- Report any failing cases', 'complete'),
      'Run npm test on src/auth.ts Report any failing cases',
    )
    assert.equal(cleanPrediction('无法预测下一句', 'concise'), null)
  })

  it('runs predictor with fast reasoning override, LRU caching, and zero-cost empty session handling', async () => {
    let llmCalls = 0
    let seenEffort: unknown = null
    let seenRoute: Record<string, unknown> | null = null

    const llm: HostLlmServiceLike = {
      listProviders: () => [{ id: 'workbuddy', name: 'WorkBuddy' }],
      listModels: async () => [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash' }],
      prepareCall: async (cfg, _signal, configure) => {
        llmCalls += 1
        seenRoute = cfg
        const configured = configure
          ? configure(
              { maxTokens: cfg.maxTokens },
              { id: String(cfg.model), reasoning: { supportedEfforts: ['low', 'high', 'max'] } },
            )
          : cfg
        seenEffort = configured.reasoningEffort
        return {
          config: { ...cfg, ...configured },
          async *stream() {
            yield { type: 'reasoning-delta', text: 'thinking should be ignored' }
            yield { type: 'text-delta', text: '“请针对 src/auth.ts 补齐边界单测，运行 npm test 验证全部通过，不要改动公开 API。”' }
          },
        }
      },
    }

    const sessions: HostSessionsServiceLike = {
      get: (id) => {
        if (id === 'empty') return { id, seq: 0, readEvents: async () => [] }
        return {
          id,
          seq: 2,
          readEvents: async () => [
            { seq: 1, type: 'request/context', data: { provider: 'workbuddy', model: 'deepseek-v4-pro' } },
            { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已修改 src/auth.ts。' }] } } },
          ],
        }
      },
    }

    const predictor = new NextPromptPredictor()

    const emptyRes = await predictor.predict({
      sessionId: 'empty',
      config: DEFAULT_CONFIG,
      sessions,
      llm,
    })
    assert.equal(emptyRes.suggestion, null)
    assert.equal(llmCalls, 0)

    const cfg = resolveConfig({ modelOverride: 'workbuddy/deepseek-v4.1-flash', style: 'complete' })
    const res1 = await predictor.predict({ sessionId: 's1', config: cfg, sessions, llm })
    assert.equal(res1.ok, true)
    assert.equal(res1.cached, false)
    assert.equal(res1.model, 'workbuddy/deepseek-v4.1-flash')
    assert.equal(seenEffort, 'low')
    assert.equal((seenRoute as { model?: string } | null)?.model, 'deepseek-v4.1-flash')
    assert.equal(res1.suggestion, '请针对 src/auth.ts 补齐边界单测，运行 npm test 验证全部通过，不要改动公开 API。')
    assert.equal(llmCalls, 1)

    const res2 = await predictor.predict({ sessionId: 's1', config: cfg, sessions, llm })
    assert.equal(res2.cached, true)
    assert.equal(res2.suggestion, res1.suggestion)
    assert.equal(llmCalls, 1)

    const res3 = await predictor.predict({ sessionId: 's1', config: cfg, sessions, llm, force: true })
    assert.equal(res3.cached, false)
    assert.equal(llmCalls, 2)

    // DSH 0.4+ LlmModelReasoningInfo shape: `efforts` ordered least -> greatest
    assert.deepEqual(
      selectFastReasoningControls(
        { maxTokens: 160 },
        { id: 'm-none', reasoning: { efforts: [{ id: 'none' }, { id: 'low' }, { id: 'high' }] } },
      ),
      { maxTokens: 160, reasoningEffort: 'none' },
    )
    assert.deepEqual(
      selectFastReasoningControls(
        { maxTokens: 280 },
        { id: 'm-think', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }, { id: 'max' }] } },
      ),
      { maxTokens: 1024, reasoningEffort: 'low' },
    )
    assert.deepEqual(
      selectFastReasoningControls(
        { maxTokens: 160 },
        { id: 'm-plain' },
      ),
      { maxTokens: 160 },
    )
    // Legacy supportedEfforts shape still works
    assert.deepEqual(
      selectFastReasoningControls({}, { id: 'm', reasoning: { supportedEfforts: ['none', 'low', 'high'] } }),
      { reasoningEffort: 'none' },
    )

    const listed = await predictor.listModels({
      listProviders: () => [
        { id: 'workbuddy', name: 'WorkBuddy' },
        { id: 'broken', name: 'Broken' },
      ],
      listModels: async (provider) => {
        if (provider === 'broken') throw new Error('provider offline')
        return [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash' }]
      },
      prepareCall: llm.prepareCall,
    })
    assert.deepEqual(listed, [
      {
        route: 'workbuddy/deepseek-v4.1-flash',
        provider: 'workbuddy',
        model: 'deepseek-v4.1-flash',
        label: 'WorkBuddy · DeepSeek-V4.1-Flash (deepseek-v4.1-flash)',
      },
    ])
  })

  it('respects strict Cordis Proxy on client bundle and registers all 4 slots with function inject', async () => {
    const built = await esbuild({
      entryPoints: ['src/client.ts'],
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'browser',
      target: ['es2022'],
      external: ['react', 'react/jsx-runtime'],
      jsx: 'automatic',
      jsxDev: false,
      minify: true,
      logLevel: 'silent',
    })
    const code = built.outputFiles[0]!.text
    assert.ok(code.length < 35_000, `client bundle should stay lean (<35KB), got ${code.length} bytes`)
    assert.equal(code.includes('.setField'), false, 'must use real DSH ConfigForm.mutate(), not setField()')
    assert.equal(code.includes('.mutate('), true, 'client bundle must persist config via ConfigForm.mutate()')
    assert.equal(code.includes('grid-area: 1 / 1'), true, 'client bundle must use grid overlay for full multi-line ghost text')
    assert.equal(code.includes('compositionstart'), true, 'client bundle must dismiss ghost text on IME compositionstart')

    const mod: { exports: { inject?: string[]; apply?: (ctx: unknown, cfg?: unknown) => void } } = { exports: {} }
    const fakeReact = {
      createElement: () => null,
      Fragment: 'Fragment',
      useState: (v: unknown) => [v, () => {}],
      useEffect: () => {},
      useRef: (v: unknown) => ({ current: v }),
      useCallback: (f: unknown) => f,
      useSyncExternalStore: (_sub: unknown, get: () => unknown) => get(),
    }
    const fakeJsx = { jsx: () => null, jsxs: () => null, Fragment: 'Fragment' }
    const req = createRequire(import.meta.url)
    const fn = new Script(`(function(require, module, exports){${code}\n})`).runInThisContext() as (
      r: (id: string) => unknown,
      m: typeof mod,
      e: typeof mod.exports,
    ) => void
    fn((id) => (id === 'react' ? fakeReact : id === 'react/jsx-runtime' ? fakeJsx : req(id)), mod, mod.exports)

    const clientMod = mod.exports
    const allowed = new Set(['effect', 'inject', ...(clientMod.inject ?? [])])
    const registered: string[] = []
    let configFormsInjected = false
    let localeInjected = false
    const registeredLocales: string[] = []

    const makeProxy = (extra: readonly string[] = []) => {
      const scope = new Set([...allowed, ...extra])
      const target: Record<string, unknown> = {
        effect: (cb: () => unknown) => { cb() },
        slots: {
          inject: (_name: string, setup: () => () => void) => setup(),
          register: (entry: { name: string; inject?: unknown }) => {
            assert.equal(typeof entry.inject, 'function', `slot ${entry.name} inject must be a function`)
            registered.push(entry.name)
            return () => {}
          },
        },
        locale: {
          register: (ns: string, lang: string) => {
            registeredLocales.push(`${ns}:${lang}`)
            return () => {}
          },
        },
        configForms: { get: () => undefined },
        inject: (deps: readonly string[], cb: (sub: unknown) => void) => {
          if (deps.includes('configForms')) configFormsInjected = true
          if (deps.includes('locale')) localeInjected = true
          cb(makeProxy(deps))
        },
      }
      return new Proxy(target, {
        get(obj, prop, receiver) {
          if (typeof prop === 'string' && !scope.has(prop)) {
            throw new Error(`cannot get property "${prop}" without inject`)
          }
          return Reflect.get(obj, prop, receiver)
        },
      })
    }

    const prevDoc = (globalThis as { document?: unknown }).document
    ;(globalThis as { document?: unknown }).document = {
      createElement: () => ({ setAttribute: () => {}, textContent: '', remove: () => {} }),
      head: { appendChild: () => {} },
    }
    try {
      clientMod.apply!(makeProxy(), {})
    } finally {
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document
      else (globalThis as { document?: unknown }).document = prevDoc
    }

    assert.equal(configFormsInjected, true)
    assert.equal(localeInjected, true)
    assert.deepEqual(registeredLocales, ['nextPrompt:zh', 'nextPrompt:en'])
    assert.deepEqual(registered, [
      'conversation.input.overlay',
      'conversation.input.placeholder',
      'plugins.bundle.config',
      'plugins.row.config',
    ])
  })

  it('registers all 3 Host HTTP routes strictly inside ctx.inject and validates 7 volatile Config fields', async () => {
    const hostMod = await import('../src/index.ts')
    const fields = Object.keys((hostMod.Config as unknown as { dict?: Record<string, unknown> }).dict ?? {})
    assert.equal(fields.length, 7)

    const realVolatileConfig = hostMod.Config({
      enabled: false,
      triggerMode: 'manual',
      style: 'concise',
      modelOverride: 'workbuddy/deepseek-v4.1-flash',
      maxContextChars: 2400,
      showBadge: false,
      hotkeysEnabled: false,
    }) as unknown as Record<string, { get?: () => unknown }>
    assert.deepEqual(hostMod.readLiveConfig(realVolatileConfig), {
      enabled: false,
      triggerMode: 'manual',
      style: 'concise',
      modelOverride: 'workbuddy/deepseek-v4.1-flash',
      maxContextChars: 2400,
      showBadge: false,
      hotkeysEnabled: false,
    })

    const routes: string[] = []
    const rootAllowed = new Set(['effect', 'inject'])
    const makeHostProxy = (extra: readonly string[] = []) => {
      const scope = new Set([...rootAllowed, ...extra])
      const target: Record<string, unknown> = {
        effect: (cb: () => unknown) => { cb() },
        connection: {
          fetch: {
            register: (route: { path: string }) => {
              routes.push(route.path)
              return () => {}
            },
          },
        },
        sessions: { get: () => undefined },
        llm: { listProviders: () => [], listModels: async () => [], prepareCall: async () => { throw new Error('unused') } },
        inject: (deps: readonly string[], cb: (sub: unknown) => void) => {
          cb(makeHostProxy(deps))
        },
      }
      return new Proxy(target, {
        get(obj, prop, receiver) {
          if (typeof prop === 'string' && !scope.has(prop)) {
            throw new Error(`cannot get property "${prop}" without inject`)
          }
          return Reflect.get(obj, prop, receiver)
        },
      })
    }

    hostMod.apply(makeHostProxy() as never, {})
    assert.deepEqual(routes, [
      '/api/dsh-next-prompt/predict',
      '/api/dsh-next-prompt/models',
      '/api/dsh-next-prompt/clear-cache',
    ])
  })
})
