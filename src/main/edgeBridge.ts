import { execFile, spawn } from 'child_process'
import { app, BrowserWindow, clipboard, nativeImage, screen, shell } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'

const GEMINI_URL = 'https://gemini.google.com/app'
const HELPER_VERSION = 'v5'

// Strictly C# 5.0 compatible (NO C# 7 `out _` discards!) so Windows .NET Framework 4.x csc.exe always compiles cleanly.
const HELPER_CS_SOURCE = `
using System;
using System.Collections.Specialized;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public static class Program {
  private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential)]
  private struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [DllImport("user32.dll")]
  private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")]
  private static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")]
  private static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")]
  private static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")]
  private static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll")]
  private static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")]
  private static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")]
  private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")]
  private static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")]
  private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

  private const int SW_MAXIMIZE = 3;
  private const int SW_RESTORE = 9;
  private const uint KEYEVENTF_KEYUP = 0x0002;
  private const byte VK_MENU = 0x12;
  private const byte VK_CONTROL = 0x11;
  private const byte VK_V = 0x56;
  private const byte VK_RETURN = 0x0D;

  private static void EnableDpiAwareness() {
    try {
      // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
      if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) {
        SetProcessDPIAware();
      }
    } catch {
      try { SetProcessDPIAware(); } catch { }
    }
  }

  private static string FormatRectLine(IntPtr h) {
    RECT r;
    int rx = 0, ry = 0, rw = 0, rh = 0;
    bool iconic = IsIconic(h);
    bool zoomed = IsZoomed(h);
    if (!iconic && GetWindowRect(h, out r)) {
      rx = r.Left;
      ry = r.Top;
      rw = r.Right - r.Left;
      rh = r.Bottom - r.Top;
    }
    return "RECT|" + rx + "|" + ry + "|" + rw + "|" + rh + "|" + (iconic ? "1" : "0") + "|" + (zoomed ? "1" : "0");
  }

  private static IntPtr FindEdgeWindow(string keyword, out string foundTitle) {
    IntPtr matched = IntPtr.Zero;
    string titleHit = "";
    string kw = (keyword ?? "").ToLowerInvariant();

    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid == 0) return true;
      string procName = "";
      try {
        procName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant();
      } catch {
        return true;
      }
      if (procName != "msedge") return true;

      StringBuilder sb = new StringBuilder(len + 1);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString();
      if (!string.IsNullOrEmpty(kw) && title.ToLowerInvariant().Contains(kw)) {
        matched = hWnd;
        titleHit = title;
        return false;
      }
      return true;
    }, IntPtr.Zero);

    foundTitle = titleHit;
    return matched;
  }

  private static bool FocusWindow(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    if (IsIconic(hWnd)) ShowWindow(hWnd, SW_RESTORE);

    IntPtr fg = GetForegroundWindow();
    uint dummyFgPid = 0;
    uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummyFgPid) : 0;
    uint curTid = GetCurrentThreadId();
    uint dummyTargetPid = 0;
    uint targetTid = GetWindowThreadProcessId(hWnd, out dummyTargetPid);

    if (fgTid != 0 && fgTid != curTid) AttachThreadInput(curTid, fgTid, true);
    if (targetTid != 0 && targetTid != curTid) AttachThreadInput(curTid, targetTid, true);

    BringWindowToTop(hWnd);
    bool ok = SetForegroundWindow(hWnd);

    if (!ok && GetForegroundWindow() != hWnd) {
      // Standard Windows foreground lock release via Alt press/release
      keybd_event(VK_MENU, 0, 0, UIntPtr.Zero);
      keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
      Thread.Sleep(25);
      BringWindowToTop(hWnd);
      ok = SetForegroundWindow(hWnd);
    }

    if (targetTid != 0 && targetTid != curTid) AttachThreadInput(curTid, targetTid, false);
    if (fgTid != 0 && fgTid != curTid) AttachThreadInput(curTid, fgTid, false);
    return ok || GetForegroundWindow() == hWnd;
  }

  private static void SendCtrlV() {
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(VK_V, 0, 0, UIntPtr.Zero);
    Thread.Sleep(40);
    keybd_event(VK_V, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  private static void SendEnter() {
    keybd_event(VK_RETURN, 0, 0, UIntPtr.Zero);
    Thread.Sleep(30);
    keybd_event(VK_RETURN, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  [STAThread]
  public static int Main(string[] args) {
    EnableDpiAwareness();
    try { Console.OutputEncoding = Encoding.UTF8; } catch { }
    if (args.Length == 0) {
      Console.WriteLine("ERR:NO_CMD");
      return 1;
    }
    string cmd = args[0].ToLowerInvariant();
    string title;

    if (cmd == "status") {
      IntPtr h = FindEdgeWindow("Gemini", out title);
      if (h != IntPtr.Zero) {
        RECT r;
        int rx = 0, ry = 0, rw = 0, rh = 0;
        bool iconic = IsIconic(h);
        bool zoomed = IsZoomed(h);
        if (!iconic && GetWindowRect(h, out r)) {
          rx = r.Left;
          ry = r.Top;
          rw = r.Right - r.Left;
          rh = r.Bottom - r.Top;
        }
        Console.WriteLine("OPEN|" + h.ToInt64() + "|" + rx + "|" + ry + "|" + rw + "|" + rh + "|" + (iconic ? "1" : "0") + "|" + (zoomed ? "1" : "0") + "|" + title);
      } else {
        Console.WriteLine("CLOSED");
      }
      return 0;
    }

    if (cmd == "focus") {
      bool doPaste = false;
      bool doEnter = false;
      for (int i = 1; i < args.Length; i++) {
        if (args[i] == "--paste") doPaste = true;
        if (args[i] == "--enter") doEnter = true;
      }
      IntPtr h = FindEdgeWindow("Gemini", out title);
      if (h == IntPtr.Zero) {
        Console.WriteLine("NOT_FOUND");
        return 0;
      }
      Console.WriteLine(FormatRectLine(h));
      bool focused = FocusWindow(h);
      Thread.Sleep(150);
      if (doPaste) {
        SendCtrlV();
        if (doEnter) {
          Thread.Sleep(240);
          SendEnter();
        }
      }
      Console.WriteLine(focused ? "FOCUSED" : "FOUND_UNFOCUSED");
      return 0;
    }

    if (cmd == "setfile") {
      if (args.Length < 2) {
        Console.WriteLine("ERR:NO_FILE");
        return 1;
      }
      string filePath = args[1];
      bool doPaste = false;
      for (int i = 2; i < args.Length; i++) {
        if (args[i] == "--paste") doPaste = true;
      }
      StringCollection sc = new StringCollection();
      sc.Add(filePath);
      Clipboard.SetFileDropList(sc);

      IntPtr h = FindEdgeWindow("Gemini", out title);
      if (h == IntPtr.Zero) {
        Console.WriteLine("NOT_FOUND");
        return 0;
      }
      Console.WriteLine(FormatRectLine(h));
      FocusWindow(h);
      Thread.Sleep(160);
      if (doPaste) {
        SendCtrlV();
        Console.WriteLine("PASTED");
      } else {
        Console.WriteLine("FOCUSED");
      }
      return 0;
    }

    if (cmd == "dock") {
      if (args.Length < 5) {
        Console.WriteLine("ERR:NO_RECT");
        return 1;
      }
      int x = int.Parse(args[1]);
      int y = int.Parse(args[2]);
      int w = int.Parse(args[3]);
      int hgt = int.Parse(args[4]);
      bool noFocus = false;
      bool maximized = false;
      for (int i = 5; i < args.Length; i++) {
        if (args[i] == "--no-focus") noFocus = true;
        if (args[i] == "--maximized") maximized = true;
      }
      IntPtr h = FindEdgeWindow("Gemini", out title);
      if (h == IntPtr.Zero) {
        Console.WriteLine("NOT_FOUND");
        return 0;
      }
      if (IsIconic(h) || IsZoomed(h)) {
        ShowWindow(h, SW_RESTORE);
        Thread.Sleep(60);
      }
      MoveWindow(h, x, y, w, hgt, true);
      if (maximized) {
        Thread.Sleep(40);
        ShowWindow(h, SW_MAXIMIZE);
      }
      if (!noFocus) FocusWindow(h);
      Console.WriteLine("DOCKED");
      return 0;
    }

    Console.WriteLine("ERR:UNKNOWN_CMD");
    return 1;
  }
}
`

