import { afterEach, describe, expect, it, vi } from 'vitest'
import { EARS_ERROR_CODES } from '../src/errors.js'
import { transcribeDeepSeekAsr } from '../src/asr/deepseek-asr.js'
import { DEEPSEEK_ASR_ENDPOINT } from '../src/settings/recognition.js'

const MAX_AUDIO_BYTES = 8 * 1024 * 1024

function audio(bytes = new Uint8Array([1, 2, 3])): Uint8Array {
  return bytes
}

function options(audioBytes = audio(), credential = 'sk-deepseek') {
  return { audio: audioBytes, credential, signal: new AbortController().signal }
}

describe('transcribeDeepSeekAsr', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('posts only the file field to the fixed endpoint with a bearer header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ request_id: 'req-1', text: '  hello world  ', duration_ms: 3200 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await transcribeDeepSeekAsr(options(audio(new Uint8Array([1, 2, 3])), ' sk-deepseek '))

    expect(result).toBe('hello world')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(DEEPSEEK_ASR_ENDPOINT)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ Authorization: 'Bearer sk-deepseek' })
    const form = init.body as FormData
    expect(form.has('file')).toBe(true)
    expect(form.has('model')).toBe(false)
    expect(form.has('language')).toBe(false)
    expect([...form.keys()]).toEqual(['file'])
    const file = form.get('file') as Blob
    expect(file.type).toBe('audio/wav')
    expect(file.name).toBe('recording.wav')
  })

  it('rejects empty audio before any request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(transcribeDeepSeekAsr(options(audio(new Uint8Array(0))))).rejects.toThrowError(
      expect.objectContaining({ code: EARS_ERROR_CODES.asrAudioEmpty })
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects audio above the 8 MiB DeepSeek limit before any request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(transcribeDeepSeekAsr(options(audio(new Uint8Array(MAX_AUDIO_BYTES + 1))))).rejects.toThrowError(
      expect.objectContaining({ code: EARS_ERROR_CODES.asrAudioTooLarge })
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects a missing API key before any request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(transcribeDeepSeekAsr(options(audio(), '   '))).rejects.toThrowError(
      expect.objectContaining({ code: EARS_ERROR_CODES.asrApiKeyNotConfigured })
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws asrNoTranscript when the response carries an empty or missing text', async () => {
    for (const payload of [{ text: '' }, { request_id: 'req-1' }, {}]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 })))
      await expect(transcribeDeepSeekAsr(options())).rejects.toThrowError(
        expect.objectContaining({ code: EARS_ERROR_CODES.asrNoTranscript })
      )
    }
  })

  it('maps the documented DeepSeek status codes onto business errors', async () => {
    const cases: Array<[number, string, string]> = [
      [400, EARS_ERROR_CODES.asrAudioInvalid, 'The audio format is not supported'],
      [408, EARS_ERROR_CODES.asrRequestTimedOut, 'Upload timed out'],
      [413, EARS_ERROR_CODES.asrAudioTooLarge, 'The audio is too large'],
      [429, EARS_ERROR_CODES.asrHttpFailed, 'Concurrency limit exceeded'],
      [503, EARS_ERROR_CODES.asrServiceUnavailable, 'Service is busy'],
      [504, EARS_ERROR_CODES.asrRequestTimedOut, 'Recognition timed out']
    ]
    for (const [status, code, detail] of cases) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: detail } }), { status, headers: { 'Content-Type': 'application/json' } })
      ))
      await expect(transcribeDeepSeekAsr(options())).rejects.toThrowError(
        expect.objectContaining({ code })
      )
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Bad audio' } }), { status: 401, headers: { 'Content-Type': 'application/json' } })
    ))
    await expect(transcribeDeepSeekAsr(options())).rejects.toThrowError(
      expect.objectContaining({ code: EARS_ERROR_CODES.asrHttpFailed, message: 'Bad audio' })
    )
  })

  it('keeps the HTTP status on mapped failures for interpolation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('rate limited', { status: 429 })))
    await expect(transcribeDeepSeekAsr(options())).rejects.toThrowError(
      expect.objectContaining({ code: EARS_ERROR_CODES.asrHttpFailed, params: { status: 429 } })
    )
  })

  it('throws asrInvalidResponse for a non-JSON success body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 200 })))
    await expect(transcribeDeepSeekAsr(options())).rejects.toThrowError(
      expect.objectContaining({ code: EARS_ERROR_CODES.asrInvalidResponse })
    )
  })

  it('respects an aborted signal', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(transcribeDeepSeekAsr({ audio: audio(), credential: 'sk-deepseek', signal: controller.signal }))
      .rejects.toThrow()
  })
})
