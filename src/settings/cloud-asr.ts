import { DEEPGRAM_ASR_DEFAULT_SERVICE, DEEPGRAM_DEFAULT_MODEL, MIMO_ASR_DEFAULT_CLUSTER, MIMO_ASR_DEFAULT_SERVICE, MIMO_DEFAULT_MODEL, SILICONFLOW_DEFAULT_MODEL, VOLCENGINE_ASR_DEFAULT_SERVICE, VOLCENGINE_REALTIME_DEFAULT_MODEL, VOLCENGINE_RECORDING_DEFAULT_MODEL } from './recognition.js'

export const MAX_CLOUD_API_KEY_LENGTH = 512

export interface CloudAsrProviderSettings {
  apiKey: string
  model: string
  language: string
}

export interface CustomOpenAiSettings extends CloudAsrProviderSettings {
  endpoint: string
}

export interface BailianSettings extends CloudAsrProviderSettings {
  host: string
}

export interface DeepgramSettings extends CloudAsrProviderSettings {
  service: string
}

export interface TencentSettings {
  appId: string
  secretId: string
  secretKey: string
  engineType: string
  service: string
}

export interface MimoSettings extends CloudAsrProviderSettings {
  service: string
  cluster: string
}

export interface VolcengineSettings {
  apiKey: string
  service: string
  realtimeModel: string
  recordingModel: string
  language: string
}

/**
 * DeepSeek ASR needs only an API key: language detection and the model are
 * fixed. The key can come from the dsh chat credential instead.
 */
export interface DeepseekSettings {
  apiKey: string
  useChatKey: boolean
}

export interface CloudAsrSettings {
  groq: CloudAsrProviderSettings
  deepgram: DeepgramSettings
  customOpenAi: CustomOpenAiSettings
  bailian: BailianSettings
  tencent: TencentSettings
  mimo: MimoSettings
  siliconflow: CloudAsrProviderSettings
  volcengine: VolcengineSettings
  deepseek: DeepseekSettings
}

export const DEFAULT_CLOUD_ASR_SETTINGS: CloudAsrSettings = Object.freeze({
  groq: Object.freeze({ apiKey: '', model: '', language: '' }),
  deepgram: Object.freeze({ apiKey: '', model: DEEPGRAM_DEFAULT_MODEL, language: '', service: DEEPGRAM_ASR_DEFAULT_SERVICE }),
  customOpenAi: Object.freeze({ apiKey: '', endpoint: '', model: '', language: '' }),
  bailian: Object.freeze({ apiKey: '', host: '', model: '', language: '' }),
  tencent: Object.freeze({ appId: '', secretId: '', secretKey: '', engineType: '16k_zh', service: 'recording-file' }),
  mimo: Object.freeze({ apiKey: '', service: MIMO_ASR_DEFAULT_SERVICE, cluster: MIMO_ASR_DEFAULT_CLUSTER, model: MIMO_DEFAULT_MODEL, language: '' }),
  siliconflow: Object.freeze({ apiKey: '', model: SILICONFLOW_DEFAULT_MODEL, language: '' }),
  volcengine: Object.freeze({
    apiKey: '',
    service: VOLCENGINE_ASR_DEFAULT_SERVICE,
    realtimeModel: VOLCENGINE_REALTIME_DEFAULT_MODEL,
    recordingModel: VOLCENGINE_RECORDING_DEFAULT_MODEL,
    language: ''
  }),
  deepseek: Object.freeze({ apiKey: '', useChatKey: false })
})

export function isHttpEndpoint(value: string): boolean {
  if (value.trim() === '') return false
  try {
    const url = new URL(value.trim())
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

/** Bailian public hosts must be HTTPS; loopback may use HTTP, matching custom endpoints. */
export function isBailianAsrHost(value: string): boolean {
  if (value.trim() === '') return false
  try {
    const url = new URL(value.trim())
    if (url.username !== '' || url.password !== '') return false
    const host = url.hostname.toLowerCase()
    const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
    if (loopback) return url.protocol === 'https:' || url.protocol === 'http:'
    return url.protocol === 'https:'
  } catch {
    return false
  }
}
