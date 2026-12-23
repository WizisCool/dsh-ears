import { EARS_ERROR_CODES, EarsError } from '../errors.js'
import { DEEPGRAM_DEFAULT_MODEL } from '../settings/recognition.js'
import type { CloudAsrModelCapabilities } from './types.js'

/** Deepgram Flux requires Listen V2, which the in-repo adapters do not issue. */
export const DEEPGRAM_FLUX_UNSUPPORTED_MESSAGE = 'Deepgram Flux models require Listen V2, which this adapter does not support'

export const DEEPGRAM_INVALID_HINTS_MESSAGE = 'Invalid Deepgram language hints'

// Unsupported hints reject the entire request, including the WebSocket handshake.
// https://developers.deepgram.com/docs/nova-3-language-prompting
const DEEPGRAM_HINT_LANGUAGES = new Set([
  'af', 'ar', 'be', 'bn', 'bs', 'bg', 'ca', 'zh', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'gl', 'de',
  'el', 'gu', 'he', 'hi', 'hu', 'id', 'it', 'ja', 'kn', 'ko', 'lv', 'lt', 'mk', 'ms', 'mr', 'no', 'fa', 'pl',
  'pt', 'ro', 'ru', 'sr', 'sk', 'sl', 'es', 'sv', 'tl', 'ta', 'te', 'th', 'tr', 'uk', 'vi', 'xh', 'zu'
])

export function supportsDeepgramLanguageHints(model: string, language: string): boolean {
  const name = model.trim() || DEEPGRAM_DEFAULT_MODEL
  return language.trim() === 'multi' && (name === 'nova-3' || name === 'nova-3-general')
}

/** An empty list disables hints. Invalid input must stay out of saved settings and requests. */
export function parseDeepgramLanguageHints(value: string): string[] | undefined {
  const hints = new Set<string>()
  for (const part of value.split(/[,，]/)) {
    const code = part.trim().toLowerCase()
    if (code === '') continue
    if (code === 'zh-hans') {
      hints.add('zh-Hans')
      continue
    }
    const match = /^([a-z]{2})(?:-([a-z]{2}|\d{3}))?$/.exec(code)
    if (!match || !DEEPGRAM_HINT_LANGUAGES.has(match[1])) return undefined
    hints.add(match[2] ? `${match[1]}-${match[2].toUpperCase()}` : match[1])
  }
  return [...hints]
}

/** Recognize a Deepgram Flux model when catalog metadata is unavailable. */
export function isDeepgramFluxModel(model: string): boolean {
  return /^flux(?:[-_.]|$)/i.test(model.trim())
}

/** Reject a model before a Listen V1 request or socket is created. */
export function assertDeepgramModelSupported(model: string): void {
  if (isDeepgramFluxModel(model)) throw new EarsError(EARS_ERROR_CODES.asrServiceUnavailable, DEEPGRAM_FLUX_UNSUPPORTED_MESSAGE)
}

/** Correct catalog facts that the in-repo Listen V1 adapters cannot honor. */
export function deepgramCatalogCompatibility(item: Record<string, unknown>): Partial<CloudAsrModelCapabilities> {
  const architecture = typeof item.architecture === 'string' ? item.architecture.trim().toLowerCase() : ''
  if (architecture === 'whisper') return { streaming: false }
  if (architecture === 'flux') return { transport: 'listen-v2' }
  return {}
}
