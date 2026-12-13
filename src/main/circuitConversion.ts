import os from 'node:os'
import { randomUUID, createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { AppSettings, CircuitRequest } from '@shared/types'
import { circuitActions, canvasVersion, CircuitCheckError, circuitPrompt, circuitReview, checkRevision, exportCircuit, findCanvas } from './analogCanvas'
import { circuitProvider, readCircuitImage } from './aiClient'
import { runAgyTask } from './agyClient'
import { cliVisionCatalog, CodexCliManager } from './codexClient'
import { getPaperDataDir, getPaperRecordPath, getVaultDataRoot } from './vault'

type Selection = Pick<CircuitRequest, 'provider' | 'image' | 'hint'>

function resolveMode(settings: AppSettings, req: Selection) {
  return req.provider === 'configured' ? settings.circuitMode || 'codex' : req.provider
}

export function circuitLabel(settings: AppSettings, req: Selection) {
  const mode = resolveMode(settings, req)
  if (mode === 'agy') return 'AGY CLI · ' + (settings.circuitAgyModel || settings.agyModel || '默认')
  if (mode === 'codex') return 'Codex · ' + (settings.circuitCodexModel?.trim() || '自动')
  if (mode === 'api') return settings.activeProvider + ' · ' + circuitProvider(settings, mode).model
  return mode + ' · ' + (settings.circuitModel || '未设置')
}

const blockedUntil = new Map<string, number>()
const modelRejected = /model.{0,120}(?:not supported when using Codex|not available (?:for|to|with)|does not support (?:image|vision)|not support image)|model_not_found/i

// A desktop session can write an unsupported default to config.toml. Prefer the CLI's
// visible image models. Only refresh the catalog on a cold start or explicit rejection.
async function visionChoices(cli: CodexCliManager, signal: AbortSignal, refresh = false) {
  const info = await cli.getConfigInfo(signal)
  if (!info.binaryPath) throw Error('未找到 Codex CLI，请在「电路图识别」选择已配置的视觉接口。')
  const usable = (slug: string) => (blockedUntil.get(slug) || 0) <= Date.now()
  const local = info.models.filter(m => m.supportsImage && usable(m.slug)).map(m => m.slug)
  if (local.length && !refresh) return local
  const choices = (await cliVisionCatalog(info.binaryPath, false, signal)).filter(usable)
  if (choices.length) return choices
  return local
}

async function recognize(settings: AppSettings, req: Selection, cwd: string, signal: AbortSignal,
  select?: (model: string, retry: boolean) => void,
  review?: { prompt: string; codexModel?: string }): Promise<string> {
  const prompt = circuitPrompt + '\n补充说明：' + JSON.stringify(String(req.hint || '').slice(0, 400))
    + (review ? '\n' + review.prompt : '')
  const seconds = Math.min(600, Math.max(15, Number(settings.circuitTimeoutSec) || 150))
  const timer = AbortSignal.timeout(Math.round(seconds * 1000))
  const run = AbortSignal.any([signal, timer])
  const mode = resolveMode(settings, req)
  const cli = new CodexCliManager()
  const cancel = () => cli.cancel()
  run.addEventListener('abort', cancel, { once: true })
  try {
    run.throwIfAborted()
    if (mode === 'agy') return await runAgyTask(prompt, settings.circuitAgyModel || settings.agyModel, run, req.image)
    if (mode !== 'codex') return await readCircuitImage(settings, prompt, req.image, mode, run)
    const pinned = review?.codexModel || settings.circuitCodexModel?.trim()
    const first = pinned || (await visionChoices(cli, run))[0]
    if (!first) throw Error('未找到可用的 Codex 读图模型，请检查登录或在「电路图识别」选择视觉接口。')
    const attempt = async (model: string, retry: boolean) => {
      run.throwIfAborted()
      select?.(model, retry)
      const result = await cli.runTurn({
        runId: randomUUID(), cwd, model, imageDataUrl: req.image,
        prompt, reasoningEffort: settings.circuitCodexEffort || 'low', approvalMode: 'read-only'
      }, () => {})
      run.throwIfAborted()
      return result
    }
    let result = await attempt(first, false)
    // Never retry timeouts, authentication, quota errors, invalid output or manual choices.
    if (!review && !result.ok && modelRejected.test(result.error || '')) {
      if (pinned) throw Error('当前账号不支持 ' + pinned + ' 读图。请把「电路图识别」切回自动。')
      blockedUntil.set(first, Date.now() + 30 * 60_000)
      const next = (await visionChoices(cli, run, true)).find(m => m !== first)
      if (next) result = await attempt(next, true)
      if (!result.ok && modelRejected.test(result.error || '')) {
        throw Error('Codex 未接受自动选择的模型，请在「电路图识别」选择其他模型或视觉接口。')
      }
    }
    if (!result.ok || !result.message) throw new Error(result.error || 'Codex 未返回电路识别结果')
    return result.message
  } catch (err) {
    if (timer.aborted && !signal.aborted) throw Error('识别超过 ' + seconds + ' 秒，可在设置中调整超时。')
    throw err
  } finally { run.removeEventListener('abort', cancel) }
}

const sample = JSON.stringify({ parts: [
  { type: 'port', ref: 'Vin', x: 0, y: 0, nets: ['in'] },
  { type: 'resistor', ref: 'R1', x: 1, y: 1, nets: ['in','out'], value: '10k' },
  { type: 'capacitor', ref: 'C1', x: 1, y: 2, nets: ['out','0'], value: '1n' },
  { type: 'ground', ref: 'GND', x: 1, y: 3, nets: ['0'] }
] })

export async function testCircuit(settings: AppSettings, appRoot: string, image?: string) {
  const adapter = await findCanvas(appRoot)
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'paper-check-'))
  try {
    if (image !== undefined) {
      if (!/^data:image\/png;base64,iVBORw0KGgo/.test(image) || image.length > 200000) throw Error('无效的自检样图')
      let model = circuitLabel(settings, { image, hint: '', provider: 'configured' })
      const raw = await recognize(settings, { image, hint: '', provider: 'configured' }, stage, new AbortController().signal,
        slug => { model = 'Codex · ' + slug })
      const { place, wire } = circuitActions(raw)
      const item = (kind: string) => place.find(a => a.symbol === kind)
      const r = item('resistor'), c = item('capacitor')
      const value = (p?: Record<string, unknown>) => String((p?.parameters as {value?:string})?.value || '')
      const joined = wire.some(edge => {
        const pins = [edge.from, edge.to].map(pin => (pin as {instance:string}).instance)
        return pins.includes(String(r?.reference)) && pins.includes(String(c?.reference))
      })
      if (!r || !c || !joined || !/^(?:10k|10000|1e\+?4)$/i.test(value(r)) || !/^(?:1n|1000p|1e-9)$/i.test(value(c))) {
        throw Error('模型已响应，但未正确识别样图的 RC 连接和数值，请核对所选视觉模型。')
      }
      return model + ' 识别通过，RC 连接及数值正确。'
    }
    await exportCircuit(adapter, stage, sample, () => {})
    const net = await fs.readFile(path.join(stage, 'netlist.sp'), 'utf8')
    if (!/^R1 .*10k/im.test(net) || !/^C1 .*1n/im.test(net)) throw Error('本地导出数值不符')
    return '本地绘图通过 · ' + canvasVersion + ' · SVG、SPICE、可编辑工程均正常'
  } finally { await fs.rm(stage, { recursive: true, force: true }) }
}

