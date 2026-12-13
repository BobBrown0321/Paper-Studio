import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ChildProcess, execFileSync, spawn } from 'child_process'
import fs from 'fs'
import { randomUUID } from 'node:crypto'
import os from 'os'
import path from 'path'
import {
  CodexConfigInfo,
  CodexModelInfo,
  CodexReasoningEffort,
  CodexRunRequest,
  CodexStreamEvent
} from '@shared/types'

const VALID_EFFORTS = new Set<CodexReasoningEffort>(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])

const runFile = promisify(execFile)

// Desktop and CLI may overwrite the same cache. The bundled list is local, and
// allows us to exclude desktop-only slugs without making a network request.
export async function cliVisionCatalog(bin: string, bundled: boolean, signal?: AbortSignal): Promise<string[]> {
  try {
    const { stdout } = await runFile(bin, ['debug', 'models', ...(bundled ? ['--bundled'] : [])], {
      windowsHide: true, signal, timeout: bundled ? 2500 : 10000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8'
    })
    const result = JSON.parse(stdout)
    const models: Array<{slug: string; visibility: string; input_modalities?: string[]; priority?: number}> =
      Array.isArray(result) ? result : result.models
    return models.filter(m => m.visibility === 'list' && m.input_modalities?.includes('image') &&
        typeof m.slug === 'string' && m.slug)
      .sort((a,b) => (a.priority ?? 999) - (b.priority ?? 999)).map(m => m.slug)
  } catch {
    signal?.throwIfAborted()
    return [] // Older CLIs may lack this command.
  }
}

export class CodexCliManager {
  private activeProc: ChildProcess | null = null
  private activeRunId: string | null = null
  private cachedBinary: string | null | undefined = undefined

  public resolveBinary(forceRefresh = false): string | null {
    if (!forceRefresh && this.cachedBinary) return this.cachedBinary

    if (process.env.CODEX_CLI_PATH && fs.existsSync(process.env.CODEX_CLI_PATH)) {
      this.cachedBinary = process.env.CODEX_CLI_PATH
      return this.cachedBinary
    }

    try {
      const out = execFileSync('where.exe', ['codex'], {
        encoding: 'utf-8',
        windowsHide: true,
        timeout: 3000
      })
      const first = out
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find((s) => s && fs.existsSync(s))
      if (first) {
        this.cachedBinary = first
        return first
      }
    } catch {
      // not on PATH
    }

    const appData = process.env.APPDATA || ''
    const candidates = [
      path.join(os.homedir(), '.codex', 'bin', 'codex.exe'),
      appData ? path.join(appData, 'npm', 'codex.cmd') : '',
      appData ? path.join(appData, 'npm', 'codex.exe') : ''
    ].filter((p): p is string => Boolean(p))

    for (const c of candidates) {
      if (fs.existsSync(c)) {
        this.cachedBinary = c
        return c
      }
    }

    this.cachedBinary = null
    return null
  }

