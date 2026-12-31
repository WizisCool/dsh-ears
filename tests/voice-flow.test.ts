import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_EARS_SETTINGS } from '../src/config.js'
import { EARS_ERROR_CODES } from '../src/errors.js'
import type { RemoteTextResult } from '../src/remote-contract.js'
import type { TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  applyLiveTranscript,
  commitTranscript,
  insertionSeparator,
  type LiveDraftSession
} from '../src/client/voice-flow.js'
import { createVoiceStateSetter, VoiceInputSession } from '../src/client/voice-session.js'

interface ComposerOptions {
  text?: string
  quote?: string
  caret?: number
}

/** Minimal composer that keeps an optional atomic quote beside the editable text. */
function createComposer(options: ComposerOptions = {}) {
  let text = options.text ?? ''
  const quote = options.quote ?? null
  let rev = 0
  const detectLength = (): number => (quote === null ? 0 : 1) + text.length
  let caret = options.caret ?? detectLength()
  const toTextOffset = (offset: number): number => (quote === null ? offset : Math.max(0, offset - 1))
  return {
    get draft(): string {
      return (quote === null ? '' : `> ${quote}`) + text
    },
    get quoteText(): string | null {
      return quote
    },
    get rev(): number {
      return rev
    },
    captureInsertion(): TokenSpan {
      return { start: caret, end: caret, draftRev: rev }
    },
    insertText(value: string, span: TokenSpan): boolean {
      if (span.draftRev !== rev) return false
      if (span.start < 0 || span.end < span.start || span.end > detectLength()) return false
      const start = toTextOffset(span.start)
      const end = toTextOffset(span.end)
      text = text.slice(0, start) + value + text.slice(end)
      caret = span.start + value.length
      rev += 1
      return true
    },
    edit(next: string): void {
      text = next
      rev += 1
    },
    clear(): void {
      text = ''
      caret = quote === null ? 0 : 1
      rev += 1
    }
  }
}

function createSession(baseDraft: string, insertionSpan: TokenSpan): LiveDraftSession {
  return { baseDraft, insertionSpan, live: null, rawSpan: null }
}

const NO_POLISH = { ...DEFAULT_EARS_SETTINGS, polishingEnabled: false }
const POLISH_ON = {
  ...DEFAULT_EARS_SETTINGS,
  polishingEnabled: true,
  polishProvider: 'provider',
  polishModel: 'model'
}

function commit(options: {
  composer: ReturnType<typeof createComposer>
  transcript: string
  baseDraft: string
  insertionSpan?: TokenSpan | null
  appliedSpan?: TokenSpan
  settings?: typeof DEFAULT_EARS_SETTINGS
  remote?: unknown
  setState?: ReturnType<typeof vi.fn>
  latestDraftRef?: { current: string }
  polishAbortRef?: { current: AbortController | null }
  isCurrent?: () => boolean
}): void {
  commitTranscript({
    transcript: options.transcript,
    baseDraft: options.baseDraft,
    insertionSpan: options.insertionSpan ?? null,
    ...(options.appliedSpan === undefined ? {} : { appliedSpan: options.appliedSpan }),
    settings: options.settings ?? NO_POLISH,
    remote: (options.remote ?? { polish: vi.fn() }) as never,
    setState: options.setState ?? vi.fn(),
    latestDraftRef: options.latestDraftRef ?? { current: options.composer.draft },
    actionsRef: { current: options.composer },
    polishAbortRef: options.polishAbortRef ?? { current: null },
    ...(options.isCurrent === undefined ? {} : { isCurrent: options.isCurrent })
  })
}