// Keep one validated topology in memory for a short local-only retry. Never cache the image.
let retry: { key: string; raw: string; model: string; expires: number; reviewedIssues?: string[] } | undefined
let expiry: ReturnType<typeof setTimeout> | undefined

export async function convertCircuit(
  settings: AppSettings, req: CircuitRequest, progress: (p: number, msg: string, model?: string) => void,
  signal = new AbortController().signal, appRoot = process.cwd()
) {
  const root = settings.lastVaultPath
  if (!root || !path.isAbsolute(req.pdfPath) || !Number.isInteger(req.page) || req.page < 1 ||
      !['api', 'codex', 'agy', 'configured'].includes(req.provider) || typeof req.image !== 'string' ||
      req.image.length > 28_000_000 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(req.image)) {
    throw new Error('无效选区或截图过大，请重新框选。')
  }
  getPaperRecordPath(root, req.pdfPath, 'metadata') // same vault and original PDF validation as paper details
  const data = getVaultDataRoot(root)
  const paper = getPaperDataDir(root, req.pdfPath)
  if (path.dirname(paper) !== data || path.basename(paper) === '索引') throw new Error('论文数据目录无效')
  const folder = path.join(paper, '电路图')
  progress(5, '检查本地 Analog Canvas')
  const adapter = await findCanvas(appRoot)
  signal.throwIfAborted()
  for (const dir of [data, paper, folder]) {
    await fs.mkdir(dir, { recursive: true })
    if ((await fs.lstat(dir)).isSymbolicLink()) throw new Error('请使用论文库内的实际数据目录')
  }
  const scratch = await fs.mkdtemp(path.join(folder, '.tmp-'))
  try {
    const key = createHash('sha256').update(JSON.stringify([req.pdfPath, req.page, req.hint, circuitLabel(settings, req),
      settings.circuitBaseUrl, resolveMode(settings, req) === 'codex' ? settings.circuitCodexEffort : settings.circuitApiReasoningEffort,
      req.image])).digest('hex')
    const cached = retry?.key === key && retry.expires > Date.now() ? retry : undefined
    let model = cached?.model || circuitLabel(settings, req)
    let codexModel: string | undefined
    progress(16, cached ? '复用已校验的识别结果，无需再次调用 AI' : 'AI 识别并对照原图自检', model)
    const original = cached?.raw || await recognize(settings, req, scratch, signal, (picked, again) => {
      codexModel = picked
      model = 'Codex · ' + picked
      progress(18, again ? '已切换到可用的读图模型重试' : 'AI 识别并对照原图自检', model)
    })
    signal.throwIfAborted()
    progress(40, '检查引脚、断线和端口')
    let last = 40
    const prepare = async (raw: string, reviewedIssues?: string[]) => {
      signal.throwIfAborted()
      const { parts } = circuitActions(raw)
      if (reviewedIssues && !cached) checkRevision(original, parts)
      retry = { raw, key, model, reviewedIssues, expires: Date.now() + 300000 }
      clearTimeout(expiry)
      expiry = setTimeout(() => { retry = undefined }, 300000)
      expiry.unref()
      // A corrected draft must not inherit any wires or files from a failed preview.
      const stage = await fs.mkdtemp(path.join(scratch, 'canvas-'))
      const lateReview = last >= 80
      const { warnings, layout } = await exportCircuit(adapter, stage, raw, (p, label) => {
        last = lateReview ? 85 + Math.round((p - 48) / 4) : p
        progress(last, label)
      }, signal, reviewedIssues)
      return { stage, warnings, layout }
    }
    let output: Awaited<ReturnType<typeof prepare>>
    try {
      output = await prepare(original, cached?.reviewedIssues)
    } catch (issue) {
      signal.throwIfAborted()
      if (!(issue instanceof CircuitCheckError)) throw issue
      retry = undefined
      clearTimeout(expiry)
      // A retry from the local cache must remain offline. Allow just one targeted
      // visual correction, even when a later netlist check also fails.
      if (cached) throw issue
      const pct = last >= 80 ? 82 : 42
      progress(pct, 'AI 正在对照原图复核 · ' + issue.message.slice(0, 64), model)
      signal.throwIfAborted()
      try {
        const revised = await recognize(settings, req, scratch, signal, undefined, {
          codexModel, prompt: circuitReview(original, issue)
        })
        signal.throwIfAborted()
        progress(pct + 2, '重新校验 AI 修正后的连接', model)
        output = await prepare(revised, issue.issues)
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof CircuitCheckError) {
          retry = undefined
          clearTimeout(expiry)
          throw Error('AI 复核后仍有问题：' + error.message + '。请扩大选区或补充引脚连接。')
        }
        throw Error('AI 复核阶段未完成：' + (error instanceof Error ? error.message : String(error)))
      }
    }
    signal.throwIfAborted()
    const { stage, warnings, layout } = output
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
    const dir = path.join(folder, `p${req.page}-${stamp}-${randomUUID().slice(0, 6)}`)
    await fs.rename(stage, dir)
    retry = undefined
    clearTimeout(expiry)
    return { dir, warnings, layout }
  } finally {
    await fs.rm(scratch, { recursive: true, force: true }).catch(() => {})
  }
}
