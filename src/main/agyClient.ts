import { randomUUID } from 'node:crypto'
import { ChildProcess, execFile, spawn } from 'child_process'
import { app, session } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { AgyConfigInfo, AgyModelInfo, AgyRunRequest, AgyStreamEvent } from '@shared/types'

function execFileAsync(
  file: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; timeout?: number } = {}
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        encoding: 'utf-8',
        windowsHide: true,
        env: options.env,
        timeout: options.timeout ?? 10000,
        maxBuffer: 2 * 1024 * 1024
      },
      (err, stdout) => {
        if (err) reject(err)
        else resolve(typeof stdout === 'string' ? stdout : String(stdout || ''))
      }
    )
  })
}

function parseElectronProxyResult(raw: string): string | null {
  // Electron resolveProxy returns e.g. "PROXY 127.0.0.1:7897; DIRECT" or "SOCKS5 127.0.0.1:7897"
  for (const part of (raw || '').split(';')) {
    const trimmed = part.trim()
    if (!trimmed || /^DIRECT$/i.test(trimmed)) continue
    const m = trimmed.match(/^(PROXY|HTTP|HTTPS|SOCKS5|SOCKS4|SOCKS)\s+(.+)$/i)
    if (!m) continue
    const schemeRaw = m[1].toUpperCase()
    const hostPort = m[2].trim()
    if (!hostPort) continue
    if (hostPort.includes('://')) return hostPort
    if (schemeRaw === 'SOCKS5' || schemeRaw === 'SOCKS') return `socks5://${hostPort}`
    if (schemeRaw === 'SOCKS4') return `socks4://${hostPort}`
    if (schemeRaw === 'HTTPS') return `https://${hostPort}`
    return `http://${hostPort}`
  }
  return null
}

export async function buildProxyAwareEnv(): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = { ...process.env }
  const hasExplicit = Boolean(
    env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy
  )
  if (hasExplicit) return env

  // Go binaries (like agy.exe) only read HTTP_PROXY/HTTPS_PROXY env vars and do NOT read Windows Registry system proxy.
  // Resolve the active OS proxy cleanly via Electron's built-in session.defaultSession.resolveProxy().
  try {
    const resolved = await session.defaultSession.resolveProxy('https://daily-cloudcode-pa.googleapis.com')
    const proxyUrl = parseElectronProxyResult(resolved)
    if (proxyUrl) {
      env.HTTP_PROXY = proxyUrl
      env.HTTPS_PROXY = proxyUrl
      env.http_proxy = proxyUrl
      env.https_proxy = proxyUrl
      if (proxyUrl.startsWith('socks')) {
        env.ALL_PROXY = proxyUrl
        env.all_proxy = proxyUrl
      }
      return env
    }
  } catch {
    // ignore and try Windows registry fallback below
  }

  if (process.platform === 'win32') {
    try {
      const regOut = await execFileAsync(
        'reg.exe',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { timeout: 2500 }
      )
      const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/i.test(regOut)
      const srvMatch = regOut.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i)
      if (enabled && srvMatch?.[1]) {
        const rawSrv = srvMatch[1].trim()
        // Handle both "127.0.0.1:7897" and "http=127.0.0.1:7897;https=127.0.0.1:7897"
        let chosen = rawSrv
        if (rawSrv.includes('=')) {
          const pairs = rawSrv.split(';').map((s) => s.trim())
          const httpsPair = pairs.find((p) => /^https=/i.test(p))
          const httpPair = pairs.find((p) => /^http=/i.test(p))
          chosen = (httpsPair || httpPair || pairs[0] || '').replace(/^[^=]+=/, '').trim()
        }
        if (chosen) {
          const proxyUrl = chosen.includes('://') ? chosen : `http://${chosen}`
          env.HTTP_PROXY = proxyUrl
          env.HTTPS_PROXY = proxyUrl
          env.http_proxy = proxyUrl
          env.https_proxy = proxyUrl
        }
      }
    } catch {
      // ignore
    }
  }

  return env
}