describe('voice draft flow', () => {
  it('inserts the transcript at the captured caret without replacing the draft', () => {
    const composer = createComposer({ text: 'original draft' })
    const latestDraftRef = { current: 'original draft' }
    const setState = vi.fn()
    const insertSpy = vi.spyOn(composer, 'insertText')

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      setState,
      latestDraftRef
    })

    expect(composer.draft).toBe('original draft recognized text')
    expect(insertSpy).toHaveBeenCalledWith(' recognized text', { start: 14, end: 14, draftRev: 0 })
    expect(latestDraftRef.current).toBe('original draft')
    expect(setState).toHaveBeenCalledWith('idle')
  })

  it('keeps an atomic quote intact when voice text follows it', () => {
    const composer = createComposer({ quote: '如果主人记得的是另一', text: ' ', caret: 2 })
    const baseDraft = composer.draft
    const setState = vi.fn()

    commit({
      composer,
      transcript: '接下来我输入一段语音测试。',
      baseDraft,
      insertionSpan: composer.captureInsertion(),
      setState
    })

    expect(composer.quoteText).toBe('如果主人记得的是另一')
    expect(composer.draft).toBe('> 如果主人记得的是另一 接下来我输入一段语音测试。')
    expect(setState).toHaveBeenCalledWith('idle')
  })

  it('does not overwrite a manual edit made while final ASR is pending', () => {
    const composer = createComposer({ text: 'original draft' })
    const insertionSpan = composer.captureInsertion()
    composer.edit('manual edit')
    const setState = vi.fn()
    const polish = vi.fn()

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan,
      settings: POLISH_ON,
      remote: { polish },
      setState,
      latestDraftRef: { current: 'manual edit' }
    })

    expect(composer.draft).toBe('manual edit')
    expect(polish).not.toHaveBeenCalled()
    expect(setState).toHaveBeenCalledWith('idle')
  })

  it('commits into the composer after the user clears the draft', () => {
    const composer = createComposer({ text: 'original draft' })
    const insertionSpan = composer.captureInsertion()
    composer.clear()
    const setState = vi.fn()

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan,
      setState,
      latestDraftRef: { current: '' }
    })

    expect(composer.draft).toBe('recognized text')
    expect(setState).toHaveBeenCalledWith('idle')
  })

  it('does not apply a late polish result after the user edits the draft', async () => {
    const composer = createComposer({ text: 'original draft' })
    const setState = vi.fn()
    let resolvePolish: ((result: { ok: boolean; value?: RemoteTextResult }) => void) | undefined
    const polish = vi.fn(() => new Promise<{ ok: boolean; value?: RemoteTextResult }>((resolve) => {
      resolvePolish = resolve
    }))

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      settings: POLISH_ON,
      remote: { polish },
      setState
    })
    expect(composer.draft).toBe('original draft recognized text')
    expect(setState).toHaveBeenCalledWith('polishing')

    composer.edit('original draft recognized text manual edit')
    resolvePolish?.({ ok: true, value: { status: 'ok', text: 'polished text' } })
    await vi.waitFor(() => expect(setState).toHaveBeenLastCalledWith('idle'))

    expect(composer.draft).toBe('original draft recognized text manual edit')
  })

  it('replaces only the inserted transcript when polish succeeds', async () => {
    const composer = createComposer({ quote: '引用', text: ' ', caret: 2 })
    const baseDraft = composer.draft
    const setState = vi.fn()
    let resolvePolish: ((result: { ok: boolean; value?: RemoteTextResult }) => void) | undefined
    const polish = vi.fn(() => new Promise<{ ok: boolean; value?: RemoteTextResult }>((resolve) => {
      resolvePolish = resolve
    }))
    const insertSpy = vi.spyOn(composer, 'insertText')

    commit({
      composer,
      transcript: '原始转写',
      baseDraft,
      insertionSpan: composer.captureInsertion(),
      settings: POLISH_ON,
      remote: { polish },
      setState
    })
    expect(composer.draft).toBe('> 引用 原始转写')
    expect(insertSpy).toHaveBeenCalledTimes(1)

    resolvePolish?.({ ok: true, value: { status: 'ok', text: '整理后的转写' } })
    await vi.waitFor(() => expect(setState).toHaveBeenLastCalledWith('idle'))

    expect(composer.quoteText).toBe('引用')
    expect(composer.draft).toBe('> 引用 整理后的转写')
    expect(insertSpy).toHaveBeenLastCalledWith('整理后的转写', { start: 2, end: 6, draftRev: 1 })
  })

  it('still applies polish when the composer has not flushed the committed raw draft', async () => {
    const composer = createComposer({ text: 'original draft' })
    const setState = vi.fn()
    let resolvePolish: ((result: { ok: boolean; value?: RemoteTextResult }) => void) | undefined
    const polish = vi.fn(() => new Promise<{ ok: boolean; value?: RemoteTextResult }>((resolve) => {
      resolvePolish = resolve
    }))
    const latestDraftRef = { current: 'original draft' }

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      settings: POLISH_ON,
      remote: { polish },
      setState,
      latestDraftRef
    })
    latestDraftRef.current = 'original draft'
    resolvePolish?.({ ok: true, value: { status: 'ok', text: 'polished text' } })
    await vi.waitFor(() => expect(setState).toHaveBeenLastCalledWith('idle'))

    expect(composer.draft).toBe('original draft polished text')
  })

  it('does not restore polish after an initially empty draft is cleared', async () => {
    const composer = createComposer({ text: '' })
    const setState = vi.fn()
    let resolvePolish: ((result: { ok: boolean; value?: RemoteTextResult }) => void) | undefined
    const polish = vi.fn(() => new Promise<{ ok: boolean; value?: RemoteTextResult }>((resolve) => {
      resolvePolish = resolve
    }))

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: '',
      insertionSpan: composer.captureInsertion(),
      settings: POLISH_ON,
      remote: { polish },
      setState
    })
    expect(composer.draft).toBe('recognized text')
    composer.clear()
    resolvePolish?.({ ok: true, value: { status: 'ok', text: 'polished text' } })
    await vi.waitFor(() => expect(setState).toHaveBeenLastCalledWith('idle'))

    expect(composer.draft).toBe('')
  })

  it('does not apply polish after the cleared draft is cleared again', async () => {
    const composer = createComposer({ text: 'original draft' })
    const insertionSpan = composer.captureInsertion()
    composer.clear()
    const setState = vi.fn()
    let resolvePolish: ((result: { ok: boolean; value?: RemoteTextResult }) => void) | undefined
    const polish = vi.fn(() => new Promise<{ ok: boolean; value?: RemoteTextResult }>((resolve) => {
      resolvePolish = resolve
    }))

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan,
      settings: POLISH_ON,
      remote: { polish },
      setState,
      latestDraftRef: { current: '' }
    })
    expect(composer.draft).toBe('recognized text')
    composer.clear()
    resolvePolish?.({ ok: true, value: { status: 'ok', text: 'polished text' } })
    await vi.waitFor(() => expect(setState).toHaveBeenLastCalledWith('idle'))

    expect(composer.draft).toBe('')
  })

  it('keeps the raw draft and shows an error when the polish RPC fails', async () => {
    const composer = createComposer({ text: 'original draft' })
    const setState = vi.fn()
    const polish = vi.fn(async () => ({ ok: false as const, error: { code: 'HOST_FAILURE', message: 'unavailable', details: {} } }))

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      settings: POLISH_ON,
      remote: { polish },
      setState
    })
    await vi.waitFor(() => expect(setState).toHaveBeenLastCalledWith('polish-error', 'unavailable'))

    expect(composer.draft).toBe('original draft recognized text')
  })

  it('forwards polish error details and params into the voice session snapshot', async () => {
    const session = new VoiceInputSession()
    const composer = createComposer({ text: 'original draft' })

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      settings: POLISH_ON,
      remote: {
        polish: vi.fn(async () => ({
          ok: true as const,
          value: {
            status: 'error' as const,
            code: EARS_ERROR_CODES.polishUnexpected,
            message: 'The polishing request failed: route unavailable',
            params: { detail: 'route unavailable' }
          }
        }))
      },
      setState: createVoiceStateSetter(session)
    })

    await vi.waitFor(() => expect(session.getSnapshot().state).toBe('polish-error'))
    expect(session.getSnapshot()).toMatchObject({
      state: 'polish-error',
      detail: 'The polishing request failed: route unavailable',
      detailCode: EARS_ERROR_CODES.polishUnexpected,
      detailParams: { detail: 'route unavailable' }
    })
    session.dispose()
  })

  it('does not start polishing after the voice task is discarded', () => {
    const composer = createComposer({ text: 'original draft' })
    const setState = vi.fn()
    const polish = vi.fn()

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      settings: POLISH_ON,
      remote: { polish },
      setState,
      isCurrent: () => false
    })

    expect(composer.draft).toBe('original draft recognized text')
    expect(polish).not.toHaveBeenCalled()
    expect(setState).toHaveBeenCalledWith('idle')
    expect(setState).not.toHaveBeenCalledWith('polishing')
  })

  it('does not publish an idle state after polishing is aborted', async () => {
    const composer = createComposer({ text: 'original draft' })
    const setState = vi.fn()
    let signal: AbortSignal | undefined
    const polish = vi.fn((_transcript: string, _provider: string, _model: string, _reasoningEffort: string, nextSignal: AbortSignal) => {
      signal = nextSignal
      return new Promise<{ ok: false }>((_resolve, reject) => {
        nextSignal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
      })
    })
    const polishAbortRef = { current: null as AbortController | null }

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      settings: POLISH_ON,
      remote: { polish },
      setState,
      polishAbortRef
    })
    await vi.waitFor(() => expect(signal).toBeDefined())
    polishAbortRef.current?.abort()
    await vi.waitFor(() => expect(polish).toHaveBeenCalledTimes(1))
    await Promise.resolve()

    expect(setState).toHaveBeenCalledWith('polishing')
    expect(setState).not.toHaveBeenLastCalledWith('idle')
  })

  it('ignores a late polish result when the remote ignores cancellation', async () => {
    const composer = createComposer({ text: 'original draft' })
    const setState = vi.fn()
    let resolvePolish: ((result: { ok: true; value: string }) => void) | undefined
    const polish = vi.fn(() => new Promise<{ ok: true; value: string }>((resolve) => {
      resolvePolish = resolve
    }))
    const polishAbortRef = { current: null as AbortController | null }

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      settings: POLISH_ON,
      remote: { polish },
      setState,
      polishAbortRef
    })
    await vi.waitFor(() => expect(polishAbortRef.current).not.toBeNull())
    polishAbortRef.current?.abort()
    resolvePolish?.({ ok: true, value: { status: 'ok', text: 'late polished text' } })
    await Promise.resolve()

    expect(composer.draft).toBe('original draft recognized text')
  })

  it('asks the Host to polish when polishing is on even if the local route pair is empty', () => {
    const composer = createComposer({ text: 'original draft' })
    const setState = vi.fn()
    const polish = vi.fn(async () => ({ ok: true as const, value: { status: 'ok' as const, text: '整理后的文本' } }))

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      settings: { ...DEFAULT_EARS_SETTINGS, polishingEnabled: true },
      remote: { polish },
      setState
    })

    expect(polish).toHaveBeenCalledWith('recognized text', '', '', '', expect.any(AbortSignal))
    expect(setState).toHaveBeenCalledWith('polishing')
  })

  it('does not flash a polishing state when polishing is disabled', () => {
    const composer = createComposer({ text: 'original draft' })
    const setState = vi.fn()
    const polish = vi.fn()

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      insertionSpan: composer.captureInsertion(),
      settings: NO_POLISH,
      remote: { polish },
      setState
    })

    expect(composer.draft).toBe('original draft recognized text')
    expect(polish).not.toHaveBeenCalled()
    expect(setState).toHaveBeenCalledWith('idle')
    expect(setState).not.toHaveBeenCalledWith('polishing')
  })

  it('rejects an applied span whose draft revision is stale', () => {
    const composer = createComposer({ text: 'original draft' })
    const session = createSession('original draft', composer.captureInsertion())
    expect(applyLiveTranscript({
      actions: composer,
      session,
      latestDraft: composer.draft,
      transcript: 'recognized text'
    })).toBe(true)
    composer.edit('manual edit')
    const setState = vi.fn()
    const polish = vi.fn()

    commit({
      composer,
      transcript: 'recognized text',
      baseDraft: 'original draft',
      appliedSpan: session.rawSpan ?? undefined,
      settings: POLISH_ON,
      remote: { polish },
      setState
    })

    expect(composer.draft).toBe('manual edit')
    expect(polish).not.toHaveBeenCalled()
    expect(setState).toHaveBeenCalledWith('idle')
  })
})

