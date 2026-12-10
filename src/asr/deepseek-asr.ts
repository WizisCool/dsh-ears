import { DEEPSEEK_ASR_ENDPOINT } from '../settings/recognition.js'
import { EARS_ERROR_CODES, EarsError } from '../errors.js'
import { isRecord, readBoundedText } from './transport.js'

/** DeepSeek ASR accepts at most 8 MiB per upload, tighter than the shared 24 MiB plugin bound. */
const MAX_AUDIO_BYTES = 8 * 1024 * 1024
const MAX_RESPONSE_BYTES = 1 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 120_000

export interface DeepSeekAsrTranscriptionOptions {
  readonly audio: Uint8Array
  readonly credential: string
  readonly signal: AbortSignal
}

/**
 * Transcribe one WAV recording through the DeepSeek ASR endpoint.
 *
 * The endpoint takes a single `file` multipart field with no model or language
 * parameters; language detection is automatic. Audio must be a 16-bit PCM WAV
 * (8k–48k sample rate) or Ogg Opus of at most 8 MiB, so the client normalizes
 * every recording to mono 16 kHz PCM16 WAV before this call.
 */
export async function transcribeDeepSeekAsr(options: DeepSeekAsrTranscriptionOptions): Promise<string> {
  if (options.audio.byteLength === 0) throw new EarsError(EARS_ERROR_CODES.asrAudioEmpty, 'The recorded audio is empty')
  if (options.audio.byteLength > MAX_AUDIO_BYTES) throw new EarsError(EARS_ERROR_CODES.asrAudioTooLarge, 'The recorded audio is too large for DeepSeek ASR')
  options.signal.throwIfAborted()
  const credential = options.credential.trim()
  if (credential === '') throw new EarsError(EARS_ERROR_CODES.asrApiKeyNotConfigured, 'The DeepSeek ASR API key is not configured')

  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(options.audio)], { type: 'audio/wav' }), 'recording.wav')

  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(new EarsError(EARS_ERROR_CODES.asrRequestTimedOut, 'DeepSeek ASR request timed out')), REQUEST_TIMEOUT_MS)
  const forwardAbort = () => timeout.abort(options.signal.reason)
  options.signal.addEventListener('abort', forwardAbort, { once: true })
  try {
    const response = await fetch(DEEPSEEK_ASR_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}` },
      body: form,
      redirect: 'manual',
      signal: timeout.signal
    })
    const body = await readBoundedText(response, MAX_RESPONSE_BYTES, timeout.signal)
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      if (!response.ok) throw deepSeekStatusError(response.status)
      throw new EarsError(EARS_ERROR_CODES.asrInvalidResponse, 'DeepSeek ASR returned invalid JSON')
    }
    if (!response.ok) throw deepSeekStatusError(response.status, parsed)
    if (!isRecord(parsed) || typeof parsed.text !== 'string' || parsed.text.trim() === '') throw new EarsError(EARS_ERROR_CODES.asrNoTranscript, 'DeepSeek ASR returned no transcript')
    return parsed.text.trim()
  } finally {
    clearTimeout(timer)
    options.signal.removeEventListener('abort', forwardAbort)
  }
}

/** Map DeepSeek's documented ASR status codes onto stable dsh-ears business errors. */
function deepSeekStatusError(status: number, parsed?: unknown): EarsError {
  const detail = deepSeekErrorDetail(parsed, status)
  const params = { status }
  if (status === 400) return new EarsError(EARS_ERROR_CODES.asrAudioInvalid, detail, params)
  if (status === 408 || status === 504) return new EarsError(EARS_ERROR_CODES.asrRequestTimedOut, detail, params)
  if (status === 413) return new EarsError(EARS_ERROR_CODES.asrAudioTooLarge, detail, params)
  if (status === 503) return new EarsError(EARS_ERROR_CODES.asrServiceUnavailable, detail, params)
  return new EarsError(EARS_ERROR_CODES.asrHttpFailed, detail, params)
}

function deepSeekErrorDetail(parsed: unknown, status: number): string {
  if (!isRecord(parsed)) return `DeepSeek ASR request failed with HTTP ${status}`
  const nested = isRecord(parsed.error) ? parsed.error : parsed
  const code = typeof nested.code === 'string' ? nested.code.trim() : typeof nested.type === 'string' ? nested.type.trim() : ''
  const message = typeof nested.message === 'string' ? nested.message.trim() : ''
  if (code !== '' && message !== '' && message !== code) return `${code}: ${message}`
  if (code !== '') return code
  if (message !== '') return message
  return `DeepSeek ASR request failed with HTTP ${status}`
}