function resolveEdgeBinary(): string | null {
  if (process.platform !== 'win32') return null
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].filter(Boolean)
  return candidates.find((p) => fs.existsSync(p)) || null
}

function resolveCscBinary(): string | null {
  if (process.platform !== 'win32') return null
  const winDir = process.env.WINDIR || 'C:\\Windows'
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')
  ]
  return candidates.find((p) => fs.existsSync(p)) || null
}

function execFileAsync(file: string, args: string[], timeout = 6000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { encoding: 'utf-8', windowsHide: true, timeout },
      (err, stdout, stderr) => {
        if (err) reject(new Error((stderr || stdout || err.message).trim()))
        else resolve((stdout || '').trim())
      }
    )
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

interface SavedEdgeBounds {
  x: number
  y: number
  width: number
  height: number
  maximized?: boolean
  dpiAware?: boolean
}

class EdgeBridgeManager {
  private helperExePath: string | null = null
  private compilingPromise: Promise<string | null> | null = null
  private captureRunning = false
  private suppressRecordUntil = 0

  private async ensureHelperBinary(): Promise<string | null> {
    if (process.platform !== 'win32') return null
    if (this.helperExePath && fs.existsSync(this.helperExePath)) return this.helperExePath
    if (this.compilingPromise) return this.compilingPromise

    this.compilingPromise = (async () => {
      try {
        const baseDir = path.join(app.getPath('userData'), 'edge-bridge-bin')
        fs.mkdirSync(baseDir, { recursive: true })
        const exePath = path.join(baseDir, `ps-edge-bridge-${HELPER_VERSION}.exe`)
        if (fs.existsSync(exePath)) {
          this.helperExePath = exePath
          return exePath
        }
        const csc = resolveCscBinary()
        if (!csc) return null

        const csPath = path.join(baseDir, `ps-edge-bridge-${HELPER_VERSION}.cs`)
        fs.writeFileSync(csPath, HELPER_CS_SOURCE, 'utf-8')
        await execFileAsync(
          csc,
          [
            '/nologo',
            '/optimize+',
            '/target:exe',
            '/r:System.Windows.Forms.dll',
            `/out:${exePath}`,
            csPath
          ],
          15000
        )
        this.helperExePath = exePath
        return exePath
      } catch {
        return null
      } finally {
        this.compilingPromise = null
      }
    })()

    return this.compilingPromise
  }