describe('insertion separators', () => {
  it('keeps draft spacing predictable', () => {
    expect(insertionSeparator('', 0, 'hello')).toBe('')
    expect(insertionSeparator('hello', 5, 'world')).toBe(' ')
    expect(insertionSeparator('hello ', 6, 'world')).toBe('')
    expect(insertionSeparator('hello', 5, ' world')).toBe('')
  })

  it('joins CJK transcripts without an interposed space', () => {
    expect(insertionSeparator('你好', 2, '世界')).toBe('')
    expect(insertionSeparator('写完了。', 4, '睡觉')).toBe('')
  })

  it('does not add a separator after a quote and its trailing space', () => {
    expect(insertionSeparator('> 引用 ', 2, '接下来')).toBe('')
  })
})

describe('live recognition insertion', () => {
  it('inserts cumulative transcripts by replacing only its own span', () => {
    const composer = createComposer({ text: 'hello' })
    const session = createSession('hello', composer.captureInsertion())

    expect(applyLiveTranscript({ actions: composer, session, latestDraft: 'hello', transcript: 'world' })).toBe(true)
    expect(composer.draft).toBe('hello world')

    expect(applyLiveTranscript({ actions: composer, session, latestDraft: 'hello world', transcript: 'world again' })).toBe(true)
    expect(composer.draft).toBe('hello world again')
    expect(session.rawSpan).toMatchObject({ start: 6, end: 17, draftRev: 2 })
  })

  it('keeps cumulative CJK interim text without duplicating earlier segments', () => {
    const composer = createComposer({ text: '' })
    const session = createSession('', composer.captureInsertion())

    expect(applyLiveTranscript({ actions: composer, session, latestDraft: '', transcript: '你好' })).toBe(true)
    expect(applyLiveTranscript({ actions: composer, session, latestDraft: '你好', transcript: '你好世界' })).toBe(true)
    expect(composer.draft).toBe('你好世界')
  })

  it('stops writing after a manual edit but restarts after the composer is cleared', () => {
    const composer = createComposer({ text: 'draft' })
    const session = createSession('draft', composer.captureInsertion())

    expect(applyLiveTranscript({ actions: composer, session, latestDraft: 'draft', transcript: 'first' })).toBe(true)
    expect(composer.draft).toBe('draft first')

    composer.edit('manual edit')
    expect(applyLiveTranscript({ actions: composer, session, latestDraft: 'manual edit', transcript: 'second' })).toBe(false)
    expect(composer.draft).toBe('manual edit')

    composer.clear()
    expect(applyLiveTranscript({ actions: composer, session, latestDraft: '', transcript: 'restarted' })).toBe(true)
    expect(composer.draft).toBe('restarted')
    expect(session.rawSpan).toMatchObject({ start: 0, end: 9 })
  })

  it('preserves the quote when streaming text follows it', () => {
    const composer = createComposer({ quote: '引用', text: ' ', caret: 2 })
    const session = createSession(composer.draft, composer.captureInsertion())

    expect(applyLiveTranscript({ actions: composer, session, latestDraft: composer.draft, transcript: '你好' })).toBe(true)
    expect(applyLiveTranscript({ actions: composer, session, latestDraft: composer.draft, transcript: '你好世界' })).toBe(true)

    expect(composer.quoteText).toBe('引用')
    expect(composer.draft).toBe('> 引用 你好世界')
  })
})