class AgyCliManager {
  private activeProc: ChildProcess | null = null
  private activeRunId: string | null = null
  private cachedBinary: string | null | undefined = undefined
  private cachedModels: AgyModelInfo[] | null = null

  private modelsCachePath(): string {
    try {
      return path.join(app.getPath('userData'), 'agy-models-cache.json')
    } catch {
      return path.join(os.tmpdir(), 'paperstudio-agy-models-cache.json')
    }
  }

  private readDiskModelsCache(): AgyModelInfo[] {
    try {
      const p = this.modelsCachePath()
      if (!fs.existsSync(p)) return []
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as unknown
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (m): m is AgyModelInfo =>
            Boolean(m && typeof m === 'object' && typeof (m as AgyModelInfo).slug === 'string')
        )
      }
    } catch {
      // ignore
    }
    return []
  }

  private writeDiskModelsCache(models: AgyModelInfo[]): void {
    try {
      if (models.length === 0) return
      const p = this.modelsCachePath()
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, JSON.stringify(models, null, 2), 'utf-8')
    } catch {
      // ignore
    }
  }

  public async resolveBinary(forceRefresh = false): Promise<string | null> {
    if (!forceRefresh && this.cachedBinary !== undefined) return this.cachedBinary

    if (process.env.AGY_CLI_PATH && fs.existsSync(process.env.AGY_CLI_PATH)) {
      this.cachedBinary = process.env.AGY_CLI_PATH
      return this.cachedBinary
    }

    // Fast 0.1ms disk check FIRST (avoids spawning where.exe on every launch)
    const localAppData = process.env.LOCALAPPDATA || ''
    const candidates = [
      localAppData ? path.join(localAppData, 'agy', 'bin', 'agy.exe') : '',
      path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe'),
      path.join(os.homedir(), '.local', 'bin', 'agy')
    ].filter((p): p is string => Boolean(p))

    for (const c of candidates) {
      if (fs.existsSync(c)) {
        this.cachedBinary = c
        return c
      }
    }

    try {
      const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
      const out = await execFileAsync(cmd, ['agy'], { timeout: 2500 })
      const first = out
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find((s) => s && fs.existsSync(s))
      if (first) {
        this.cachedBinary = first
        return first
      }
    } catch {
      // not on PATH yet
    }

    this.cachedBinary = null
    return null
  }

  private async fetchModels(
    bin: string,
    env: NodeJS.ProcessEnv,
    forceRefresh = false
  ): Promise<AgyModelInfo[]> {
    if (!forceRefresh) {
      if (this.cachedModels && this.cachedModels.length > 0) return this.cachedModels
      const fromDisk = this.readDiskModelsCache()
      if (fromDisk.length > 0) {
        this.cachedModels = fromDisk
        return fromDisk
      }
    }

    const models: AgyModelInfo[] = []
    try {
      const out = await execFileAsync(bin, ['models'], { env, timeout: 12000 })
      const seen = new Set<string>()
      for (const rawLine of out.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line) continue
        const parts = line.split(/\t+|\s{2,}/)
        const slug = (parts[0] || '').trim()
        const displayName = (parts[1] || slug).trim()
        if (!slug || slug.startsWith('Fetching') || seen.has(slug)) continue
        seen.add(slug)
        models.push({ slug, displayName })
      }
    } catch {
      // ignore if offline / not authenticated yet
    }

    if (models.length > 0) {
      this.cachedModels = models
      this.writeDiskModelsCache(models)
    }
    return models.length > 0 ? models : this.cachedModels || []
  }

  public async getConfigInfo(forceRefresh = false): Promise<AgyConfigInfo> {
    const bin = await this.resolveBinary(forceRefresh)
    let defaultModel = 'gemini-4-carbon-medium'

    try {
      const cfgPath = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json')
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { model?: string }
        if (parsed.model && parsed.model.trim()) {
          defaultModel = parsed.model.trim()
        }
      }
    } catch {
      // ignore settings read issues
    }

    const env = await buildProxyAwareEnv()
    const models = bin ? await this.fetchModels(bin, env, forceRefresh) : []
    if (models.length > 0 && !models.some((m) => m.slug === defaultModel || m.displayName === defaultModel)) {
      const preferred =
        models.find((m) => m.slug === 'gemini-4-carbon-medium') ||
        models.find((m) => m.slug === 'gemini-4-neon-medium') ||
        models[0]
      if (preferred) defaultModel = preferred.slug
    }

    return {
      available: Boolean(bin),
      binaryPath: bin,
      defaultModel,
      models
    }
  }

  public cancel(): boolean {
    if (this.activeProc && !this.activeProc.killed) {
      try {
        this.activeProc.kill('SIGTERM')
      } catch {
        // ignore
      }
      this.activeProc = null
      this.activeRunId = null
      return true
    }
    return false
  }

  public async runTurn(
    req: AgyRunRequest,
    onEvent: (ev: AgyStreamEvent) => void,
    taskSignal?: AbortSignal
  ): Promise<{ ok: boolean; threadId?: string; message?: string; error?: string }> {
    const bin = await this.resolveBinary()
    if (!bin) {
      const err =
        '本机尚未安装 Antigravity CLI（agy）。请在 PowerShell 运行 irm https://antigravity.google/cli/install.ps1 | iex 安装并登录。'
      onEvent({ runId: req.runId, type: 'error', text: err })
      return { ok: false, error: err }
    }

    this.cancel()
    const env = await buildProxyAwareEnv()
    delete env.PAPERSTUDIO_SIDECAR_TOKEN

    taskSignal?.throwIfAborted()
    return await new Promise((resolve) => {
      let tempImgPath: string | null = null
      const cleanupTemp = () => {
        if (tempImgPath && fs.existsSync(tempImgPath)) {
          try {
            fs.unlinkSync(tempImgPath)
          } catch {
            // ignore
          }
        }
        tempImgPath = null
      }

      try {
        if (req.imageDataUrl) {
          const match = req.imageDataUrl.match(/^data:image\/([\w+.-]+);base64,(.+)$/)
          if (match) {
            const ext = /jpe?g/i.test(match[1]) ? 'jpg' : /webp/i.test(match[1]) ? 'webp' : 'png'
            tempImgPath = path.join(taskSignal && req.cwd ? req.cwd : os.tmpdir(), `paperstudio_agy_${Date.now()}.${ext}`)
            fs.writeFileSync(tempImgPath, Buffer.from(match[2], 'base64'))
          }
        }

        const args: string[] = [
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--disable-slash-commands'
        ]

        if (taskSignal) {
          const deny = ['write_file(*)', 'command(*)', 'read_url(*)', 'mcp(*)']
          if (!tempImgPath) deny.push('read_file(*)')
          args.push('--sandbox', '--settings', JSON.stringify({
            allowNonWorkspaceAccess: false, permissions: { deny }
          }))
        }

        if (req.model && req.model.trim()) {
          args.push('--model', req.model.trim())
        }

        if (req.threadId && req.threadId.trim()) {
          args.push('--conversation', req.threadId.trim())
        }

        if (req.approvalMode === 'full-access') {
          args.push('--dangerously-skip-permissions')
        } else if (req.approvalMode === 'auto') {
          args.push('--mode', 'auto')
        }

        const cwd = req.cwd && fs.existsSync(req.cwd) ? req.cwd : os.homedir()
        const extraDirs = new Set<string>()
        if (req.pdfPath && fs.existsSync(req.pdfPath)) {
          extraDirs.add(path.dirname(req.pdfPath))
        }
        if (tempImgPath) {
          extraDirs.add(path.dirname(tempImgPath))
        }
        if (Array.isArray(req.notePaths)) {
          for (const np of req.notePaths) {
            if (np && fs.existsSync(np)) extraDirs.add(path.dirname(np))
          }
        }
        for (const dir of extraDirs) {
          if (path.resolve(dir).toLowerCase() !== path.resolve(cwd).toLowerCase()) {
            args.push('--add-dir', dir)
          }
        }

        const child = spawn(bin, args, {
          cwd,
          env,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe']
        })

        const abort = () => { child.kill() }
        taskSignal?.addEventListener('abort', abort, { once: true })
        child.once('close', () => taskSignal?.removeEventListener('abort', abort))
        child.stdin.on('error', () => { /* early exit is reported via close */ })
        this.activeProc = child
        this.activeRunId = req.runId

        const headerLines: string[] = []
        if (req.pdfPath && fs.existsSync(req.pdfPath)) {
          headerLines.push(`[附带本地论文 PDF 文件，请直接用 view_file 读取分析: ${req.pdfPath}]`)
        }
        if (tempImgPath) {
          headerLines.push(`[附带本地论文选区截图，请直接用 view_file 查看图像内容: ${tempImgPath}]`)
        }
        if (Array.isArray(req.notePaths) && req.notePaths.length > 0) {
          headerLines.push(
            ...req.notePaths.map((p) => `[附带本地笔记文件，可用 view_file 读取: ${p}]`)
          )
        }

        const userText = req.prompt.trim() || (tempImgPath ? '请查看这张论文截图并详细解析其内容。' : '请阅读附带的论文并总结核心内容。')
        const finalPrompt = headerLines.length > 0 ? `${headerLines.join('\n')}\n\n${userText}` : userText

        const payload = JSON.stringify({
          event: 'user',
          message: { content: finalPrompt }
        })
        child.stdin.write(`${payload}\n`, 'utf-8')
        child.stdin.end()

        let stdoutBuf = ''
        let stderrBuf = ''
        let threadId = req.threadId || ''
        let accumulatedText = ''
        let resultMessage = ''
        let resultError = ''
        let settled = false

        const processJsonLine = (line: string) => {
          const trimmed = line.trim()
          if (!trimmed || !trimmed.startsWith('{')) return
          try {
            const ev = JSON.parse(trimmed) as Record<string, unknown>
            const evType = String(ev.event || '')

            if (evType === 'init' && typeof ev.conversation_id === 'string' && ev.conversation_id) {
              threadId = ev.conversation_id
              onEvent({ runId: req.runId, type: 'thread', threadId })
              return
            }

            if (evType === 'step_update' && ev.step_update && typeof ev.step_update === 'object') {
              const su = ev.step_update as Record<string, unknown>
              if (typeof su.conversation_id === 'string' && su.conversation_id && !threadId) {
                threadId = su.conversation_id
                onEvent({ runId: req.runId, type: 'thread', threadId })
              }
              const stepType = String(su.step_type || '')
              if (stepType === 'agent_response' && typeof su.text_delta === 'string' && su.text_delta.length > 0) {
                accumulatedText += su.text_delta
                onEvent({ runId: req.runId, type: 'message', text: accumulatedText })
                return
              }
              if (stepType === 'tool') {
                const toolName = String(su.tool_name || 'tool')
                const state = String(su.state || '')
                const toolInfo = su.tool_info as Record<string, unknown> | undefined
                const params = toolInfo?.parameters as Record<string, unknown> | undefined
                const hint =
                  (typeof params?.AbsolutePath === 'string' && path.basename(params.AbsolutePath)) ||
                  (typeof params?.Path === 'string' && path.basename(params.Path)) ||
                  (typeof params?.query === 'string' && params.query.slice(0, 60)) ||
                  (typeof params?.CommandLine === 'string' && params.CommandLine.slice(0, 60)) ||
                  ''
                onEvent({
                  runId: req.runId,
                  type: 'tool',
                  text: hint ? `${toolName} (${state || 'RUN'}): ${hint}` : `${toolName} (${state || 'RUN'})`
                })
                return
              }
            }

            if (evType === 'result' && ev.result && typeof ev.result === 'object') {
              const resObj = ev.result as Record<string, unknown>
              if (typeof resObj.conversation_id === 'string' && resObj.conversation_id) {
                threadId = resObj.conversation_id
                onEvent({ runId: req.runId, type: 'thread', threadId })
              }
              const status = String(resObj.status || '')
              if (typeof resObj.response === 'string' && resObj.response.trim()) {
                resultMessage = resObj.response.trim()
                accumulatedText = resultMessage
                onEvent({ runId: req.runId, type: 'message', text: resultMessage })
              }
              if (status && status !== 'SUCCESS') {
                resultError = String(resObj.error || `Antigravity CLI 执行状态: ${status}`)
              }
            }
          } catch {
            // ignore non-JSON diagnostic lines
          }
        }

        child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
          stdoutBuf += chunk
          const lines = stdoutBuf.split(/\r?\n/)
          stdoutBuf = lines.pop() || ''
          for (const ln of lines) processJsonLine(ln)
        })

        child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
          stderrBuf = (stderrBuf + chunk).slice(-16000)
        })

        child.on('error', (err) => {
          cleanupTemp()
          if (this.activeRunId === req.runId) {
            this.activeProc = null
            this.activeRunId = null
          }
          if (settled) return
          settled = true
          const msg = `启动 Antigravity CLI 失败: ${err.message}`
          onEvent({ runId: req.runId, type: 'error', text: msg })
          resolve({ ok: false, error: msg })
        })

        child.on('close', (code) => {
          if (stdoutBuf.trim()) processJsonLine(stdoutBuf)
          cleanupTemp()
          const wasCancelled = this.activeRunId !== req.runId
          if (this.activeRunId === req.runId) {
            this.activeProc = null
            this.activeRunId = null
          }
          if (settled) return
          settled = true

          const finalText = (resultMessage || (taskSignal ? '' : accumulatedText)).trim()

          if (wasCancelled) {
            onEvent({ runId: req.runId, type: 'done', threadId, text: finalText || '（已手动停止）' })
            resolve({ ok: false, threadId, error: '已手动停止' })
            return
          }

          if (resultError && (taskSignal || !finalText)) {
            onEvent({ runId: req.runId, type: 'error', text: resultError })
            resolve({ ok: false, threadId, error: resultError })
            return
          }

          if (code !== 0 && (taskSignal || !finalText)) {
            const errMsg = stderrBuf.split(/\r?\n/).filter(line => !/^[IWEF]\d{4}\s/.test(line)).join('\n').trim().slice(-600) || `Antigravity CLI 退出码 ${code}`
            onEvent({ runId: req.runId, type: 'error', text: errMsg })
            resolve({ ok: false, threadId, error: errMsg })
            return
          }

          onEvent({ runId: req.runId, type: 'done', threadId, text: finalText })
          resolve({ ok: true, threadId, message: finalText })
        })
      } catch (err) {
        cleanupTemp()
        const msg = err instanceof Error ? err.message : String(err)
        onEvent({ runId: req.runId, type: 'error', text: msg })
        resolve({ ok: false, error: msg })
      }
    })
  }
}

export const agyCliManager = new AgyCliManager()

// Each background job owns its process. Never cancel the interactive sidebar or inherit its approval mode.
export async function runAgyTask(prompt: string, model?: string, signal?: AbortSignal, imageDataUrl?: string) {
  const stop = signal ?? AbortSignal.timeout(150_000)
  stop.throwIfAborted()
  if (imageDataUrl !== undefined && !/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/]+=*$/i.test(imageDataUrl)) {
    throw Error('AGY CLI 收到的图片格式无效')
  }
  const cwd = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'paperstudio-agy-'))
  try {
    const result = await new AgyCliManager().runTurn({
      runId: randomUUID(), cwd, prompt, model, imageDataUrl, approvalMode: 'default'
    }, () => {}, stop)
    stop.throwIfAborted()
    if (!result.ok || !result.message) {
      const reason = result.error || '没有收到完整结果，请检查登录、额度或模型'
      if (/quota|resource.exhausted|rate.limit|429/i.test(reason)) throw Error('AGY CLI 额度不足或已限流，请稍后重试')
      throw Error('AGY CLI 调用失败，' + reason.slice(0, 350))
    }
    return result.message
  } finally {
    await fs.promises.rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
}
