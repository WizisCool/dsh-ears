import type { TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { EarsSettings } from '../config.js'
import { isEarsErrorCode } from '../errors.js'
import { joinSpacedSegments } from '../text-join.js'
import type { EarsRemote } from '../remote.js'
import { classifyVoiceFailure, failureMessage, remoteFailureDetail, remoteFailureParams } from './voice-error.js'
import type { VoiceStateDetailParams } from './voice-session.js'

export type VoiceInputState = 'idle' | 'starting' | 'recording' | 'transcribing' | 'polishing' | 'error' | 'polish-error' | 'upstream-error'

/**
 * The composer operations voice input needs. Insertions use the editor's own
 * revision-guarded API so atomic quotes and reference chips survive untouched;
 * a whole-draft replacement would flatten them into plain Markdown text.
 */
export interface DraftActions {
  captureInsertion(): TokenSpan
  insertText(text: string, span: TokenSpan): boolean
}

/** One live recognition insertion in detect coordinates. */
export interface LiveDraftInsertion {
  /** Start of the optional separator plus transcript block. */
  readonly start: number
  /** Separator placed before the transcript, empty when the script joins directly. */
  readonly separator: string
  /** Latest inserted transcript text, without the separator. */
  readonly text: string
  /** Editor revision immediately after the latest insertion. */
  readonly draftRev: number
}

export interface LiveDraftState {
  readonly live: LiveDraftInsertion
  /** Revision-guarded span of only the transcript text (no separator). */
  readonly rawSpan: TokenSpan
}

/** Mutable state for one streaming recognition session (Web Speech or realtime cloud). */
export interface LiveDraftSession {
  baseDraft: string
  insertionSpan: TokenSpan
  live: LiveDraftInsertion | null
  rawSpan: TokenSpan | null
}

export interface CommitTranscriptOptions {
  transcript: string
  /** Draft captured when the voice session started. */
  baseDraft: string
  /** Selection/revision captured when the voice session started. */
  insertionSpan: TokenSpan | null
  /** Span of a transcript already inserted by streaming recognition. */
  appliedSpan?: TokenSpan
  settings: EarsSettings
  remote: EarsRemote
  setState: (state: VoiceInputState, detail?: string, detailCode?: string, detailParams?: VoiceStateDetailParams) => void
  latestDraftRef: { current: string }
  actionsRef: { current: DraftActions }
  polishAbortRef: { current: AbortController | null }
  isCurrent?: () => boolean
}

export function commitTranscript(options: CommitTranscriptOptions): void {
  const transcript = options.transcript.trim()
  if (transcript === '') {
    options.setState('idle')
    return
  }

  let rawSpan = options.appliedSpan
  if (rawSpan !== undefined) {
    if (rawSpan.draftRev !== options.actionsRef.current.captureInsertion().draftRev) {
      // The draft changed after live recognition placed the text; keep the
      // user's edit instead of polishing or rewriting it.
      options.setState('idle')
      return
    }
  } else {
    const inserted = insertIntoDraft(options, transcript)
    if (inserted === null) {
      options.setState('idle')
      return
    }
    rawSpan = inserted.rawSpan
  }

  // Honor the local toggle so an off switch never flashes "polishing".
  // An enabled toggle still asks the Host even with an empty local pair;
  // the Host resolves dsh's agent-default-model selection in that case.
  if (options.isCurrent !== undefined && !options.isCurrent()) {
    options.setState('idle')
    return
  }
  if (!shouldRequestPolish(options.settings)) {
    options.setState('idle')
    return
  }
  void polishDraft({
    transcript,
    rawSpan,
    provider: options.settings.polishProvider,
    model: options.settings.polishModel,
    reasoningEffort: options.settings.polishReasoningEffort,
    remote: options.remote,
    setState: options.setState,
    actionsRef: options.actionsRef,
    polishAbortRef: options.polishAbortRef,
    isCurrent: options.isCurrent
  })
}

export function shouldRequestPolish(settings: Pick<EarsSettings, 'polishingEnabled'>): boolean {
  return settings.polishingEnabled
}

function insertIntoDraft(options: CommitTranscriptOptions, transcript: string): LiveDraftState | null {
  const actions = options.actionsRef.current
  const currentDraft = options.latestDraftRef.current
  if (currentDraft.trim() === '') {
    // Clearing the composer is an intentional reset of the old draft, not a
    // conflicting edit. The transcript becomes the new draft at the caret.
    return insertTranscript({ actions, baseDraft: '', insertionSpan: actions.captureInsertion(), transcript })
  }
  if (currentDraft !== options.baseDraft || options.insertionSpan === null) return null
  return insertTranscript({ actions, baseDraft: options.baseDraft, insertionSpan: options.insertionSpan, transcript })
}

export interface PolishDraftOptions {
  transcript: string
  /** Span of the raw transcript inserted by this recognition session. */
  rawSpan: TokenSpan
  provider: string
  model: string
  reasoningEffort: string
  remote: EarsRemote
  setState: (state: VoiceInputState, detail?: string, detailCode?: string, detailParams?: VoiceStateDetailParams) => void
  actionsRef: { current: DraftActions }
  polishAbortRef: { current: AbortController | null }
  isCurrent?: () => boolean
}

export async function polishDraft(options: PolishDraftOptions): Promise<void> {
  if (options.isCurrent !== undefined && !options.isCurrent()) return
  const controller = new AbortController()
  options.polishAbortRef.current = controller
  options.setState('polishing')

  try {
    const result = await options.remote.polish(options.transcript, options.provider, options.model, options.reasoningEffort, controller.signal)
    if (controller.signal.aborted) return

    if (!result.ok) {
      const detailCode = isEarsErrorCode(result.error.code) ? result.error.code : undefined
      const detail = remoteFailureDetail(result.error)
      if (detailCode === undefined) options.setState('polish-error', detail)
      else options.setState('polish-error', detail, detailCode)
      return
    }
    if (result.value.status === 'error') {
      const detailCode = isEarsErrorCode(result.value.code) ? result.value.code : undefined
      const detail = remoteFailureDetail(result.value)
      if (detailCode === undefined) options.setState('polish-error', detail)
      else options.setState('polish-error', detail, detailCode, result.value.params)
      return
    }
    const text = result.value.text.trim() !== '' ? result.value.text.trim() : options.transcript
    // Replace only this session's transcript. If the user edited the draft
    // while polishing was in flight, the stale revision refuses the rewrite
    // and the raw transcript plus the user's edit remain.
    options.actionsRef.current.insertText(text, options.rawSpan)
    options.setState('idle')
  } catch (error) {
    if (controller.signal.aborted) return
    const message = failureMessage(error)
    if (classifyVoiceFailure(message) === 'empty') {
      options.setState('idle')
      return
    }
    const code = error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && isEarsErrorCode(error.code) ? error.code : undefined
    const detail = remoteFailureDetail({ message })
    const detailParams = remoteFailureParams(error)
    if (code === undefined) options.setState('polish-error', detail)
    else options.setState('polish-error', detail, code, detailParams)
  } finally {
    if (options.polishAbortRef.current === controller) options.polishAbortRef.current = null
  }
}

/**
 * Separator needed before a transcript inserted at a detect-coordinate offset.
 * Uses the clipboard projection up to the insertion point, which matches the
 * text before the caret whenever no atomic node precedes it; beside a quote
 * the editor's own trailing space already delimits the insertion.
 */
export function insertionSeparator(baseDraft: string, at: number, transcript: string): string {
  if (transcript === '') return ''
  const before = baseDraft.slice(0, Math.max(0, Math.min(at, baseDraft.length)))
  if (before === '') return ''
  const joined = joinSpacedSegments(before, transcript)
  if (!joined.startsWith(before)) return ''
  return joined.slice(before.length, joined.length - transcript.length)
}

export function insertTranscript(options: {
  actions: DraftActions
  baseDraft: string
  insertionSpan: TokenSpan
  transcript: string
}): LiveDraftState | null {
  const { actions, baseDraft, insertionSpan, transcript } = options
  if (transcript === '') return null
  const separator = insertionSeparator(baseDraft, insertionSpan.start, transcript)
  if (!actions.insertText(separator + transcript, insertionSpan)) return null
  const caret = actions.captureInsertion()
  const rawStart = insertionSpan.start + separator.length
  return {
    live: { start: insertionSpan.start, separator, text: transcript, draftRev: caret.draftRev },
    rawSpan: { start: rawStart, end: rawStart + transcript.length, draftRev: caret.draftRev }
  }
}

export function replaceLiveTranscript(options: {
  actions: DraftActions
  live: LiveDraftInsertion
  transcript: string
}): LiveDraftState | null {
  const { actions, live, transcript } = options
  const fullSpan: TokenSpan = {
    start: live.start,
    end: live.start + live.separator.length + live.text.length,
    draftRev: live.draftRev
  }
  if (!actions.insertText(live.separator + transcript, fullSpan)) return null
  const caret = actions.captureInsertion()
  const rawStart = live.start + live.separator.length
  return {
    live: { start: live.start, separator: live.separator, text: transcript, draftRev: caret.draftRev },
    rawSpan: { start: rawStart, end: rawStart + transcript.length, draftRev: caret.draftRev }
  }
}

/**
 * Advance one live recognition session with the full transcript heard so far.
 * Each update replaces only the session's own span; a manual edit cancels the
 * session's further writes, while clearing the composer starts a fresh span.
 */
export function applyLiveTranscript(options: {
  actions: DraftActions
  session: LiveDraftSession
  latestDraft: string
  transcript: string
}): boolean {
  const { actions, session, latestDraft, transcript } = options
  if (session.live !== null) {
    if (session.live.text === transcript) return true
    const replaced = replaceLiveTranscript({ actions, live: session.live, transcript })
    if (replaced !== null) {
      session.live = replaced.live
      session.rawSpan = replaced.rawSpan
      return true
    }
    if (latestDraft.trim() !== '') return false
    session.live = null
    session.rawSpan = null
    session.baseDraft = ''
    session.insertionSpan = actions.captureInsertion()
  } else if (latestDraft.trim() === '') {
    session.baseDraft = ''
    session.insertionSpan = actions.captureInsertion()
  } else if (latestDraft !== session.baseDraft) {
    return false
  }
  const inserted = insertTranscript({ actions, baseDraft: session.baseDraft, insertionSpan: session.insertionSpan, transcript })
  if (inserted === null) return false
  session.live = inserted.live
  session.rawSpan = inserted.rawSpan
  return true
}