  private async runHelper(args: string[], timeout = 6000): Promise<string> {
    const exe = await this.ensureHelperBinary()
    if (!exe) {
      throw new Error('Windows .NET 桥接组件初始化失败（未找到 csc.exe）')
    }
    return await execFileAsync(exe, args, timeout)
  }

  private savedBoundsPath(): string {
    return path.join(app.getPath('userData'), 'edge-gemini-bounds.json')
  }

  private loadSavedBounds(): SavedEdgeBounds | null {
    try {
      const p = this.savedBoundsPath()
      if (!fs.existsSync(p)) return null
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as Partial<SavedEdgeBounds>
      if (
        parsed.dpiAware === true &&
        typeof parsed.x === 'number' &&
        typeof parsed.y === 'number' &&
        typeof parsed.width === 'number' &&
        typeof parsed.height === 'number' &&
        parsed.width >= 260 &&
        parsed.height >= 260
      ) {
        return {
          x: parsed.x,
          y: parsed.y,
          width: parsed.width,
          height: parsed.height,
          maximized: Boolean(parsed.maximized),
          dpiAware: true
        }
      }
    } catch {
      // ignore
    }
    return null
  }

  private lastSavedBoundsKey = ''
  private saveBoundsIfValid(rect: SavedEdgeBounds): void {
    if (Date.now() < this.suppressRecordUntil) return
    if (rect.width < 260 || rect.height < 260) return
    if (rect.x < -10000 || rect.y < -10000) return
    const payload: SavedEdgeBounds = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      maximized: Boolean(rect.maximized),
      dpiAware: true
    }
    const key = `${payload.x},${payload.y},${payload.width},${payload.height},${payload.maximized ? 1 : 0}`
    if (key === this.lastSavedBoundsKey) return
    this.lastSavedBoundsKey = key
    try {
      const p = this.savedBoundsPath()
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, JSON.stringify(payload, null, 2), 'utf-8')
    } catch {
      // ignore
    }
  }

  private parseAndRecordRectFromOutput(out: string): void {
    for (const rawLine of out.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line.startsWith('RECT|')) continue
      const parts = line.split('|')
      if (parts.length < 7) continue
      const x = Number(parts[1])
      const y = Number(parts[2])
      const width = Number(parts[3])
      const height = Number(parts[4])
      const iconic = parts[5] === '1'
      const maximized = parts[6] === '1'
      if (!iconic && Number.isFinite(x) && Number.isFinite(y) && width >= 260 && height >= 260) {
        this.saveBoundsIfValid({ x, y, width, height, maximized, dpiAware: true })
      }
    }
  }

  public async captureBoundsOnce(): Promise<void> {
    if (process.platform !== 'win32') return
    if (this.captureRunning || Date.now() < this.suppressRecordUntil) return
    this.captureRunning = true
    try {
      await this.getGeminiWindowStatus(true)
    } catch {
      // ignore
    } finally {
      this.captureRunning = false
    }
  }

  public async getGeminiWindowStatus(
    recordBounds = true
  ): Promise<{ edgeInstalled: boolean; windowOpen: boolean; title?: string }> {
    const edgeBin = resolveEdgeBinary()
    if (process.platform !== 'win32') {
      return { edgeInstalled: false, windowOpen: false }
    }
    try {
      const out = await this.runHelper(['status'], 4000)
      if (out.startsWith('OPEN|')) {
        const parts = out.split('|')
        if (parts.length >= 9) {
          const x = Number(parts[2])
          const y = Number(parts[3])
          const width = Number(parts[4])
          const height = Number(parts[5])
          const iconic = parts[6] === '1'
          const maximized = parts[7] === '1'
          if (recordBounds && !iconic && Number.isFinite(x) && Number.isFinite(y) && width >= 260 && height >= 260) {
            this.saveBoundsIfValid({ x, y, width, height, maximized, dpiAware: true })
          }
          return { edgeInstalled: Boolean(edgeBin), windowOpen: true, title: parts.slice(8).join('|') }
        }
        return { edgeInstalled: Boolean(edgeBin), windowOpen: true, title: parts.slice(2).join('|') }
      }
      return { edgeInstalled: Boolean(edgeBin), windowOpen: false }
    } catch {
      return { edgeInstalled: Boolean(edgeBin), windowOpen: false }
    }
  }

  public async focusExistingGeminiEdge(
    sendCtrlV = false,
    sendEnter = false
  ): Promise<{ found: boolean; focused: boolean }> {
    if (process.platform !== 'win32') return { found: false, focused: false }
    try {
      const args = ['focus']
      if (sendCtrlV) args.push('--paste')
      if (sendEnter) args.push('--enter')
      const out = await this.runHelper(args, 5000)
      if (out.includes('NOT_FOUND')) return { found: false, focused: false }
      this.parseAndRecordRectFromOutput(out)
      return { found: true, focused: out.includes('FOCUSED') }
    } catch {
      return { found: false, focused: false }
    }
  }

  public async waitForGeminiWindow(timeoutMs = 9000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      // NEVER record bounds while waiting for a freshly spawned window, or Edge's default spawn rect would overwrite the user's saved position!
      const st = await this.getGeminiWindowStatus(false)
      if (st.windowOpen) return true
      await sleep(300)
    }
    return false
  }

  public async launchEdgeGemini(appWindow = true): Promise<{ ok: boolean; reason?: string }> {
    const edgeBin = resolveEdgeBinary()
    if (edgeBin) {
      try {
        const args = appWindow ? [`--app=${GEMINI_URL}`, '--new-window'] : [GEMINI_URL]
        const child = spawn(edgeBin, args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: false
        })
        child.unref()
        return { ok: true }
      } catch (err) {
        return {
          ok: false,
          reason: `启动 Microsoft Edge 失败: ${err instanceof Error ? err.message : String(err)}`
        }
      }
    }

    await shell.openExternal(GEMINI_URL)
    return { ok: true }
  }

  public async openOrFocusGeminiEdge(
    appWindow = true,
    focusIfOpen = false
  ): Promise<{ ok: boolean; launched?: boolean; reason?: string }> {
    const st = await this.getGeminiWindowStatus(true)
    if (st.windowOpen) {
      if (focusIfOpen) {
        await this.focusExistingGeminiEdge(false, false)
      }
      return { ok: true, launched: false }
    }
    const saved = this.loadSavedBounds()
    // Prevent background tracker from overwriting saved bounds with Edge's initial spawn rect while we launch & restore!
    this.suppressRecordUntil = Date.now() + 10000
    const launched = await this.launchEdgeGemini(appWindow)
    if (launched.ok && saved) {
      const appeared = await this.waitForGeminiWindow(9000)
      if (appeared) {
        await this.dockEdgeToScreenRect(saved, !focusIfOpen)
        // Re-apply once after Edge finishes its initial layout/restore animation
        await sleep(380)
        await this.dockEdgeToScreenRect(saved, !focusIfOpen)
      }
    }
    this.suppressRecordUntil = Date.now() + 1200
    return { ok: launched.ok, launched: launched.ok, reason: launched.reason }
  }

  public async dockEdgeToScreenRect(
    rect: { x: number; y: number; width: number; height: number; maximized?: boolean },
    noFocus = false
  ): Promise<boolean> {
    try {
      const args = [
        'dock',
        String(Math.round(rect.x)),
        String(Math.round(rect.y)),
        String(Math.max(260, Math.round(rect.width))),
        String(Math.max(260, Math.round(rect.height)))
      ]
      if (noFocus) args.push('--no-focus')
      if (rect.maximized) args.push('--maximized')
      const out = await this.runHelper(args, 5000)
      return out.includes('DOCKED')
    } catch {
      return false
    }
  }

  /**
   * 自动化一键并排：左侧 64% 排布 PaperStudio，右侧 36% 自动拉起并贴边排布 Edge Gemini 窗口
   */
  public async tileSideBySide(
    mainWin: BrowserWindow | null,
    appWindow = true
  ): Promise<{ ok: boolean; launched?: boolean; reason?: string }> {
    const display =
      mainWin && !mainWin.isDestroyed()
        ? screen.getDisplayMatching(mainWin.getBounds())
        : screen.getPrimaryDisplay()
    const wa = display.workArea
    const sf = display.scaleFactor || 1

    const leftW = Math.round(wa.width * 0.64)
    const rightW = wa.width - leftW

    if (mainWin && !mainWin.isDestroyed()) {
      try {
        if (mainWin.isMaximized()) mainWin.unmaximize()
        mainWin.setBounds({ x: wa.x, y: wa.y, width: leftW, height: wa.height }, true)
      } catch {
        // ignore
      }
    }

    let launched = false
    const st = await this.getGeminiWindowStatus()
    if (!st.windowOpen) {
      const res = await this.launchEdgeGemini(appWindow)
      if (!res.ok) return res
      launched = true
      await this.waitForGeminiWindow(7000)
    }

    // Physical pixel coordinates for Win32 MoveWindow (with tiny -7px left shadow offset on Windows 10/11)
    const docked = await this.dockEdgeToScreenRect({
      x: (wa.x + leftW) * sf - 6,
      y: wa.y * sf,
      width: rightW * sf + 12,
      height: wa.height * sf + 6
    })

    return {
      ok: true,
      launched,
      reason: docked
        ? '已完成左 PaperStudio + 右 Edge Gemini 一键并排布局'
        : '已拉起 Edge Gemini（窗口可能仍在加载，稍后可再点一次对齐）'
    }
  }

  /**
   * 将 Edge Gemini 窗口精准对齐到 PaperStudio 右侧 AI 栏对应的屏幕位置
   */
  public async dockOverPane(
    mainWin: BrowserWindow | null,
    paneClientRect: { x: number; y: number; width: number; height: number },
    appWindow = true
  ): Promise<{ ok: boolean; launched?: boolean; reason?: string }> {
    if (!mainWin || mainWin.isDestroyed()) {
      return { ok: false, reason: '主窗口不可用' }
    }
    const contentBounds = mainWin.getContentBounds()
    const display = screen.getDisplayMatching(mainWin.getBounds())
    const sf = display.scaleFactor || 1

    let launched = false
    const st = await this.getGeminiWindowStatus()
    if (!st.windowOpen) {
      const res = await this.launchEdgeGemini(appWindow)
      if (!res.ok) return res
      launched = true
      await this.waitForGeminiWindow(7000)
    }

    const docked = await this.dockEdgeToScreenRect({
      x: (contentBounds.x + paneClientRect.x) * sf - 6,
      y: (contentBounds.y + paneClientRect.y) * sf,
      width: Math.max(360, paneClientRect.width) * sf + 12,
      height: Math.max(420, paneClientRect.height) * sf + 6
    })

    return {
      ok: true,
      launched,
      reason: docked ? '已将 Edge Gemini 贴合对齐到右侧栏位置' : '已拉起 Edge Gemini，加载完成后可再点对齐'
    }
  }

  public async sendAskToEdgeGemini(options: {
    prompt: string
    imageBase64?: string
    autoPaste: boolean
    autoSend: boolean
    appWindow: boolean
    mainWin?: BrowserWindow | null
  }): Promise<{
    ok: boolean
    reason?: string
    imageAttached?: boolean
    sent?: boolean
    bridgedToEdge?: boolean
    launched?: boolean
  }> {
    const { prompt, imageBase64, autoPaste, autoSend, appWindow, mainWin } = options
    const hasPrompt = Boolean(prompt && prompt.trim())
    const hasImage = Boolean(imageBase64)

    // Case 1: Image + Text with autoPaste -> paste image first, wait, then paste text!
    if (hasImage && hasPrompt && autoPaste) {
      try {
        clipboard.writeImage(nativeImage.createFromDataURL(imageBase64!))
      } catch {
        clipboard.writeText(prompt)
      }
      const step1 = await this.focusExistingGeminiEdge(true, false)
      if (!step1.found) {
        try {
          clipboard.write({ image: nativeImage.createFromDataURL(imageBase64!), text: prompt })
        } catch {
          clipboard.writeText(prompt)
        }
        const opened = await this.openOrFocusGeminiEdge(appWindow)
        return {
          ok: opened.ok,
          bridgedToEdge: true,
          launched: true,
          imageAttached: true,
          sent: false,
          reason: opened.ok
            ? '已打开 Edge Gemini 窗口并复制内容，等页面加载后按 Ctrl+V 粘贴'
            : opened.reason
        }
      }

      await sleep(450)
      clipboard.writeText(prompt)
      await this.focusExistingGeminiEdge(true, autoSend)
      return {
        ok: true,
        bridgedToEdge: true,
        launched: false,
        imageAttached: true,
        sent: autoSend
      }
    }

    // Case 2: Text only, Image only, or manual Ctrl+V mode
    if (hasImage) {
      try {
        const img = nativeImage.createFromDataURL(imageBase64!)
        if (hasPrompt) {
          clipboard.write({ image: img, text: prompt })
        } else {
          clipboard.writeImage(img)
        }
      } catch {
        if (hasPrompt) clipboard.writeText(prompt)
      }
    } else if (hasPrompt) {
      clipboard.writeText(prompt)
    }

    const res = await this.focusExistingGeminiEdge(autoPaste, autoPaste && autoSend && hasPrompt)
    if (!res.found) {
      const opened = await this.openOrFocusGeminiEdge(appWindow)
      return {
        ok: opened.ok,
        bridgedToEdge: true,
        launched: true,
        imageAttached: hasImage,
        sent: false,
        reason: opened.ok
          ? '未检测到 Edge Gemini，已为你打开窗口（内容已在剪贴板，加载后按 Ctrl+V）'
          : opened.reason
      }
    }

    return {
      ok: true,
      bridgedToEdge: true,
      launched: false,
      imageAttached: hasImage,
      sent: autoPaste && autoSend && hasPrompt
    }
  }

  public async attachFileToEdgeGemini(options: {
    filePath: string
    autoPaste: boolean
    appWindow: boolean
    mainWin?: BrowserWindow | null
  }): Promise<{ ok: boolean; method?: string; reason?: string }> {
    const { filePath, autoPaste, appWindow, mainWin } = options
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, reason: '找不到要发送的论文 PDF 文件' }
    }
    const absPath = path.resolve(filePath)
    if (process.platform !== 'win32') {
      return { ok: false, reason: 'Edge 文件剪贴板桥接目前仅支持 Windows' }
    }

    try {
      const args = ['setfile', absPath]
      if (autoPaste) args.push('--paste')
      const out = await this.runHelper(args, 6000)

      if (out.includes('NOT_FOUND')) {
        await this.openOrFocusGeminiEdge(appWindow)
        return {
          ok: true,
          method: 'edge-launched',
          reason: `已复制论文 PDF「${path.basename(absPath)}」并打开 Edge Gemini，加载后按 Ctrl+V 上传`
        }
      }

      this.parseAndRecordRectFromOutput(out)

      return {
        ok: true,
        method: out.includes('PASTED') ? 'edge-pasted' : 'edge-focused',
        reason: out.includes('PASTED')
          ? `已将论文 PDF「${path.basename(absPath)}」桥接粘贴至 Edge Gemini`
          : `已复制论文 PDF「${path.basename(absPath)}」并切至 Edge Gemini（按 Ctrl+V 上传）`
      }
    } catch (err) {
      return {
        ok: false,
        reason: `桥接 PDF 到 Edge 失败：${err instanceof Error ? err.message : String(err)}`
      }
    }
  }
}

export const edgeBridgeManager = new EdgeBridgeManager()