  public async getConfigInfo(signal?: AbortSignal): Promise<CodexConfigInfo> {
    const bin = this.resolveBinary(true)
    let defaultModel = 'gpt-5.4'
    let defaultEffort: CodexReasoningEffort = 'high'
    const models: CodexModelInfo[] = []

    const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')

    try {
      const cfgPath = path.join(codexHome, 'config.toml')
      if (fs.existsSync(cfgPath)) {
        const raw = fs.readFileSync(cfgPath, 'utf-8')
        const mModel = raw.match(/^\s*model\s*=\s*["']([^"']+)["']/m)
        if (mModel?.[1]) defaultModel = mModel[1].trim()
        const mEffort = raw.match(/^\s*model_reasoning_effort\s*=\s*["']([^"']+)["']/m)
        if (mEffort?.[1] && VALID_EFFORTS.has(mEffort[1].trim() as CodexReasoningEffort)) {
          defaultEffort = mEffort[1].trim() as CodexReasoningEffort
        }
      }
    } catch {
      // ignore config read issues
    }

    // Read real available models directly from local Codex CLI models_cache.json
    try {
      const cacheCandidates = [
        path.join(codexHome, 'models_cache.json'),
        path.join(codexHome, 'models_cache.codex_work_desktop.json')
      ]
      for (const cachePath of cacheCandidates) {
        if (!fs.existsSync(cachePath)) continue
        const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as {
          models?: Array<{
            slug?: string
            display_name?: string
            visibility?: string
            priority?: number
            input_modalities?: string[]
            supported_reasoning_levels?: Array<{ effort?: string }>
          }>
        }
        if (Array.isArray(parsed.models) && parsed.models.length > 0) {
          const visible = parsed.models
            .filter((m) => m.slug && (m.visibility === 'list' || m.slug === defaultModel))
            .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999))
          const seen = new Set<string>()
          for (const m of visible) {
            const slug = m.slug!.trim()
            if (seen.has(slug)) continue
            seen.add(slug)
            const efforts = (m.supported_reasoning_levels || [])
              .map((r) => r.effort?.trim() as CodexReasoningEffort)
              .filter((e): e is CodexReasoningEffort => Boolean(e && VALID_EFFORTS.has(e)))
            models.push({
              slug,
              displayName: m.display_name?.trim() || slug,
              // Desktop entries and the global default are not proof of CLI image access.
              supportsImage: cachePath === cacheCandidates[0] && m.visibility === 'list' &&
                Array.isArray(m.input_modalities) && m.input_modalities.includes('image'),
              efforts: efforts.length > 0 ? efforts : ['low', 'medium', 'high', 'xhigh']
            })
          }
          if (models.length > 0) break
        }
      }
    } catch {
      // ignore cache parse errors
    }

    if (bin && models.some(m => m.supportsImage)) {
      const bundled = await cliVisionCatalog(bin, true, signal)
      if (bundled.length) {
        for (const m of models) {
          if (m.supportsImage && !bundled.includes(m.slug)) m.supportsImage = false
        }
      }
    }
    return {
      available: Boolean(bin),
      binaryPath: bin,
      defaultModel,
      defaultEffort,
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

  public runTurn(
    req: CodexRunRequest,
    onEvent: (ev: CodexStreamEvent) => void
  ): Promise<{ ok: boolean; threadId?: string; message?: string; error?: string }> {
    const bin = this.resolveBinary()
    if (!bin) {
      const err = '本机尚未安装 Codex CLI（codex）。如需使用 Codex 对话，请先在终端执行 npm i -g @openai/codex 并运行 codex login 登录，或切换使用 Gemini / DeepSeek / API。'
      onEvent({ runId: req.runId, type: 'error', text: err })
      return Promise.resolve({ ok: false, error: err })
    }

    // Cancel any previous running turn
    this.cancel()

    return new Promise((resolve) => {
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
            const ext = match[1].includes('jpeg') || match[1].includes('jpg') ? 'jpg' : 'png'
            tempImgPath = path.join(os.tmpdir(), `paperstudio_codex_${randomUUID()}.${ext}`)
            fs.writeFileSync(tempImgPath, Buffer.from(match[2], 'base64'))
          }
        }

        const isResume = Boolean(req.threadId && req.threadId.trim())
        const args: string[] = isResume ? ['exec', 'resume'] : ['exec']

        args.push('--json', '--skip-git-repo-check')

        if (req.model && req.model.trim()) {
          args.push('-m', req.model.trim())
        }

        if (req.reasoningEffort && VALID_EFFORTS.has(req.reasoningEffort)) {
          args.push('-c', `model_reasoning_effort="${req.reasoningEffort}"`)
        }

        // Permission / Approval Policy + Sandbox mapping
        if (req.approvalMode === 'full-access') {
          args.push('--dangerously-bypass-approvals-and-sandbox')
        } else if (req.approvalMode === 'approve-for-me') {
          if (!isResume) {
            args.push('--approve-for-me')
          } else {
            args.push('-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="never"')
          }
        } else if (req.approvalMode === 'on-request') {
          args.push('-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="on-request"')
        } else {
          // read-only (safest default for paper Q&A)
          args.push('-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"')
        }

        if (!isResume && req.cwd && fs.existsSync(req.cwd)) {
          args.push('-C', req.cwd)
        }

        if (tempImgPath) {
          args.push('-i', tempImgPath)
        }

        if (isResume) {
          args.push(req.threadId!.trim())
        }

        // Pass prompt via stdin ('-') to completely avoid Windows cmd escaping issues
        args.push('-')

        const cwd = req.cwd && fs.existsSync(req.cwd) ? req.cwd : os.homedir()
        const child = spawn(bin, args, {
          cwd,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe']
        })

        this.activeProc = child
        this.activeRunId = req.runId

        let finalPrompt = req.prompt.trim()
        if (req.pdfPath) {
          finalPrompt = `[附带本地论文 PDF 源文件: ${req.pdfPath}]\n\n${finalPrompt}`
        }

        child.stdin.on('error', () => { /* process error/close settles the request */ })
        child.stdin.write(finalPrompt, 'utf-8')
        child.stdin.end()

        let stdoutBuf = ''
        let stderrBuf = ''
        let threadId = req.threadId || ''
        let lastAgentMessage = ''
        let failure = ''
        let lastError = ''
        const reasoningChunks: string[] = []

        const processJsonLine = (line: string) => {
          const trimmed = line.trim()
          if (!trimmed) return
          if (!trimmed.startsWith('{')) return
          try {
            const ev = JSON.parse(trimmed) as Record<string, unknown>
            const evType = String(ev.type || '')

            if (evType === 'thread.started' && typeof ev.thread_id === 'string') {
              threadId = ev.thread_id
              onEvent({ runId: req.runId, type: 'thread', threadId })
              return
            }

            if (evType === 'error' && typeof ev.message === 'string') {
              lastError = ev.message
              onEvent({ runId: req.runId, type: 'error', text: ev.message })
              return
            }

            if (evType === 'turn.failed') {
              const errObj = ev.error as Record<string, unknown> | undefined
              const msg = String(errObj?.message || ev.message || lastError || 'Codex 回合执行失败')
              failure = msg
              onEvent({ runId: req.runId, type: 'error', text: msg })
              return
            }

            // Item lifecycle events (reasoning / command_execution / mcp_tool_call / agent_message)
            const item = ev.item as Record<string, unknown> | undefined
            if (item && typeof item.type === 'string') {
              if (item.type === 'reasoning' && typeof item.text === 'string' && item.text.trim()) {
                reasoningChunks.push(item.text.trim())
                onEvent({ runId: req.runId, type: 'reasoning', text: reasoningChunks.join('\n\n') })
              } else if (item.type === 'agent_message' && typeof item.text === 'string') {
                lastAgentMessage = item.text
                onEvent({ runId: req.runId, type: 'message', text: lastAgentMessage })
              } else if (item.type === 'command_execution') {
                const cmd = String(item.command || '').slice(0, 100)
                const st = String(item.status || evType)
                onEvent({ runId: req.runId, type: 'tool', text: `命令 (${st}): ${cmd}` })
              } else if (item.type === 'mcp_tool_call') {
                const tool = String(item.tool || item.name || 'MCP')
                onEvent({ runId: req.runId, type: 'tool', text: `调用工具: ${tool}` })
              } else if (item.type === 'file_change') {
                onEvent({ runId: req.runId, type: 'tool', text: '文件变更' })
              }
            }
          } catch {
            // ignore non-JSON debug lines
          }
        }

        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk: string) => {
          stdoutBuf += chunk
          const lines = stdoutBuf.split(/\r?\n/)
          stdoutBuf = lines.pop() || ''
          for (const ln of lines) processJsonLine(ln)
        })

        child.stderr.on('data', (chunk: Buffer) => {
          stderrBuf = (stderrBuf + chunk.toString('utf-8')).slice(-4096)
        })

        child.on('error', (err) => {
          cleanupTemp()
          if (this.activeRunId === req.runId) {
            this.activeProc = null
            this.activeRunId = null
          }
          const msg = `启动 Codex CLI 失败: ${err.message}`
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

          if (wasCancelled) {
            onEvent({ runId: req.runId, type: 'done', threadId, text: lastAgentMessage || '（已手动停止）' })
            resolve({ ok: false, threadId, error: '已手动停止' })
            return
          }

          if (code !== 0 || failure || !lastAgentMessage.trim()) {
            const stderr = stderrBuf.split(/\r?\n/).filter(s => !/reading prompt from stdin/i.test(s)).join(' ').trim()
            const detail = (failure || lastError || stderr || '未返回可用内容，请检查登录、网络与模型的图像支持。')
              .replace(/(Bearer\s+|(?:api[_-]?key|token|password)[=: ]+)\S+|sk-[\w-]+/ig, '[已隐藏]').slice(0, 420)
            const errMsg = 'Codex CLI (' + (code ?? '中止') + ') ' + detail
            onEvent({ runId: req.runId, type: 'error', text: errMsg })
            resolve({ ok: false, threadId, error: errMsg })
            return
          }

          onEvent({ runId: req.runId, type: 'done', threadId, text: lastAgentMessage })
          resolve({ ok: true, threadId, message: lastAgentMessage })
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

export const codexCliManager = new CodexCliManager()
