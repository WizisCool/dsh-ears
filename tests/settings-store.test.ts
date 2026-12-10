import { describe, expect, it } from 'vitest'
import { DEFAULT_EARS_SETTINGS } from '../src/config.js'
import { CLOUD_ASR_PROVIDERS } from '../src/asr/providers.js'
import { applyFlatSettingsPatch, defaultStoredEarsSettings, flatSettingsPatchToStoredPatch, flattenOverriddenSettings, flattenStoredSettings, normalizeStoredEarsSettings, storedSettingsNeedRewrite, unflattenEarsSettings } from '../src/settings-store.js'

describe('canonical Host settings slots', () => {
  it('fills and normalizes the DeepSeek slot without legacy data', () => {
    const stored = normalizeStoredEarsSettings({ schemaVersion: 4 })
    expect(stored.cloudAsr.deepseek).toEqual({ apiKey: '', useChatKey: false })

    const populated = normalizeStoredEarsSettings({
      schemaVersion: 4,
      cloudAsr: { deepseek: { apiKey: 'sk-deepseek', useChatKey: true } }
    })
    expect(populated.cloudAsr.deepseek).toEqual({ apiKey: 'sk-deepseek', useChatKey: true })
    expect(flattenStoredSettings(populated).cloudAsrDeepseekApiKey).toBe('sk-deepseek')
    expect(flattenStoredSettings(populated).cloudAsrDeepseekUseChatKey).toBe(true)

    const flatAlias = normalizeStoredEarsSettings({
      schemaVersion: 4,
      cloudAsrDeepseekUseChatKey: true
    })
    expect(flatAlias.cloudAsr.deepseek.useChatKey).toBe(true)
  })

  it('fills and normalizes the Volcengine slot without legacy data', () => {
    const stored = normalizeStoredEarsSettings({ schemaVersion: 4 })
    expect(stored.cloudAsr.volcengine).toEqual({ apiKey: '', service: 'recording-file', realtimeModel: 'volc.seedasr.sauc.duration', recordingModel: 'volc.seedasr.auc', language: '' })

    const populated = normalizeStoredEarsSettings({
      schemaVersion: 4,
      cloudAsr: { volcengine: { apiKey: 'vk', service: 'realtime', realtimeModel: 'volc.bigasr.sauc.duration', recordingModel: 'volc.bigasr.auc', language: 'zh-CN' } }
    })
    expect(populated.cloudAsr.volcengine).toEqual({ apiKey: 'vk', service: 'realtime', realtimeModel: 'volc.bigasr.sauc.duration', recordingModel: 'volc.bigasr.auc', language: 'zh-CN' })

    const repaired = normalizeStoredEarsSettings({
      schemaVersion: 4,
      cloudAsr: { volcengine: { service: 'full-duplex', realtimeModel: 'volc.seedasr.sauc.concurrent', recordingModel: 'not-a-resource-id' } }
    })
    expect(repaired.cloudAsr.volcengine).toEqual({ apiKey: '', service: 'recording-file', realtimeModel: 'volc.seedasr.sauc.duration', recordingModel: 'volc.seedasr.auc', language: '' })
  })

  it('round-trips flat app settings into current schema slots', () => {
    const stored = unflattenEarsSettings({
      ...DEFAULT_EARS_SETTINGS,
      localWhisperAcceleration: 'cuda',
      cloudAsrProvider: 'bailian',
      cloudAsrGroqApiKey: 'gsk_groq',
      cloudAsrGroqModel: 'whisper-large-v3-turbo',
      cloudAsrCustomApiKey: 'sk_openai',
      cloudAsrCustomEndpoint: 'https://asr.example.test/audio/transcriptions',
      cloudAsrCustomModel: 'whisper-1',
      cloudAsrBailianApiKey: 'sk_bailian',
      cloudAsrBailianHost: 'https://ws-test.cn-beijing.maas.aliyuncs.com',
      cloudAsrBailianModel: 'fun-asr-flash',
      cloudAsrSiliconFlowApiKey: 'sk_siliconflow',
      cloudAsrSiliconFlowModel: 'FunAudioLLM/SenseVoice',
      cloudAsrSiliconFlowLanguage: 'zh',
      cloudAsrVolcengineApiKey: 'vk_volcengine',
      cloudAsrVolcengineService: 'realtime',
      cloudAsrVolcengineRealtimeModel: 'volc.bigasr.sauc.duration',
      cloudAsrVolcengineRecordingModel: 'volc.bigasr.auc',
      cloudAsrVolcengineLanguage: 'zh-CN',
      polishProvider: 'provider',
      polishModel: 'model',
      polishPrompt: 'Keep it short.'
    })

    expect(stored.schemaVersion).toBe(4)
    expect(stored.general).toEqual({
      displayName: 'dsh-ears',
      shortcut: { enabled: true, value: 'ctrl+shift+space' },
      soundsEnabled: true
    })
    expect(stored.recognition.localWhisper).toEqual({ model: 'tiny', acceleration: 'cuda', language: '' })
    expect(stored.cloudAsr.groq).toEqual({ apiKey: 'gsk_groq', model: 'whisper-large-v3-turbo', language: '' })
    expect(stored.cloudAsr.deepgram).toEqual({ apiKey: '', model: 'nova-3', language: '', service: 'recording-file' })
    expect(stored.cloudAsr.customOpenAi).toEqual({
      apiKey: 'sk_openai',
      endpoint: 'https://asr.example.test/audio/transcriptions',
      model: 'whisper-1',
      language: ''
    })
    expect(stored.cloudAsr.bailian).toEqual({
      apiKey: 'sk_bailian',
      host: 'https://ws-test.cn-beijing.maas.aliyuncs.com',
      model: 'fun-asr-flash',
      language: ''
    })
    expect(stored.cloudAsr.tencent).toEqual({ appId: '', secretId: '', secretKey: '', engineType: '16k_zh', service: 'recording-file' })
    expect(stored.cloudAsr.mimo).toEqual({ apiKey: '', service: 'api', cluster: 'cn', model: 'mimo-v2.5-asr', language: '' })
    expect(stored.cloudAsr.siliconflow).toEqual({ apiKey: 'sk_siliconflow', model: 'FunAudioLLM/SenseVoice', language: 'zh' })
    expect(stored.cloudAsr.volcengine).toEqual({ apiKey: 'vk_volcengine', service: 'realtime', realtimeModel: 'volc.bigasr.sauc.duration', recordingModel: 'volc.bigasr.auc', language: 'zh-CN' })
    expect(stored.polishing).toEqual({
      enabled: true,
      provider: 'provider',
      model: 'model',
      reasoningEffort: '',
      prompt: 'Keep it short.'
    })
    expect(flattenStoredSettings(stored)).toMatchObject({
      localWhisperAcceleration: 'cuda',
      cloudAsrGroqApiKey: 'gsk_groq',
      cloudAsrCustomApiKey: 'sk_openai',
      cloudAsrBailianModel: 'fun-asr-flash',
      cloudAsrSiliconFlowApiKey: 'sk_siliconflow',
      cloudAsrVolcengineApiKey: 'vk_volcengine',
      polishPrompt: 'Keep it short.'
    })
    expect(storedSettingsNeedRewrite(stored)).toBe(false)
  })

  it('round-trips the DeepSeek chat-key switch through the canonical slot', () => {
    const stored = unflattenEarsSettings({
      ...DEFAULT_EARS_SETTINGS,
      cloudAsrDeepseekUseChatKey: true
    })
    expect(stored.cloudAsr.deepseek).toEqual({ apiKey: '', useChatKey: true })
    expect(flattenStoredSettings(stored).cloudAsrDeepseekUseChatKey).toBe(true)

    const patched = applyFlatSettingsPatch(defaultStoredEarsSettings(), { cloudAsrDeepseekUseChatKey: true })
    expect(patched.cloudAsr.deepseek.useChatKey).toBe(true)
    expect(flatSettingsPatchToStoredPatch({ cloudAsrDeepseekUseChatKey: false })).toEqual({
      cloudAsr: { deepseek: { useChatKey: false } }
    })
  })

  it('round-trips every registry-defined provider field without losing its storage mapping', () => {
    const flat = { ...DEFAULT_EARS_SETTINGS }
    for (const provider of CLOUD_ASR_PROVIDERS) {
      for (const definition of provider.fields) {
        ;(flat as Record<string, unknown>)[definition.field] = definition.allowedValues?.[0] ?? `${provider.id}-${definition.storageKey}`
      }
    }

    const stored = unflattenEarsSettings(flat)
    const flattened = flattenStoredSettings(stored)

    expect(flattened).toEqual(flat)
    expect(unflattenEarsSettings(flattened)).toEqual(stored)
  })

  it('maps a patch for every registry-defined field to its canonical storage slot', () => {
    const patch: Record<string, string> = {}
    for (const provider of CLOUD_ASR_PROVIDERS) {
      for (const definition of provider.fields) patch[definition.field] = `updated-${provider.id}-${definition.storageKey}`
    }

    const storedPatch = flatSettingsPatchToStoredPatch(patch)
    for (const provider of CLOUD_ASR_PROVIDERS) {
      const slot = (storedPatch.cloudAsr as Record<string, Record<string, unknown>>)[provider.storageKey]
      for (const definition of provider.fields) {
        expect(slot[definition.storageKey]).toBe(patch[definition.field])
      }
    }
  })

  it('maps every flat setting key to a canonical storage path', () => {
    const { schemaVersion: _schemaVersion, ...expectedStored } = defaultStoredEarsSettings()

    const storedPatch = flatSettingsPatchToStoredPatch({ ...DEFAULT_EARS_SETTINGS })

    // A flat key without a CURRENT_STORED_PATHS entry is dropped from the patch,
    // so the result would no longer match the default stored shape.
    expect(storedPatch).toEqual(expectedStored)
  })

  it('migrates the previous fully flat settings without dropping provider secrets', () => {
    const raw = {
      asrBackend: 'cloud-openai',
      localWhisperModel: 'base',
      cloudAsrProvider: 'bailian',
      cloudAsrApiKey: 'gsk_legacy_groq',
      cloudAsrCustomApiKey: 'sk_legacy_custom',
      cloudAsrBailianApiKey: 'sk_legacy_bailian',
      cloudAsrBailianHost: 'https://ws-legacy.cn-beijing.maas.aliyuncs.com',
      cloudAsrEndpoint: 'https://legacy.example.test/audio/transcriptions',
      cloudAsrModel: 'fun-asr-flash-2026-06-15',
      polishPrompt: 'legacy prompt'
    }
    const stored = normalizeStoredEarsSettings(raw)

    expect(stored.schemaVersion).toBe(4)
    expect(stored.recognition.backend).toBe('cloud-openai')
    expect(stored.recognition.localWhisper.model).toBe('base')
    expect(stored.cloudAsr.groq).toEqual({ apiKey: 'gsk_legacy_groq', model: '', language: '' })
    expect(stored.cloudAsr.customOpenAi).toEqual({
      apiKey: 'sk_legacy_custom',
      endpoint: 'https://legacy.example.test/audio/transcriptions',
      model: '',
      language: ''
    })
    expect(stored.cloudAsr.bailian).toEqual({
      apiKey: 'sk_legacy_bailian',
      host: 'https://ws-legacy.cn-beijing.maas.aliyuncs.com',
      model: 'fun-asr-flash-2026-06-15',
      language: ''
    })
    expect(flattenStoredSettings(raw).cloudAsrBailianApiKey).toBe('sk_legacy_bailian')
    expect(storedSettingsNeedRewrite(raw)).toBe(true)
  })

  it('uses Web Speech and enabled polishing when new or partial settings omit the fields', () => {
    const stored = normalizeStoredEarsSettings({
      schemaVersion: 4,
      recognition: {},
      cloudAsr: {},
      polishing: {}
    })
    expect(stored.recognition.backend).toBe('web-speech')
    expect(stored.recognition.localWhisper.acceleration).toBe('default')
    expect(stored.polishing.enabled).toBe(true)
    expect(stored.polishing.provider).toBe('')
    expect(stored.polishing.model).toBe('')
    expect(stored.polishing.reasoningEffort).toBe('')

    const explicit = normalizeStoredEarsSettings({
      schemaVersion: 4,
      recognition: { backend: 'web-speech' },
      cloudAsr: {},
      polishing: { enabled: false, provider: 'legacy-provider', model: 'legacy-model', reasoningEffort: 'low' }
    })
    expect(explicit.recognition.backend).toBe('web-speech')
    expect(explicit.polishing).toMatchObject({ enabled: false, provider: 'legacy-provider', model: 'legacy-model', reasoningEffort: 'low' })

    const explicitLocalWhisper = normalizeStoredEarsSettings({
      schemaVersion: 4,
      recognition: { backend: 'local-whisper' },
      cloudAsr: {},
      polishing: {}
    })
    expect(explicitLocalWhisper.recognition.backend).toBe('local-whisper')
  })

  it('migrates current grouped settings and fills partial V2 slots', () => {
    const stored = normalizeStoredEarsSettings({
      schemaVersion: 2,
      recognition: { localWhisper: { acceleration: 'vulkan' } },
      cloudAsr: { groq: { apiKey: 'gsk_grouped' } },
      polishing: { prompt: 'partial prompt' }
    })

    expect(stored.recognition.localWhisper).toEqual({ model: 'tiny', acceleration: 'vulkan', language: '' })
    expect(stored.cloudAsr.groq).toEqual({ apiKey: 'gsk_grouped', model: '', language: '' })
    expect(stored.cloudAsr.customOpenAi).toEqual({ apiKey: '', endpoint: '', model: '', language: '' })
    expect(stored.polishing.prompt).toBe('partial prompt')
    expect(stored.general.shortcut.value).toBe('ctrl+shift+space')
    expect(storedSettingsNeedRewrite(stored)).toBe(false)
  })

  it('does not let versionless migration defaults mask nested or legacy provider data', () => {
    const stored = normalizeStoredEarsSettings({
      recognition: {
        webSpeech: { language: 'en-US' },
        localWhisper: { language: 'zh-CN' }
      },
      cloudAsr: {
        groq: { language: 'en' }
      },
      deepgram: { apiKey: 'deepgram-test-key' },
      mimo: { apiKey: 'mimo-test-key' }
    })

    expect(stored.recognition.webSpeech.language).toBe('en-US')
    expect(stored.recognition.localWhisper.language).toBe('zh-CN')
    expect(stored.cloudAsr.groq.language).toBe('en')
    expect(stored.cloudAsr.deepgram.apiKey).toBe('deepgram-test-key')
    expect(stored.cloudAsr.mimo.apiKey).toBe('mimo-test-key')
  })

  it('normalizes unknown junk without attempting to rewrite a future schema', () => {
    const junk = { unrelated: true, nested: ['value'] }
    const normalized = normalizeStoredEarsSettings(junk)
    expect(normalized.schemaVersion).toBe(4)
    expect(normalized.recognition.backend).toBe(DEFAULT_EARS_SETTINGS.asrBackend)
    expect(normalized.cloudAsr.mimo.model).toBe(DEFAULT_EARS_SETTINGS.cloudAsrMimoModel)

    expect(storedSettingsNeedRewrite({ schemaVersion: 5, futureSetting: true })).toBe(false)
  })

  it('drops the V3 recognition language when rewriting to per-provider language fields', () => {
    const raw = {
      schemaVersion: 3,
      recognition: {
        backend: 'web-speech',
        localWhisper: { model: 'tiny', acceleration: 'default' },
        cloudProvider: 'groq',
        language: 'en-US',
        maxRecordingSeconds: 120
      }
    }
    const stored = normalizeStoredEarsSettings(raw)

    expect(stored.schemaVersion).toBe(4)
    expect(stored.recognition.webSpeech).toEqual({ language: '' })
    expect(stored.recognition.localWhisper.language).toBe('')
    expect(stored.cloudAsr.groq.language).toBe('')
    expect(storedSettingsNeedRewrite(raw)).toBe(true)

    const flat = flattenStoredSettings(raw)
    expect(flat.webSpeechLanguage).toBe('')
    expect(flat.localWhisperLanguage).toBe('')
  })

  it('applies a flat patch without mixing provider slots and preserves acceleration', () => {
    const stored = defaultStoredEarsSettings()
    const next = applyFlatSettingsPatch(stored, {
      localWhisperAcceleration: 'cuda',
      cloudAsrGroqApiKey: 'gsk_new',
      cloudAsrCustomApiKey: 'sk_custom',
      cloudAsrMimoApiKey: 'sk_mimo',
      cloudAsrMimoService: 'token-plan',
      cloudAsrMimoCluster: 'sgp'
    })

    expect(next.recognition.localWhisper.acceleration).toBe('cuda')
    expect(next.cloudAsr.groq.apiKey).toBe('gsk_new')
    expect(next.cloudAsr.customOpenAi.apiKey).toBe('sk_custom')
    expect(next.cloudAsr.bailian.apiKey).toBe('')
    expect(next.cloudAsr.mimo.apiKey).toBe('sk_mimo')
    expect(next.cloudAsr.mimo.service).toBe('token-plan')
    expect(next.cloudAsr.mimo.cluster).toBe('sgp')
  })

  it('keeps explicit V2 empty secrets and values from being resurrected by legacy aliases', () => {
    const base = defaultStoredEarsSettings()
    const raw = {
      ...base,
      general: {
        ...base.general,
        displayName: '',
        shortcut: { ...base.general.shortcut, value: '' }
      },
      recognition: {
        ...base.recognition,
        backend: '',
        localWhisper: { ...base.recognition.localWhisper, model: '', acceleration: 'default', language: '' },
        webSpeech: { language: '' },
        cloudProvider: ''
      },
      cloudAsr: {
        groq: { apiKey: '', model: '', language: '' },
        customOpenAi: { apiKey: '', endpoint: '', model: '', language: '' },
        bailian: { apiKey: '', host: '', model: '', language: '' }
      },
      polishing: { enabled: false, provider: '', model: '', reasoningEffort: '', prompt: '' },
      // These stale keys must not revive explicit V2 clears.
      cloudAsrApiKey: 'legacy-secret',
      cloudAsrGroqModel: 'legacy-groq-model',
      cloudAsrCustomEndpoint: 'https://legacy.example.test/transcriptions',
      polishProvider: 'legacy-provider',
      polishModel: 'legacy-model',
      polishPrompt: 'legacy-prompt',
      settingsDisplayName: 'voice',
      voiceShortcut: 'ctrl+a',
      language: 'zh-CN'
    }
    const flat = flattenStoredSettings(raw)

    expect(flat.cloudAsrGroqApiKey).toBe('')
    expect(flat.cloudAsrGroqModel).toBe('')
    expect(flat.cloudAsrCustomEndpoint).toBe('')
    expect(flat.polishProvider).toBe('')
    expect(flat.polishModel).toBe('')
    expect(flat.polishPrompt).toBe('')
    expect(flat.webSpeechLanguage).toBe('')
    expect(flat.localWhisperLanguage).toBe('')
    expect(flat.cloudAsrGroqLanguage).toBe('')
    expect(flat.cloudAsrCustomLanguage).toBe('')
    expect(flat.cloudAsrBailianLanguage).toBe('')
    expect(flat.asrBackend).toBe('web-speech')
    expect(flat.localWhisperModel).toBe('tiny')
    expect(flat.cloudAsrProvider).toBe('groq')
    expect(flat.settingsDisplayName).toBe('dsh-ears')
    expect(flat.voiceShortcut).toBe('ctrl+shift+space')
  })

  it('flattens nested and legacy override paths to stable flat field names', () => {
    expect(flattenOverriddenSettings({
      general: { shortcut: { value: 'ctrl+a' } },
      recognition: { localWhisper: { acceleration: 'cuda' }, webSpeech: { language: 'en-US' } },
      cloudAsr: { groq: {} },
      tencent: { appId: '1250000000', secretId: 'AKIDexample', secretKey: 'secret-placeholder', engineType: '16k_zh', service: 'realtime' },
      polishing: { prompt: '' }
    }, [
      { path: ['cloudAsr', 'groq', 'apiKey'], set: true },
      { path: ['cloudAsr', 'customOpenAi', 'apiKey'], set: false }
    ])).toEqual([
      'voiceShortcut',
      'webSpeechLanguage',
      'localWhisperAcceleration',
      'polishPrompt',
      'cloudAsrTencentAppId',
      'cloudAsrTencentSecretId',
      'cloudAsrTencentSecretKey',
      'cloudAsrTencentEngineType',
      'cloudAsrTencentService',
      'cloudAsrGroqApiKey'
    ])
  })

  it('does not omit a newly registered provider field from flat override detection', () => {
    expect(flattenOverriddenSettings({ cloudAsrMimoApiKey: 'mimo-secret' })).toContain('cloudAsrMimoApiKey')
  })
})
