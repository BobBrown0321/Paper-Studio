import { app } from 'electron'
import { ChildProcess, spawn, spawnSync } from 'child_process'
import crypto from 'node:crypto'
import { createServer } from 'node:net'
import fs from 'fs'
import path from 'path'
import { buildProxyAwareEnv } from './agyClient'
import { SidecarHealth } from '@shared/types'

const SIDECAR_PORT = 18421
const SIDECAR_HOST = '127.0.0.1'

function findLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, SIDECAR_HOST, () => {
      const address = server.address()
      server.close((error) => {
        if (error) reject(error)
        else if (address && typeof address === 'object') resolve(address.port)
        else reject(new Error('未能分配翻译服务端口'))
      })
    })
  })
}

class SidecarManager {
  private proc: ChildProcess | null = null
  private port = SIDECAR_PORT
  private readonly authToken = crypto.randomBytes(32).toString('hex')
  private logs: string[] = []
  private startingPromise: Promise<SidecarHealth> | null = null
  private listeners = new Set<(health: SidecarHealth) => void>()

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      'X-PaperStudio-Token': this.authToken,
      ...(extra || {})
    }
  }

  public getBaseUrl(): string {
    return `http://${SIDECAR_HOST}:${this.port}`
  }

  public onHealthChange(cb: (health: SidecarHealth) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private emitHealth(health: SidecarHealth): void {
    for (const cb of this.listeners) {
      try {
        cb(health)
      } catch {
        // ignore listener error
      }
    }
  }

  private resolveSidecarDir(): string {
    const candidates = [
      path.resolve(app.getAppPath(), 'sidecar'),
      path.resolve(app.getAppPath(), '..', '..', 'sidecar'),
      path.resolve(__dirname, '..', '..', 'sidecar'),
      path.resolve(process.cwd(), 'sidecar'),
      path.resolve(process.resourcesPath, 'sidecar')
    ]
    for (const dir of candidates) {
      if (fs.existsSync(path.join(dir, 'main.py'))) {
        return dir
      }
    }
    return candidates[0]
  }

  private resolvePythonBin(sidecarDir: string): { bin: string; portable: boolean } {
    const portableWin = path.join(sidecarDir, 'python', 'python.exe')
    if (fs.existsSync(portableWin)) return { bin: portableWin, portable: true }
    const venvWin = path.join(sidecarDir, '.venv', 'Scripts', 'python.exe')
    if (fs.existsSync(venvWin)) return { bin: venvWin, portable: false }
    const venvUnix = path.join(sidecarDir, '.venv', 'bin', 'python')
    if (fs.existsSync(venvUnix)) return { bin: venvUnix, portable: false }
    return { bin: 'python', portable: false }
  }

  private appendLog(line: string): void {
    const trimmed = line.trim()
    if (!trimmed) return
    this.logs.push(trimmed)
    if (this.logs.length > 80) this.logs.shift()
    try {
      const logFile = path.join(app.getPath('userData'), 'sidecar.log')
      fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${trimmed}\n`, 'utf-8')
    } catch {
      // ignore
    }
  }

  public async start(): Promise<SidecarHealth> {
    if (this.startingPromise) return this.startingPromise
    this.startingPromise = this._startInternal().finally(() => {
      this.startingPromise = null
    })
    return this.startingPromise
  }

  private async _startInternal(): Promise<SidecarHealth> {
    // Only reuse an already-running instance if it proves ownership via our per-launch cryptographic token
    const existing = await this.checkHealth()
    if (existing.ok && existing.translation_jobs_available && this.proc && !this.proc.killed && this.proc.exitCode === null) {
      this.emitHealth(existing)
      return existing
    }

    const sidecarDir = this.resolveSidecarDir()
    const mainPy = path.join(sidecarDir, 'main.py')
    const { bin: pythonBin, portable } = this.resolvePythonBin(sidecarDir)

    if (!fs.existsSync(mainPy)) {
      const fail: SidecarHealth = {
        ok: false,
        port: this.port,
        error: `找不到 Sidecar 脚本: ${mainPy} (appPath=${app.getAppPath()})`
      }
      this.emitHealth(fail)
      return fail
    }

    // Always bind a fresh free local port if the default port is occupied by any other process
    this.port = await findLocalPort()

    this.appendLog(`Launching sidecar: ${pythonBin} ${mainPy} (cwd=${sidecarDir}, portable=${portable}, port=${this.port})`)

    // Forward the system proxy only to the CLI, leaving other translation services unchanged.
    const proxy = await buildProxyAwareEnv()
    const childEnv: NodeJS.ProcessEnv = {
      PAPERSTUDIO_AGY_PROXY: proxy.HTTPS_PROXY || proxy.https_proxy || '',
      ...process.env,
      PYTHONUTF8: '1',
      PAPERSTUDIO_DATA_DIR: app.getPath('userData'),
      PAPERSTUDIO_DATA_MODE: process.env.PAPERSTUDIO_DATA_MODE || 'system',
      PAPERSTUDIO_SIDECAR_TOKEN: this.authToken
    }
    if (portable) {
      childEnv.PYTHONNOUSERSITE = '1'
      delete childEnv.PYTHONPATH
      delete childEnv.PYTHONHOME
    }

    this.proc = spawn(pythonBin, [mainPy, '--host', SIDECAR_HOST, '--port', String(this.port)], {
      cwd: sidecarDir,
      windowsHide: true,
      env: childEnv
    })

    this.proc.stdout?.on('data', (d) => this.appendLog(d.toString()))
    this.proc.stderr?.on('data', (d) => this.appendLog(d.toString()))
    this.proc.on('error', (err) => {
      this.appendLog(`Spawn error: ${err.message}`)
    })
    this.proc.on('exit', (code, signal) => {
      this.appendLog(`Sidecar exited (code=${code}, signal=${signal})`)
      this.proc = null
      this.emitHealth({
        ok: false,
        port: this.port,
        error: `Sidecar 已退出 (code=${code ?? 'unknown'})`
      })
    })

    // Poll /health for up to 15 seconds
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const h = await this.checkHealth()
      if (h.ok && h.translation_jobs_available) {
        this.emitHealth(h)
        return h
      }
      await new Promise((r) => setTimeout(r, 300))
    }

    const fail: SidecarHealth = {
      ok: false,
      port: this.port,
      error: `Sidecar 启动超时。最近日志: ${this.logs.slice(-4).join(' | ')}`
    }
    this.emitHealth(fail)
    return fail
  }

  public async checkHealth(): Promise<SidecarHealth> {
    try {
      const res = await fetch(`${this.getBaseUrl()}/health`, {
        headers: this.authHeaders(),
        signal: AbortSignal.timeout(1500)
      })
      if (!res.ok) return { ok: false, port: this.port, error: `HTTP ${res.status}` }
      const data = (await res.json()) as Record<string, unknown>
      return {
        ok: Boolean(data.ok),
        port: this.port,
        pymupdf: String(data.pymupdf || ''),
        pdf2zh_available: Boolean(data.pdf2zh_available),
        pdf2zh_bin: (data.pdf2zh_bin as string | null) ?? null,
        translation_jobs_available: data.translation_jobs_available === true
      }
    } catch (err) {
      return {
        ok: false,
        port: this.port,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  public async request<T = unknown>(
    endpoint: string,
    method: 'GET' | 'POST' = 'POST',
    body?: unknown
  ): Promise<T> {
    const h = await this.checkHealth()
    if (!h.ok || !h.translation_jobs_available) {
      const started = await this.start()
      if (!started.ok) {
        throw new Error(started.error || 'Python Sidecar 未运行')
      }
    }

    const res = await fetch(`${this.getBaseUrl()}${endpoint}`, {
      method,
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined
    })

    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      throw new Error(`Sidecar ${endpoint} failed (${res.status}): ${txt}`)
    }
    return (await res.json()) as T
  }

  public stop(): void {
    const processToStop = this.proc
    this.proc = null
    if (!processToStop || processToStop.killed || processToStop.exitCode !== null) return
    try {
      // The Windows uv launcher starts the Python server as its child.
      if (process.platform === 'win32' && processToStop.pid) {
        const result = spawnSync('taskkill.exe', ['/PID', String(processToStop.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore'
        })
        if (result.status === 0) return
      }
      processToStop.kill()
    } catch {
      // The owned process may already have exited during shutdown.
    }
  }
}

export const sidecarManager = new SidecarManager()
