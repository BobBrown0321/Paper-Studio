import { runAgyTask } from './agyClient'
import { ApiReasoningEffort, AppSettings, ChatMessage } from '@shared/types'
import { circuitEndpoint } from '@shared/circuitEndpoint'
import { resolvePromptText } from '@shared/prompts'

interface ResolvedProvider {
  kind: 'gemini' | 'openai-compat'
  apiKey: string
  baseUrl: string
  model: string
}

function resolveProvider(settings: AppSettings): ResolvedProvider {
  if (settings.activeProvider === 'gemini' && settings.geminiApiKey) {
    return {
      kind: 'gemini',
      apiKey: settings.geminiApiKey.trim(),
      baseUrl: (settings.geminiBaseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, ''),
      model: settings.geminiModel || 'gemini-2.5-flash'
    }
  }
  if (settings.activeProvider === 'deepseek' && settings.deepseekApiKey) {
    return {
      kind: 'openai-compat',
      apiKey: settings.deepseekApiKey.trim(),
      baseUrl: (settings.deepseekBaseUrl || 'https://api.deepseek.com').replace(/\/+$/, ''),
      model: settings.deepseekModel || 'deepseek-chat'
    }
  }
  if (settings.openaiApiKey) {
    return {
      kind: 'openai-compat',
      apiKey: settings.openaiApiKey.trim(),
      baseUrl: (settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      model: settings.openaiModel || 'gpt-4o-mini'
    }
  }
  // Fallback: pick whichever key is populated
  if (settings.deepseekApiKey) {
    return {
      kind: 'openai-compat',
      apiKey: settings.deepseekApiKey.trim(),
      baseUrl: (settings.deepseekBaseUrl || 'https://api.deepseek.com').replace(/\/+$/, ''),
      model: settings.deepseekModel || 'deepseek-chat'
    }
  }
  if (settings.geminiApiKey) {
    return {
      kind: 'gemini',
      apiKey: settings.geminiApiKey.trim(),
      baseUrl: (settings.geminiBaseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, ''),
      model: settings.geminiModel || 'gemini-2.5-flash'
    }
  }
  throw new Error('尚未配置 API Key。请在右上角「设置」中填写 DeepSeek / Gemini / OpenAI API Key，或直接切换到网页端 Gemini / DeepSeek 提问。')
}

async function callOpenAiCompat(
  provider: ResolvedProvider,
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string; imageDataUrl?: string }>,
  temperature = 0.3,
  reasoningEffort?: ApiReasoningEffort,
  signal?: AbortSignal
): Promise<string> {
  const endpoint = provider.baseUrl.endsWith('/chat/completions')
    ? provider.baseUrl
    : provider.baseUrl.endsWith('/v1')
      ? `${provider.baseUrl}/chat/completions`
      : `${provider.baseUrl}/v1/chat/completions`

  const payloadMessages: Array<Record<string, unknown>> = [{ role: 'system', content: systemPrompt }]

  for (const m of messages) {
    if (m.imageDataUrl && m.role === 'user') {
      payloadMessages.push({
        role: 'user',
        content: [
          { type: 'text', text: m.content },
          { type: 'image_url', image_url: { url: m.imageDataUrl } }
        ]
      })
    } else {
      payloadMessages.push({ role: m.role, content: m.content })
    }
  }

  const doPost = async (includeEffort: boolean) => {
    const bodyObj: Record<string, unknown> = {
      model: provider.model,
      temperature,
      messages: payloadMessages
    }
    if (includeEffort && reasoningEffort && reasoningEffort !== 'none') {
      bodyObj.reasoning_effort = reasoningEffort
    }
    return fetch(endpoint, {
      signal,
      ...(signal ? { redirect: 'error' as const } : {}),
      method: 'POST',
      headers: {
        ...(provider.apiKey ? { Authorization: 'Bearer ' + provider.apiKey } : {}),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(bodyObj)
    })
  }

  let res = await doPost(true)
  // Graceful fallback if provider/model does not accept reasoning_effort parameter
  if (!res.ok && res.status === 400 && reasoningEffort && reasoningEffort !== 'none') {
    res = await doPost(false)
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`API 错误 (${res.status}): ${errText.slice(0, 300)}`)
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>
  }
  const msg = data.choices?.[0]?.message
  const content = msg?.content?.trim() || ''
  return content
}

