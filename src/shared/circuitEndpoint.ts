import type { AppSettings } from './types'

// Model discovery and recognition must use the same endpoint and dedicated credentials.
export function circuitEndpoint(settings: AppSettings, mode: 'gemini' | 'openai') {
  let url: URL
  try { url = new URL(settings.circuitBaseUrl || '') } catch { throw Error('请填写有效的电路识别接口地址') }
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) throw Error('接口请使用 HTTPS 或本机 HTTP 地址，密钥需单独填写。')
  const apiKey = settings.circuitApiKey?.trim() || ''
  if (!apiKey && !local) throw Error('请填写电路图专用 API Key')
  const base = url.href.replace(/\/+$/, '')
  return { apiKey, baseUrl: mode === 'gemini' ? base.replace(/\/v1beta$/, '') : base }
}