async function callGemini(
  provider: ResolvedProvider,
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string; imageDataUrl?: string }>,
  temperature = 0.3,
  reasoningEffort?: ApiReasoningEffort,
  signal?: AbortSignal
): Promise<string> {
  const url = `${provider.baseUrl}/v1beta/models/${provider.model}:generateContent?key=${encodeURIComponent(provider.apiKey)}`

  const contents = messages.map((m) => {
    const parts: Array<Record<string, unknown>> = []
    if (m.imageDataUrl && m.role === 'user') {
      const match = m.imageDataUrl.match(/^data:(image\/[\w+.-]+);base64,(.+)$/)
      if (match) {
        parts.push({
          inlineData: {
            mimeType: match[1],
            data: match[2]
          }
        })
      }
    }
    parts.push({ text: m.content })
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts
    }
  })

  const genConfig: Record<string, unknown> = { temperature }
  if (reasoningEffort) {
    const budgetMap: Record<ApiReasoningEffort, number> = {
      none: 0,
      low: 1024,
      medium: 4096,
      high: 12288
    }
    genConfig.thinkingConfig = { thinkingBudget: budgetMap[reasoningEffort] }
  }

  const doPost = async (withThinking: boolean) => {
    const cfg = withThinking ? genConfig : { temperature }
    return fetch(url, {
      signal,
      ...(signal ? { redirect: 'error' as const } : {}),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: cfg
      })
    })
  }

  let res = await doPost(Boolean(reasoningEffort))
  if (!res.ok && res.status === 400 && reasoningEffort) {
    res = await doPost(false)
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Gemini API 错误 (${res.status}): ${errText.slice(0, 300)}`)
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
  }
  return (
    data.candidates?.[0]?.content?.parts
      ?.filter((p) => !p.thought)
      .map((p) => p.text || '')
      .join('')
      .trim() || ''
  )
}

export function circuitProvider(settings: AppSettings, mode: string): ResolvedProvider {
  if (mode === 'api') {
    const active = settings.activeProvider
    if (!['openai','gemini','deepseek'].includes(active) || !settings[(active + 'ApiKey') as 'openaiApiKey']?.trim()) {
      throw new Error('请先配置当前 API，或在设置中选择电路图专用接口。')
    }
    const provider = resolveProvider(settings)
    return { ...provider, model: settings.circuitApiModels?.[active]?.trim() || provider.model }
  }
  if (mode !== 'gemini' && mode !== 'openai') throw Error('请选择电路图识别接口')
  const model = settings.circuitModel?.trim()
  if (!model) throw Error('请在设置中填写支持图像输入的模型 ID')
  if (mode === 'gemini' && !/^[a-z0-9_.-]+$/i.test(model)) throw Error('请填写 Gemini 模型 ID，不含 models/ 前缀。')
  return { kind: mode === 'gemini' ? 'gemini' : 'openai-compat', model, ...circuitEndpoint(settings, mode) }
}

export async function readCircuitImage(settings: AppSettings, prompt: string, imageDataUrl: string,
  mode: string, signal: AbortSignal): Promise<string> {
  const provider = circuitProvider(settings, mode)
  const call = provider.kind === 'gemini' ? callGemini : callOpenAiCompat
  try {
    return await call(provider, prompt, [{ role: 'user', content: '请识别选区电路。', imageDataUrl }], 0.1, settings.circuitApiReasoningEffort, signal)
  } catch (error) {
    signal.throwIfAborted()
    const code = /\((\d{3})\)/.exec(String(error))?.[1]
    const tip = code === '401' || code === '403' ? '请检查密钥及模型权限。' :
      code === '429' ? '请检查额度或稍后重试。' : code === '400' || code === '422' ? '请检查模型图像输入和参数。' :
      code === '404' ? '请核对服务地址和模型 ID。' : '请检查网络、接口地址和服务返回格式。'
    throw Error((code ? 'HTTP ' + code + ' ' : '接口请求失败。') + tip)
  }
}

export async function quickTranslateSelection(
  settings: AppSettings,
  selectedText: string,
  paperTitle?: string
): Promise<string> {
  const systemPrompt = resolvePromptText(settings, 'quickTranslate')
  const userContent = paperTitle
    ? `论文：《${paperTitle}》\n\n请翻译以下选段：\n${selectedText}`
    : `请翻译以下学术选段：\n${selectedText}`

  if (settings.generalEngine === 'agy') return runAgyTask(systemPrompt + '\n\n' + userContent, settings.agyModel)
  const provider = resolveProvider(settings)
  if (provider.kind === 'gemini') {
    return callGemini(provider, systemPrompt, [{ role: 'user', content: userContent }], 0.2)
  }
  return callOpenAiCompat(provider, systemPrompt, [{ role: 'user', content: userContent }], 0.2)
}

export async function chatWithPaper(
  settings: AppSettings,
  history: ChatMessage[],
  paperTitle?: string,
  options?: { model?: string; reasoningEffort?: ApiReasoningEffort }
): Promise<string> {
  if (settings.generalEngine === 'agy') {
    const system = resolvePromptText(settings, 'apiChat').replace(/\{\{title\}\}/g, paperTitle || '未命名论文')
    const turns = history.slice(-14).map(({ role, content }) => ({ role, content }))
    return runAgyTask(system + '\n\n请回答最后一轮提问。\n' + JSON.stringify(turns), settings.agyModel,
      undefined, history.at(-1)?.imageDataUrl || undefined)
  }
  const provider = resolveProvider(settings)
  if (options?.model && options.model.trim()) {
    provider.model = options.model.trim()
  }
  const systemPrompt = resolvePromptText(settings, 'apiChat').replace(
    /\{\{title\}\}/g,
    paperTitle || '未命名论文'
  )

  const mapped = history.slice(-14).map((m) => ({
    role: m.role,
    content: m.content,
    imageDataUrl: m.imageDataUrl
  }))

  if (provider.kind === 'gemini') {
    return callGemini(provider, systemPrompt, mapped, 0.35, options?.reasoningEffort)
  }
  return callOpenAiCompat(provider, systemPrompt, mapped, 0.35, options?.reasoningEffort)
}

export async function generateStructuredNote(
  settings: AppSettings,
  paperTitle: string,
  excerpts: string[]
): Promise<string> {
  const systemPrompt = resolvePromptText(settings, 'structuredNote')
  const userContent = `论文标题：${paperTitle}\n\n已收集的摘录/批注/问答片段：\n${excerpts.join('\n\n---\n\n')}`

  if (settings.generalEngine === 'agy') return runAgyTask(systemPrompt + '\n\n' + userContent, settings.agyModel)
  const provider = resolveProvider(settings)
  if (provider.kind === 'gemini') {
    return callGemini(provider, systemPrompt, [{ role: 'user', content: userContent }], 0.35)
  }
  return callOpenAiCompat(provider, systemPrompt, [{ role: 'user', content: userContent }], 0.35)
}

export async function listProviderModels(
  settings: AppSettings,
  providerOverride?: 'deepseek' | 'gemini' | 'openai' | 'custom',
  overrideConfig?: { apiKey?: string; baseUrl?: string }
): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const target = providerOverride || settings.activeProvider
  try {
    if (target === 'gemini') {
      const apiKey = (overrideConfig?.apiKey ?? settings.geminiApiKey).trim()
      const baseUrl = (overrideConfig?.baseUrl ?? settings.geminiBaseUrl ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '')
      if (!apiKey) return { ok: false, models: [], error: '请先填写 Gemini API Key' }
      const res = await fetch(`${baseUrl}/v1beta/models?key=${encodeURIComponent(apiKey)}`)
      if (!res.ok) return { ok: false, models: [], error: `获取 Gemini 模型失败 (${res.status})` }
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>
      }
      const models = (data.models || [])
        .filter((m) => m.name && (!m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')))
        .map((m) => m.name!.replace(/^models\//, ''))
        .filter((id) => id.includes('gemini'))
      return { ok: true, models }
    }

    const isDs = target === 'deepseek'
    const isCustom = target === 'custom'
    const apiKey = (
      overrideConfig?.apiKey ??
      (isCustom ? '' : isDs ? settings.deepseekApiKey : settings.openaiApiKey)
    ).trim()
    const rawBase = (
      overrideConfig?.baseUrl ??
      (isCustom
        ? ''
        : isDs
          ? settings.deepseekBaseUrl || 'https://api.deepseek.com'
          : settings.openaiBaseUrl || 'https://api.openai.com/v1')
    ).replace(/\/+$/, '')
    const isLocalHost = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(rawBase)
    if (!rawBase) {
      return { ok: false, models: [], error: '请先填写独立中转接口的 Base URL' }
    }
    if (!apiKey && !(isCustom && isLocalHost)) {
      return {
        ok: false,
        models: [],
        error: `请先填写 ${isCustom ? '独立接口' : isDs ? 'DeepSeek' : 'OpenAI'} API Key`
      }
    }

    const baseForModels = rawBase.replace(/\/chat\/completions$/i, '')
    const endpoint = baseForModels.endsWith('/models')
      ? baseForModels
      : `${baseForModels}/models`

    const headers: Record<string, string> = {}
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`

    let res = await fetch(endpoint, { headers })
    if (!res.ok && !baseForModels.endsWith('/v1') && !baseForModels.endsWith('/models')) {
      res = await fetch(`${baseForModels}/v1/models`, { headers })
    }
    if (!res.ok) {
      return { ok: false, models: [], error: `获取模型列表失败 (${res.status})` }
    }
    const data = (await res.json()) as { data?: Array<{ id?: string }> }
    const models = Array.from(
      new Set((data.data || []).map((m) => m.id?.trim()).filter((id): id is string => Boolean(id)))
    ).sort()
    return { ok: true, models }
  } catch (err) {
    return {
      ok: false,
      models: [],
      error: `网络请求失败：${err instanceof Error ? err.message : String(err)}`
    }
  }
}
