import {
  app,
  BrowserWindow,
  WebContentsView,
  clipboard,
  nativeImage,
  session,
  shell,
  type Session
} from 'electron'
import fs from 'fs'
import path from 'path'
import TurndownService from 'turndown'
import {
  BrowserIdentity,
  BrowserIdentityId,
  BrowserUserAgentDataOverride,
  ResourceDownloadEvent,
  WebAiTarget,
  WebBrowserIdentityState,
  WebViewBounds
} from '@shared/types'
import {
  buildAttachFileScript,
  buildCaptureResponseScript,
  loadSiteAdapters
} from './siteAdapters'

/* ==========================================================================
 * 浏览器身份（Browser Identity）
 * --------------------------------------------------------------------------
 * 让内嵌的 WebContentsView 可以像 Chromium 扩展那样「换一个浏览器身份」。
 * 对应 zip（google-qr-sms-helper）里的三处做法，在 Electron 中的等价实现：
 *
 *   1) 网络层 UA：session.setUserAgent() + webContents.setUserAgent()
 *      ≈ declarativeNetRequest 里对 User-Agent 请求头做 set
 *   2) 客户端提示（Client Hints）：session.webRequest.onBeforeSendHeaders
 *      删除 / 改写 Sec-CH-UA、Sec-CH-UA-Mobile、Sec-CH-UA-Platform ...
 *      ≈ declarativeNetRequest 里对 Sec-CH-UA-* 的 remove
 *   3) 文档级指纹：CDP Page.addScriptToEvaluateOnNewDocument 注入
 *      navigator.userAgent / appVersion / platform / vendor /
 *      maxTouchPoints / userAgentData
 *      ≈ content_scripts 的 { run_at: "document_start", world: "MAIN" }
 *
 * 身份按 target 分别持久化（每个网页 AI 一套），默认身份就是扩展里那台 iPad Mini。
 * 身份的数据结构定义在 @shared/types（BrowserIdentity / BrowserIdentityId），
 * 主进程、preload 与设置界面共用同一份类型。
 * ========================================================================== */

const WEB_AI_TARGETS: WebAiTarget[] = ['gemini', 'deepseek', 'claude', 'chatgpt']

const CHROME_FULL_VERSION = process.versions.chrome || '120.0.0.0'
const CHROME_MAJOR_VERSION = CHROME_FULL_VERSION.split('.')[0]
const CHROME_BRANDS = [
  { brand: 'Chromium', version: CHROME_MAJOR_VERSION },
  { brand: 'Google Chrome', version: CHROME_MAJOR_VERSION },
  { brand: 'Not.A/Brand', version: '24' }
]

/** 与 zip 里 ua_spoof.js 完全一致的 iPad Mini 身份 */
const SAFARI_IPAD_UA =
  'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1'
/** 与 zip 里 background.js 后台扫码用的 iPhone 身份一致 */
const SAFARI_IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const EDGE_FULL_VERSION = `${CHROME_MAJOR_VERSION}.0.0.0`
const EDGE_BRANDS = [
  { brand: 'Microsoft Edge', version: CHROME_MAJOR_VERSION },
  { brand: 'Chromium', version: CHROME_MAJOR_VERSION },
  { brand: 'Not.A/Brand', version: '24' }
]

function desktopUaPlatformToken(): string {
  if (process.platform === 'win32') return 'Windows NT 10.0; Win64; x64'
  if (process.platform === 'darwin') return 'Macintosh; Intel Mac OS X 10_15_7'
  return 'X11; Linux x86_64'
}

function desktopClientHintPlatform(): string {
  if (process.platform === 'win32') return 'Windows'
  if (process.platform === 'darwin') return 'macOS'
  return 'Linux'
}

const CHROME_DESKTOP_UA =
  // 真实 Chrome 自 110 起 UA 是「冻结主版本」形式（Chrome/150.0.0.0），
  // 完整版本号只出现在 Sec-CH-UA-Full-Version-List 和 navigator.userAgentData 里。
  // 之前发完整版本号，是很容易被识破的伪装特征。
  `Mozilla/5.0 (${desktopUaPlatformToken()}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR_VERSION}.0.0.0 Safari/537.36`
const EDGE_DESKTOP_UA = `${CHROME_DESKTOP_UA} Edg/${EDGE_FULL_VERSION}`

function appVersionOf(userAgent: string): string {
  return userAgent.replace(/^Mozilla\//, '')
}

const DESKTOP_CLIENT_HINTS: Record<string, string> = {
  'Sec-CH-UA-Mobile': '?0',
  'Sec-CH-UA-Platform': `"${desktopClientHintPlatform()}"`,
  // 必须与页面里 getHighEntropyValues().platformVersion 一致，否则请求头和 JS 对不上
  'Sec-CH-UA-Platform-Version': '"15.0.0"',
  'Sec-CH-UA-Arch': '"x86"',
  'Sec-CH-UA-Bitness': '"64"'
}

const CHROME_CLIENT_HINTS: Record<string, string> = {
  ...DESKTOP_CLIENT_HINTS,
  'Sec-CH-UA': `"Chromium";v="${CHROME_MAJOR_VERSION}", "Google Chrome";v="${CHROME_MAJOR_VERSION}", "Not.A/Brand";v="24"`,
  'Sec-CH-UA-Full-Version-List': `"Chromium";v="${CHROME_FULL_VERSION}", "Google Chrome";v="${CHROME_FULL_VERSION}", "Not.A/Brand";v="24.0.0.0"`
}

const EDGE_CLIENT_HINTS: Record<string, string> = {
  ...DESKTOP_CLIENT_HINTS,
  'Sec-CH-UA': `"Microsoft Edge";v="${CHROME_MAJOR_VERSION}", "Chromium";v="${CHROME_MAJOR_VERSION}", "Not.A/Brand";v="24"`,
  'Sec-CH-UA-Full-Version-List': `"Microsoft Edge";v="${EDGE_FULL_VERSION}", "Chromium";v="${CHROME_FULL_VERSION}", "Not.A/Brand";v="24.0.0.0"`
}

/** 与上面 Sec-CH-UA-Full-Version-List 一一对应，供页面里的 getHighEntropyValues 使用 */
const CHROME_BRANDS_FULL = [
  { brand: 'Chromium', version: CHROME_FULL_VERSION },
  { brand: 'Google Chrome', version: CHROME_FULL_VERSION },
  { brand: 'Not.A/Brand', version: '24.0.0.0' }
]
const EDGE_BRANDS_FULL = [
  { brand: 'Microsoft Edge', version: EDGE_FULL_VERSION },
  { brand: 'Chromium', version: CHROME_FULL_VERSION },
  { brand: 'Not.A/Brand', version: '24.0.0.0' }
]

const HIGH_ENTROPY_DESKTOP = {
  architecture: 'x86',
  bitness: '64',
  model: '',
  platformVersion: '15.0.0',
  wow64: false,
  formFactors: ['Desktop']
}

/**
 * zip 里 ua_spoof.js 换上的就是这台确切的设备：
 * iPad Mini · Safari 16.6（UA / appVersion / platform / vendor /
 * maxTouchPoints 全部照抄扩展，userAgentData 设为 undefined，并删光 Sec-CH-UA-*）。
 * 它现在是所有网页 AI 的默认身份。
 */
const IPAD_MINI_IDENTITY: BrowserIdentity = {
  id: 'ipad-safari',
  label: 'iPad Mini · Safari 16.6',
  userAgent: SAFARI_IPAD_UA,
  appVersion: appVersionOf(SAFARI_IPAD_UA),
  platform: 'iPad',
  vendor: 'Apple Computer, Inc.',
  maxTouchPoints: 5,
  hideUserAgentData: true,
  clientHints: 'strip'
}

/** 关掉伪装，回到本机 Electron 原样 */
const NO_SPOOF_IDENTITY: BrowserIdentity = {
  id: 'default',
  label: '本机原样（不伪装）',
  userAgent: null,
  clientHints: 'keep'
}

/** 新默认：不再是「跟随本机」，而是直接就是那台 iPad Mini */
export const DEFAULT_IDENTITY_ID: BrowserIdentityId = 'ipad-safari'

export const BROWSER_IDENTITIES: BrowserIdentity[] = [
  IPAD_MINI_IDENTITY,
  {
    id: 'iphone-safari',
    label: 'iPhone · Safari 17.5',
    userAgent: SAFARI_IPHONE_UA,
    appVersion: appVersionOf(SAFARI_IPHONE_UA),
    platform: 'iPhone',
    vendor: 'Apple Computer, Inc.',
    maxTouchPoints: 5,
    hideUserAgentData: true,
    clientHints: 'strip'
  },
  {
    id: 'chrome-desktop',
    // 说明：Electron 无法修改 Chromium 的 UA-CH 品牌元数据（线上真实发送的是
    // "Not;A=Brand";v="8", "Chromium";v="150"），所以**不要**在请求头或 JS 里
    // 伪造成 "Google Chrome"：那样 UA、网络 hint、navigator.userAgentData 三者
    // 互相矛盾，反而会被 BotGuard 判定为伪造环境。
    // 这里只把 UA 改成 Chromium 真实的冻结格式（Chrome/150.0.0.0），其余全部沿用内核原值。
    label: '电脑 · Chromium（与内核一致）',
    userAgent: CHROME_DESKTOP_UA,
    appVersion: appVersionOf(CHROME_DESKTOP_UA),
    clientHints: 'keep'
  },
  NO_SPOOF_IDENTITY
]

export function listBrowserIdentities(): BrowserIdentity[] {
  return BROWSER_IDENTITIES.map((identity) => ({ ...identity }))
}

export function findBrowserIdentity(identityId: string): BrowserIdentity | undefined {
  return BROWSER_IDENTITIES.find((identity) => identity.id === identityId)
}

/**
 * 登录类域名一律还原成 Electron 本机 UA（不伪装）。
 * 实测（Electron 43 + 真实 Chrome/Edge UA）：
 *   - 伪装成 Chrome / Edge → Google 直接落到 /v3/signin/rejected（无法登录）
 *   - 伪装成 iPad Safari → 弹 reCAPTCHA
 *   - Electron 原样 UA → 正常进入登录流程（如「找不到此账号」）
 * Google 会做客户端完整性校验，UA 伪装骗不过；但 cookie 不绑定 UA，
 * 所以「登录用原样、聊天页用伪装」是可行的组合。
 */
export const LOGIN_HOSTS: string[] = [
  'accounts.google.com',
  'accounts.youtube.com',
  'login.microsoftonline.com'
]

function isLoginHost(rawUrl?: string): boolean {
  // 设 PAPERSTUDIO_LOGIN_NATIVE_UA=0 可关闭「登录页还原原样 UA」，
  // 让登录与聊天使用同一个身份（避免同一会话里 UA 前后不一致）。
  if (process.env.PAPERSTUDIO_LOGIN_NATIVE_UA === '0') return false
  if (!rawUrl) return false
  let host = ''
  try {
    host = new URL(rawUrl).hostname.toLowerCase()
  } catch {
    return false
  }
  return LOGIN_HOSTS.some((candidate) => host === candidate || host.endsWith(`.${candidate}`))
}

interface IdentityPayload {
  id: string
  overrides: Record<string, string | number>
  /** none = 保留本机形态；hide = Safari（无 userAgentData / window.chrome）；fake = 伪造 Chrome 系 userAgentData */
  mode: 'none' | 'hide' | 'fake'
  userAgentData?: BrowserUserAgentDataOverride
  /** true = 让页面以为这个浏览器不支持通行密钥（WebAuthn） */
  hideWebAuthn: boolean
}

function identityPayload(identity: BrowserIdentity): IdentityPayload {
  const overrides: Record<string, string | number> = {}
  if (identity.userAgent) overrides.userAgent = identity.userAgent
  if (identity.appVersion) overrides.appVersion = identity.appVersion
  if (identity.platform) overrides.platform = identity.platform
  if (identity.vendor) overrides.vendor = identity.vendor
  if (typeof identity.maxTouchPoints === 'number') {
    overrides.maxTouchPoints = identity.maxTouchPoints
  }
  const mode: IdentityPayload['mode'] = identity.hideUserAgentData
    ? 'hide'
    : identity.userAgentData
      ? 'fake'
      : 'none'
  return {
    id: identity.id,
    overrides,
    mode,
    userAgentData: identity.userAgentData,
    // 只要是伪装身份，就一并让页面看不到 WebAuthn：
    // Google 看到「iPad Safari」会发起跨设备通行密钥，Electron 里必然失败并弹出
    // Windows 安全中心（iPhone/iPad/Android 设备 / 安全密钥），登录走不下去。
    // 只有 Safari 身份才隐藏 WebAuthn：真 Chrome/Edge 是有通行密钥的，
    // 把 Chrome 的身份却删掉 PublicKeyCredential/credentials，本身就是一处明显矛盾。
    hideWebAuthn: identity.hideWebAuthn ?? Boolean(identity.hideUserAgentData)
  }
}

function payloadObject(payload: IdentityPayload): {
  i: string
  o: Record<string, string | number>
  m: IdentityPayload['mode']
  d: BrowserUserAgentDataOverride | null
  w: boolean
} {
  return {
    i: payload.id,
    o: payload.overrides,
    m: payload.mode,
    d: payload.userAgentData || null,
    w: payload.hideWebAuthn
  }
}

/**
 * 生成 document_start 阶段注入的 navigator 伪装脚本。
 * 与 zip 的 ua_spoof.js 对齐：只改 navigator 上的只读属性，
 * 不碰 window.innerWidth / innerHeight，避免触发页面布局重绘。
 */
export function buildIdentityScript(identity: BrowserIdentity): string {
  if (!identity.userAgent) return ''
  const nativeUserAgent = app.userAgentFallback

  const lines: string[] = [
    '(function () {',
    '  try {',
    `    var chosen = ${JSON.stringify(payloadObject(identityPayload(identity)))};`,
    '    var nav = window.navigator;',
    '    var define = function (name, value) {',
    '      try {',
    '        Object.defineProperty(nav, name, { get: function () { return value; }, configurable: true });',
    '      } catch (e) {}',
    '    };',
    // 登录页：只把 UA 还原成本机 Electron 原样，其余一概不动
    // （实测伪装 Chrome/Edge 会被 Google 直接 rejected，原样 UA 才是能登录的形态）
    `    var loginHosts = ${JSON.stringify(LOGIN_HOSTS)};`,
    "    var hostName = String(location.hostname || '').toLowerCase();",
    '    var onLoginHost = false;',
    '    for (var li = 0; li < loginHosts.length; li++) {',
    '      var loginCandidate = loginHosts[li];',
    "      if (hostName === loginCandidate || hostName.slice(-(loginCandidate.length + 1)) === '.' + loginCandidate) {",
    '        onLoginHost = true;',
    '        break;',
    '      }',
    '    }',
    '    if (onLoginHost) {',
    `      define('userAgent', ${JSON.stringify(nativeUserAgent)});`,
    ...(process.env.PAPERSTUDIO_IDENTITY_DEBUG
      ? ["      define('__psIdentity', 'native');"]
      : []),
    '      return;',
    '    }',
    '    var overrides = chosen.o;',
    '    for (var key in overrides) {',
    '      if (Object.prototype.hasOwnProperty.call(overrides, key)) define(key, overrides[key]);',
    '    }'
  ]

  if (process.env.PAPERSTUDIO_IDENTITY_DEBUG) {
    lines.push("    define('__psIdentity', chosen.i);")
  }

  if (identity.hideWebAuthn ?? Boolean(identity.hideUserAgentData)) {
    // 取消通行密钥支持：真实的「没有 WebAuthn 的浏览器」本来就没有这些对象。
    // 这样 Google 登录页不会发起 WebAuthn，也就不会弹 Windows 系统弹窗。
    lines.push(
      '    try { delete window.PublicKeyCredential; } catch (e) {}',
      '    try { delete window.CredentialsContainer; } catch (e) {}',
      '    try { delete navigator.credentials; } catch (e) {}',
      '    try {',
      '      var navProtoForWebAuthn = Object.getPrototypeOf(nav);',
      "      if (navProtoForWebAuthn && Object.prototype.hasOwnProperty.call(navProtoForWebAuthn, 'credentials')) {",
      '        try { delete navProtoForWebAuthn.credentials; } catch (e1) {}',
      '      }',
      '    } catch (e) {}'
    )
  }

  lines.push(
    "    if (chosen.m === 'hide') {",
    // Safari 形态：这个属性在真实 Safari 里根本不存在。所以不能定义成「值是 undefined」，
    // 那会让 'userAgentData' in navigator 仍然为 true —— 先把实例/原型上的都删掉。
    '      try { delete nav.userAgentData; } catch (e) {}',
    '      try {',
    '        var navProto = Object.getPrototypeOf(nav);',
    "        if (navProto && Object.prototype.hasOwnProperty.call(navProto, 'userAgentData')) {",
    '          try {',
    '            delete navProto.userAgentData;',
    '          } catch (e1) {',
    "            try { Object.defineProperty(navProto, 'userAgentData', { get: function () { return undefined; }, configurable: true }); } catch (e2) {}",
    '          }',
    '        }',
    '      } catch (e) {}',
    // 真实 Safari 没有 window.chrome；Electron 里有，是更明显的破绽
    '      try { delete window.chrome; } catch (e) {}',
    "    } else if (chosen.m === 'fake' && chosen.d) {",
    '      try {',
    '        var uad = chosen.d;',
    '        var brands = uad.brands || [];',
    '        var fullList = uad.fullVersionList || brands;',
    '        var hev = {',
    '          architecture: uad.architecture || "x86",',
    '          bitness: uad.bitness || "64",',
    '          brands: brands,',
    '          fullVersionList: fullList,',
    '          mobile: !!uad.mobile,',
    '          model: uad.model || "",',
    '          platform: uad.platform,',
    '          platformVersion: uad.platformVersion || "15.0.0",',
    '          uaFullVersion: uad.uaFullVersion || "",',
    '          wow64: !!uad.wow64,',
    '          formFactors: uad.formFactors || ["Desktop"]',
    '        };',
    '        var fakeUad = {',
    '          brands: brands,',
    '          mobile: !!uad.mobile,',
    '          platform: uad.platform,',
    // 关键：getHighEntropyValues 必须和 Sec-CH-UA-Full-Version-List / Platform-Version 等请求头一致，
    // 只返回 brands/mobile/platform 会让「页面看到的」和「请求头里发的」对不上，被 BotGuard 判为伪造环境。
    '          getHighEntropyValues: function (hints) {',
    '            var out = { brands: brands, mobile: !!uad.mobile, platform: uad.platform };',
    '            var keys = hints || [];',
    '            for (var i = 0; i < keys.length; i++) {',
    '              var hiKey = keys[i];',
    '              if (Object.prototype.hasOwnProperty.call(hev, hiKey)) out[hiKey] = hev[hiKey];',
    '            }',
    '            return Promise.resolve(out);',
    '          },',
    '          toJSON: function () { return { brands: brands, mobile: !!uad.mobile, platform: uad.platform }; }',
    '        };',
    "        define('userAgentData', fakeUad);",
    '      } catch (e) {}',
    '    }'
  )

  lines.push('  } catch (e) {}', '})();')
  return lines.join('\n')
}

class WebViewManager {
  private mainWin: BrowserWindow | null = null
  private hostWin: BrowserWindow | null = null
  private views = new Map<WebAiTarget, WebContentsView>()
  private activeTarget: WebAiTarget | null = null
  private downloadCb: ((ev: ResourceDownloadEvent) => void) | null = null
  private hookedPartitions = new Set<string>()
  private turndown: TurndownService

  /** 身份持久化：每个 target 一个身份 id */
  private identityByTarget: Partial<Record<WebAiTarget, BrowserIdentityId>> = {}
  private identityStateLoaded = false
  private identityStatePath: string | null = null
  /** 当前每个 partition 实际生效的身份（请求头回调会实时读取它） */
  private readonly partitionIdentity = new Map<string, BrowserIdentity>()
  private readonly identityHeaderPartitions = new Set<string>()
  /** 网络诊断（排查 Google「聊一句就失败」）：只记录关键请求 */
  private readonly netDiagPartitions = new Set<string>()
  private readonly requestUserAgent = new Map<number, string>()
  private readonly pendingBodies = new Map<string, string>()
  private netLogInitialized = false
  /** webContents.id -> CDP 注入脚本的 identifier，切换身份时用于移除旧脚本 */
  private readonly identityScriptIds = new Map<number, string>()

  constructor() {
    this.turndown = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-'
    })
    this.turndown.addRule('katex', {
      filter: (node) => {
        return node.nodeName === 'SPAN' && (node as HTMLElement).classList?.contains('katex')
      },
      replacement: (_content, node) => {
        const el = node as HTMLElement
        const ann = el.querySelector?.('annotation[encoding="application/x-tex"]')
        if (ann && ann.textContent) {
          const isDisplay = el.closest?.('.katex-display') !== null
          return isDisplay ? `\n$$\n${ann.textContent.trim()}\n$$\n` : `$${ann.textContent.trim()}$`
        }
        return el.textContent || ''
      }
    })
  }

  public attachWindow(win: BrowserWindow): void {
    this.mainWin = win
    this.hostWin = win
  }

  public onDownloadProgress(cb: (ev: ResourceDownloadEvent) => void): void {
    this.downloadCb = cb
  }

  /* ------------------------------------------------------------------ *
   * 浏览器身份：对外接口
   * ------------------------------------------------------------------ */

  /** 列出所有可选身份（供设置界面渲染下拉框） */
  public listIdentities(): BrowserIdentity[] {
    return listBrowserIdentities()
  }

  /** 当前 target 使用的身份 id */
  public getBrowserIdentity(target: WebAiTarget): BrowserIdentityId {
    this.ensureIdentityStateLoaded()
    const stored = this.identityByTarget[target]
    return findBrowserIdentity(stored || '') ? (stored as BrowserIdentityId) : DEFAULT_IDENTITY_ID
  }

  /** 当前 target 的身份详情（含 UA 字符串，便于界面预览） */
  public getBrowserIdentityInfo(target: WebAiTarget): BrowserIdentity {
    this.ensureIdentityStateLoaded()
    return { ...this.resolveIdentity(this.getBrowserIdentity(target)) }
  }

  /** 一次性取齐身份面板需要的全部数据（身份列表 + 各网页当前选择 + 默认值） */
  public getIdentityState(): WebBrowserIdentityState {
    this.ensureIdentityStateLoaded()
    const targets = {} as Record<WebAiTarget, BrowserIdentityId>
    for (const target of WEB_AI_TARGETS) {
      targets[target] = this.getBrowserIdentity(target)
    }
    return {
      identities: listBrowserIdentities(),
      defaultIdentityId: DEFAULT_IDENTITY_ID,
      targets
    }
  }

  /**
   * 切换某个网页 AI 的浏览器身份：改会话 UA、改请求头、重装文档级伪装，然后重载。
   * 已创建的视图立即生效；未创建的视图在首次打开时自动应用。
   */
  public async setBrowserIdentity(
    target: WebAiTarget,
    identityId: BrowserIdentityId | string,
    options: { reload?: boolean } = {}
  ): Promise<{ ok: boolean; identityId?: BrowserIdentityId; changed?: boolean; reason?: string }> {
    const identity = findBrowserIdentity(String(identityId))
    if (!identity) {
      return { ok: false, reason: `未知的浏览器身份：${identityId}` }
    }

    this.ensureIdentityStateLoaded()
    const previous = this.getBrowserIdentity(target)
    const changed = previous !== identity.id
    if (this.identityByTarget[target] !== identity.id) {
      this.identityByTarget[target] = identity.id
      this.saveIdentityState()
    }

    const partitionKey = `persist:paperstudio-${target}`
    const view = this.views.get(target)

    if (view && !view.webContents.isDestroyed()) {
      this.applyIdentityToView(target, view, partitionKey)
      await this.installIdentityScriptBounded(view, identity)
      if (options.reload !== false) {
        try {
          view.webContents.reload()
        } catch {
          // ignore
        }
      }
    } else {
      // 视图还没创建：先把会话层与请求头准备好，ensureView 时再接上 document_start 脚本
      this.applyIdentityToSession(partitionKey, identity)
    }

    return { ok: true, identityId: identity.id, changed }
  }

  /** 一次性把某个身份应用到全部网页 AI，返回实际生效的 target 列表 */
  public async setBrowserIdentityForAll(
    identityId: BrowserIdentityId | string
  ): Promise<{ ok: boolean; identityId?: BrowserIdentityId; targets?: WebAiTarget[]; reason?: string }> {
    const identity = findBrowserIdentity(String(identityId))
    if (!identity) {
      return { ok: false, reason: `未知的浏览器身份：${identityId}` }
    }
    const done: WebAiTarget[] = []
    for (const target of WEB_AI_TARGETS) {
      const res = await this.setBrowserIdentity(target, identity.id)
      if (res.ok) done.push(target)
    }
    return { ok: done.length > 0, identityId: identity.id, targets: done }
  }

  public reattachToWindow(targetWin: BrowserWindow): void {
    if (!targetWin || targetWin.isDestroyed()) return
    if (this.hostWin && this.hostWin.id === targetWin.id) return
    for (const view of this.views.values()) {
      try {
        if (this.hostWin && !this.hostWin.isDestroyed()) {
          this.hostWin.contentView.removeChildView(view)
        }
      } catch {
        // ignore
      }
      try {
        view.setVisible(false)
        view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
        targetWin.contentView.addChildView(view)
      } catch {
        // ignore
      }
    }
    this.hostWin = targetWin
  }

  /* ------------------------------------------------------------------ *
   * 浏览器身份：内部实现
   * ------------------------------------------------------------------ */

  private resolveIdentity(identityId: BrowserIdentityId): BrowserIdentity {
    return findBrowserIdentity(identityId) || IPAD_MINI_IDENTITY
  }

  private identityStateFile(): string {
    if (!this.identityStatePath) {
      this.identityStatePath = path.join(app.getPath('userData'), 'browser-identity.json')
    }
    return this.identityStatePath
  }

  private ensureIdentityStateLoaded(): void {
    if (this.identityStateLoaded) return
    this.identityStateLoaded = true
    try {
      const raw = fs.readFileSync(this.identityStateFile(), 'utf8')
      const parsed = JSON.parse(raw) as unknown
      if (!parsed || typeof parsed !== 'object') return
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (!WEB_AI_TARGETS.includes(key as WebAiTarget)) continue
        if (typeof value !== 'string') continue
        if (!findBrowserIdentity(value)) continue
        this.identityByTarget[key as WebAiTarget] = value as BrowserIdentityId
      }
    } catch {
      // 首次运行没有配置文件，正常
    }
  }

  private saveIdentityState(): void {
    try {
      const file = this.identityStateFile()
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify(this.identityByTarget, null, 2), 'utf8')
    } catch {
      // 写不进去就只在内存里生效，不阻塞主流程
    }
  }

  /** 会话层：UA + 请求头规则（等价于扩展里的两条 declarativeNetRequest 动态规则） */
  private applyIdentityToSession(partitionKey: string, identity: BrowserIdentity): void {
    const ses = session.fromPartition(partitionKey)
    this.partitionIdentity.set(partitionKey, identity)
    try {
      ses.setUserAgent(identity.userAgent ?? app.userAgentFallback)
    } catch {
      // ignore
    }
    this.ensureIdentityRequestHeaders(partitionKey, ses)
    this.ensureNetworkDiagnostics(partitionKey, ses)
  }

  /** 会话层 + 该视图自己的 UA，返回实际生效的身份 */
  private applyIdentityToView(
    target: WebAiTarget,
    view: WebContentsView,
    partitionKey: string
  ): BrowserIdentity {
    const identity = this.resolveIdentity(this.getBrowserIdentity(target))
    this.applyIdentityToSession(partitionKey, identity)
    try {
      view.webContents.setUserAgent(identity.userAgent ?? app.userAgentFallback)
    } catch {
      // ignore
    }
    return identity
  }

  /**
   * 网络诊断：把 Google 关键请求（StreamGenerate / RotateCookies / batchexecute …）
   * 的状态码、Set-Cookie 名单写进 userData/webview-net.log。
   * 用来判断「聊一句就失败」到底是 StreamGenerate 被拒，还是 Cookie 轮换失败。
   */
  private ensureNetworkDiagnostics(partitionKey: string, ses: Session): void {
    // 诊断默认关闭：设置 PAPERSTUDIO_NET_LOG=1 才启用，避免常开拖累/干扰真实网页
    if (process.env.PAPERSTUDIO_NET_LOG !== '1') return
    if (this.netDiagPartitions.has(partitionKey)) return
    this.netDiagPartitions.add(partitionKey)

    const shortUrl = (raw: string): string => {
      try {
        const url = new URL(raw)
        return `${url.hostname}${url.pathname}`.slice(0, 110)
      } catch {
        return raw.slice(0, 110)
      }
    }
    const uaMarker = (requestId: number): string => {
      const ua = this.requestUserAgent.get(requestId)
      if (!ua) return 'native'
      if (/iPad|iPhone/.test(ua)) return 'ios'
      if (/Edg\//.test(ua)) return 'edge'
      if (/Chrome\//.test(ua)) return 'chrome'
      return 'other'
    }

    ses.webRequest.onCompleted((details) => {
      const pipeline = WebViewManager.isPipelineUrl(details.url)
      const geminiHost = /gemini\.google\.com|clients6\.google\.com/.test(details.url)
      const google = /(^|\.)google\.com|gstatic\.com/.test(shortUrl(details.url))
      // gemini 相关请求全量记录（含 200），其余只记录 4xx/5xx
      if (!geminiHost && !(google && details.statusCode >= 400)) return
      this.appendNetLog(
        `[net ${partitionKey}] ${details.statusCode} ${details.method} ${shortUrl(details.url)}` +
          `${details.fromCache ? ' (cache)' : ''} ua=${uaMarker(details.id)}${pipeline ? ' PIPELINE' : ''}`
      )
      this.requestUserAgent.delete(details.id)
    })

    ses.webRequest.onErrorOccurred((details) => {
      if (!WebViewManager.isPipelineUrl(details.url) && !/google\.com/.test(details.url)) return
      this.appendNetLog(
        `[err ${partitionKey}] ${details.method} ${shortUrl(details.url)} -> ${details.error} ua=${uaMarker(details.id)}`
      )
      this.requestUserAgent.delete(details.id)
    })

    ses.webRequest.onHeadersReceived((details, callback) => {
      if (!/google\.com/.test(details.url)) {
        callback({})
        return
      }
      const headers = details.responseHeaders || {}
      const cookieNames: string[] = []
      for (const [name, value] of Object.entries(headers)) {
        if (name.toLowerCase() !== 'set-cookie') continue
        const list = Array.isArray(value) ? value : [String(value)]
        for (const item of list) cookieNames.push(String(item).split('=')[0])
      }
      if (cookieNames.length > 0 || WebViewManager.isPipelineUrl(details.url)) {
        this.appendNetLog(
          `[resp ${partitionKey}] ${details.statusCode} ${shortUrl(details.url)} set-cookie=${
            cookieNames.join(',') || 'none'
          }`
        )
      }
      callback({})
    })
  }

  /**
   * 抓 Gemini 聊天请求的响应体（CDP Network.getResponseBody）。
   * 用于区分「Google 在响应体里返回风控/被拒」和「模型本身拒答」。
   */
  private async enableChatBodyCapture(view: WebContentsView): Promise<void> {
    if (process.env.PAPERSTUDIO_NET_LOG !== '1') return
    const wc = view.webContents
    if (wc.isDestroyed()) return
    const debuggerApi = wc.debugger
    try {
      if (!debuggerApi.isAttached()) return
      await debuggerApi.sendCommand('Network.enable')
      debuggerApi.on('message', (_event, method, params) => {
        const payload = params as {
          requestId?: string
          request?: { url?: string; postData?: string }
          response?: { url?: string }
          errorText?: string
        }
        if (method === 'Network.requestWillBeSent') {
          const url = String(payload?.request?.url || '')
          if (!/batchexecute|StreamGenerate/i.test(url)) return
          const rpc = /rpcids=([^&]+)/.exec(url)?.[1] || '-'
          const postLen = String(payload?.request?.postData || '').length
          if (payload.requestId) this.pendingBodies.set(payload.requestId, url)
          this.appendNetLog(`[chat-req] rpcid=${rpc} post=${postLen}B ${url.slice(0, 70)}`)
          return
        }
        if (method === 'Network.loadingFailed') {
          const requestId = payload?.requestId
          const failedUrl = requestId ? this.pendingBodies.get(requestId) : ''
          if (requestId) this.pendingBodies.delete(requestId)
          this.appendNetLog(
            `[chat-fail] ${String(failedUrl || '').slice(0, 70)} -> ${String(payload?.errorText)}`
          )
          return
        }
        if (method === 'Network.responseReceived') {
          const url = String(payload?.response?.url || '')
          if (!/batchexecute|StreamGenerate|GenerateContent/i.test(url)) return
          if (!payload.requestId) return
          this.pendingBodies.set(payload.requestId, url)
          return
        }
        if (method === 'Network.loadingFinished') {
          const requestId = payload?.requestId
          if (!requestId) return
          const url = this.pendingBodies.get(requestId)
          if (!url) return
          this.pendingBodies.delete(requestId)
          void debuggerApi
            .sendCommand('Network.getResponseBody', { requestId })
            .then((result: { body?: string; base64Encoded?: boolean }) => {
              if (!result || result.base64Encoded || typeof result.body !== 'string') return
              const snippet = result.body.replace(/\s+/g, ' ').slice(0, 700)
              this.appendNetLog(`[body ${url.slice(0, 80)}] ${snippet}`)
            })
            .catch(() => undefined)
        }
      })
    } catch (err) {
      if (process.env.PAPERSTUDIO_IDENTITY_DEBUG) {
        console.warn('[identity] Network.enable 失败', err)
      }
    }
  }

  private static isPipelineUrl(url: string): boolean {
    return /StreamGenerate|RotateCookies|batchexecute|GenerateContent|ListRecent|hubs|lamda/i.test(url)
  }

  private rememberRequestUserAgent(requestId: number, userAgent: string): void {
    if (this.requestUserAgent.size > 500) this.requestUserAgent.clear()
    this.requestUserAgent.set(requestId, userAgent)
  }

  private netLogPath(): string {
    return path.join(app.getPath('userData'), 'webview-net.log')
  }

  private appendNetLog(line: string): void {
    try {
      if (!this.netLogInitialized) {
        this.netLogInitialized = true
        fs.writeFileSync(this.netLogPath(), `# webview net log ${new Date().toISOString()}\n`, 'utf8')
      }
      fs.appendFileSync(this.netLogPath(), `${new Date().toISOString()} ${line}\n`, 'utf8')
    } catch {
      // ignore
    }
  }

  /**
   * 每个会话只注册一次请求头监听；回调里实时读 partitionIdentity，
   * 所以之后换身份不需要重新注册。
   */
  private ensureIdentityRequestHeaders(partitionKey: string, ses: Session): void {
    if (this.identityHeaderPartitions.has(partitionKey)) return
    this.identityHeaderPartitions.add(partitionKey)

    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      const base = this.partitionIdentity.get(partitionKey)
      const headers: Record<string, string> = { ...(details.requestHeaders || {}) }

      if (!base) {
        callback({ requestHeaders: headers })
        return
      }

      // 登录域名：还原成本机 Electron UA（伪装 Chrome/Edge 会被 Google 直接 rejected）
      if (isLoginHost(details.url)) {
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() === 'user-agent') delete headers[key]
        }
        headers['User-Agent'] = app.userAgentFallback
        this.rememberRequestUserAgent(details.id, headers['User-Agent'])
        callback({ requestHeaders: headers })
        return
      }

      const identity = base
      const userAgent = identity.userAgent

      if (!userAgent) {
        callback({ requestHeaders: headers })
        return
      }

      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'user-agent') delete headers[key]
      }
      headers['User-Agent'] = userAgent
      this.rememberRequestUserAgent(details.id, userAgent)

      if (identity.clientHints === 'strip') {
        // Safari / iOS 不发送任何客户端提示
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase()
          if (lower === 'sec-ch-ua' || lower.startsWith('sec-ch-ua-')) delete headers[key]
        }
      } else if (identity.clientHintOverrides) {
        for (const [name, value] of Object.entries(identity.clientHintOverrides)) {
          for (const key of Object.keys(headers)) {
            if (key.toLowerCase() === name.toLowerCase()) delete headers[key]
          }
          headers[name] = value
        }
      }

      callback({ requestHeaders: headers })
    })
  }

  /**
   * 在 document_start 之前注入 navigator 伪装。
   * CDP 不可用（例如 DevTools 已占用调试协议）时自动退化为 dom-ready 注入。
   */
  private async installIdentityScript(
    view: WebContentsView,
    identity: BrowserIdentity
  ): Promise<void> {
    const wc = view.webContents
    if (wc.isDestroyed()) return
    const wcId = wc.id
    const debuggerApi = wc.debugger

    const previous = this.identityScriptIds.get(wcId)
    if (previous) {
      this.identityScriptIds.delete(wcId)
      if (debuggerApi.isAttached()) {
        try {
          await debuggerApi.sendCommand('Page.removeScriptToEvaluateOnNewDocument', {
            identifier: previous
          })
        } catch {
          // ignore
        }
      }
    }

    const debug = Boolean(process.env.PAPERSTUDIO_IDENTITY_DEBUG)
    const source = buildIdentityScript(identity)
    if (!source) return

    try {
      if (!debuggerApi.isAttached()) debuggerApi.attach('1.3')
      // 注意：必须先 Page.enable，否则 addScriptToEvaluateOnNewDocument 注册后不会生效；
      // 而 Page.enable 在页面还没有渲染进程时会一直挂起，所以调用方需先加载 about:blank。
      await debuggerApi.sendCommand('Page.enable')
      const result = (await debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source
      })) as { identifier?: string } | undefined
      if (result && typeof result.identifier === 'string') {
        this.identityScriptIds.set(wcId, result.identifier)
        if (debug) console.warn('[identity] CDP 脚本已注册', identity.id, result.identifier)
      } else if (debug) {
        console.warn('[identity] CDP 未返回 identifier', identity.id, JSON.stringify(result))
      }
    } catch (err) {
      // DevTools 占用 / 协议版本不支持：交给 dom-ready 兜底
      if (debug) console.warn('[identity] CDP 注册失败', identity.id, err)
    }

    // 当前已经加载出来的文档补一次（新文档由 CDP 在页面脚本执行前注入）
    try {
      const current = wc.getURL()
      if (current && current !== 'about:blank') {
        await wc.executeJavaScript(source, true)
      }
    } catch {
      // ignore
    }
  }

  /**
   * 给 CDP 安装过程加超时保护：调试器偶尔会在首屏导航前挂住，
   * 绝不能因此拖住 loadURL —— 超时后启动流程继续，由 dom-ready 兜底注入。
   */
  private async installIdentityScriptBounded(
    view: WebContentsView,
    identity: BrowserIdentity,
    timeoutMs = 1500
  ): Promise<void> {
    await Promise.race([
      this.installIdentityScript(view, identity).catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
    ])
  }

  private ensureView(target: WebAiTarget): WebContentsView {
    const existing = this.views.get(target)
    if (existing) return existing
    const host = this.hostWin && !this.hostWin.isDestroyed() ? this.hostWin : this.mainWin
    if (!host) throw new Error('Main window not attached to WebViewManager')

    const adapters = loadSiteAdapters()
    const cfg = adapters[target]
    const partitionKey = `persist:paperstudio-${target}`

    const view = new WebContentsView({
      webPreferences: {
        partition: partitionKey,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true
      }
    })

    // 先应用浏览器身份（会话 UA + 请求头 + 该视图 UA），再做任何加载
    const identity = this.applyIdentityToView(target, view, partitionKey)

    // 诊断：页面控制台报错 + 加载失败（仅 PAPERSTUDIO_NET_LOG=1 时启用）
    if (target === 'gemini' && process.env.PAPERSTUDIO_NET_LOG === '1') {
      view.webContents.on('console-message', (_event, level, message) => {
        if (level < 2) return
        this.appendNetLog(`[console gemini] ${String(message).slice(0, 300)}`)
      })
      view.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
        this.appendNetLog(
          `[fail-load gemini] ${errorCode} ${errorDescription} ${String(validatedURL).slice(0, 110)}`
        )
      })
    }

    // 兜底：调试协议被占用时，在每个文档 dom-ready 处补一次 navigator 伪装
    view.webContents.on('dom-ready', () => {
      const wc = view.webContents
      if (wc.isDestroyed()) return
      // 记录页面侧环境，便于核对 UA / Client Hints / 自动化特征是否一致（仅诊断开启时）
      if (target === 'gemini' && process.env.PAPERSTUDIO_NET_LOG === '1') {
        void wc
          .executeJavaScript(
            `(() => ({
              ua: navigator.userAgent,
              webdriver: navigator.webdriver,
              brands: navigator.userAgentData
                ? navigator.userAgentData.brands.map((b) => b.brand + ':' + b.version).join('|')
                : 'none',
              platform: navigator.platform,
              cookieEnabled: navigator.cookieEnabled,
              href: location.href
            }))()`,
            true
          )
          .then((info: Record<string, unknown>) => {
            this.appendNetLog(
              `[page gemini] ua=${String(info?.ua)} webdriver=${String(info?.webdriver)} brands=${String(
                info?.brands
              )} platform=${String(info?.platform)} cookies=${String(info?.cookieEnabled)} href=${String(info?.href).slice(0, 90)}`
            )
          })
          .catch(() => undefined)
      }
      if (this.identityScriptIds.has(wc.id)) return
      const current = this.partitionIdentity.get(partitionKey)
      const source = current ? buildIdentityScript(current) : ''
      if (!source) return
      if (process.env.PAPERSTUDIO_IDENTITY_DEBUG) {
        console.warn('[identity] dom-ready 兜底注入', current?.id)
      }
      void wc.executeJavaScript(source, true).catch(() => undefined)
    })

    // Only open http/https external links (block file://, ms-msdt:, custom OS schemes)
    view.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url)
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          shell.openExternal(parsed.href)
        }
      } catch {
        // ignore invalid or non-http(s) URLs
      }
      return { action: 'deny' }
    })

    // Forward Ctrl+- / Ctrl+= / Ctrl+0 from embedded WebView to host window so UI zoom works immediately on startup!
    view.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return
      const win = this.hostWin && !this.hostWin.isDestroyed() ? this.hostWin : this.mainWin
      if (!win || win.isDestroyed()) return
      if (input.code === 'Minus' || input.code === 'NumpadSubtract') {
        event.preventDefault()
        win.webContents.send('ui:zoomShortcut', 'out')
      } else if (input.code === 'Equal' || input.code === 'NumpadAdd') {
        event.preventDefault()
        win.webContents.send('ui:zoomShortcut', 'in')
      } else if (input.code === 'Digit0' || input.code === 'Numpad0') {
        event.preventDefault()
        win.webContents.send('ui:zoomShortcut', 'reset')
      }
    })

    // Report any file downloads initiated from Web AI views to the global download popup
    if (!this.hookedPartitions.has(partitionKey)) {
      this.hookedPartitions.add(partitionKey)
      view.webContents.session.on('will-download', (_ev, item) => {
        const dlId = `web:${target}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`
        const filename = item.getFilename() || '文件'
        const startedAt = Date.now()
        let lastEmit = 0
        const emitState = (status: ResourceDownloadEvent['status']) => {
          const received = item.getReceivedBytes()
          const total = item.getTotalBytes()
          const elapsed = Math.max(0.08, (Date.now() - startedAt) / 1000)
          const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : status === 'completed' ? 100 : 0
          this.downloadCb?.({
            id: dlId,
            category: 'file',
            title: `${cfg.name} 文件下载`,
            resource: filename,
            percent: pct,
            speedBps: received / elapsed,
            downloadedBytes: received,
            totalBytes: total > 0 ? total : undefined,
            status
          })
        }
        emitState('downloading')
        item.on('updated', (_e, state) => {
          const now = Date.now()
          if (now - lastEmit >= 160) {
            lastEmit = now
            emitState(state === 'interrupted' ? 'error' : 'downloading')
          }
        })
        item.once('done', (_e, state) => {
          emitState(state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'error')
        })
      })
    }

    view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    view.setVisible(false)
    host.contentView.addChildView(view)
    this.views.set(target, view)

    // 先把 document_start 伪装脚本装好，再开始首屏加载。
    // CDP 的调试协议在渲染进程存在之前不会响应，所以先加载 about:blank 让渲染进程就绪，
    // 否则脚本注册会一直挂起（超时兜底后首屏就只能在 dom-ready 阶段补注入）。
    void (async () => {
      const wc = view.webContents
      try {
        try {
          await wc.loadURL('about:blank')
        } catch {
          // ignore
        }
        if (!wc.isDestroyed()) {
          await this.installIdentityScriptBounded(view, identity)
        }
        if (!wc.isDestroyed() && target === 'gemini') {
          await Promise.race([
            this.enableChatBodyCapture(view).catch(() => undefined),
            new Promise<void>((resolve) => setTimeout(resolve, 1500))
          ])
        }
      } catch {
        // 身份伪装或诊断的任何一步失败，都绝不允许拖住首屏加载
      } finally {
        try {
          if (!wc.isDestroyed()) void wc.loadURL(cfg.url)
        } catch {
          // ignore
        }
      }
    })()

    return view
  }

  public syncBounds(
    target: WebAiTarget | null,
    bounds: WebViewBounds,
    visible: boolean,
    senderWin?: BrowserWindow | null
  ): void {
    const isHiddenReq = !visible || !target || bounds.width < 10 || bounds.height < 10
    // Never let a different window (e.g. main window opening Settings) hide a WebView currently hosted in a detached window
    if (
      isHiddenReq &&
      senderWin &&
      this.hostWin &&
      !this.hostWin.isDestroyed() &&
      senderWin.id !== this.hostWin.id
    ) {
      return
    }

    if (senderWin && !senderWin.isDestroyed() && visible && target) {
      this.reattachToWindow(senderWin)
    }

    for (const [key, view] of this.views.entries()) {
      if (isHiddenReq || key !== target) {
        view.setVisible(false)
        view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
      }
    }

    if (isHiddenReq) {
      this.activeTarget = null
      return
    }

    const view = this.ensureView(target)
    this.activeTarget = target
    view.setBounds({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height)
    })
    view.setVisible(true)
  }

  public hideAll(senderWin?: BrowserWindow | null): void {
    // Only hide WebViews if they are actually attached to the window that opened a modal/menu
    if (
      senderWin &&
      this.hostWin &&
      !this.hostWin.isDestroyed() &&
      senderWin.id !== this.hostWin.id
    ) {
      return
    }
    for (const view of this.views.values()) {
      view.setVisible(false)
      view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    }
    this.activeTarget = null
  }

  public reload(target: WebAiTarget): void {
    const view = this.ensureView(target)
    view.webContents.reload()
  }

  public goHome(target: WebAiTarget): void {
    const adapters = loadSiteAdapters()
    const view = this.ensureView(target)
    view.webContents.loadURL(adapters[target].url)
  }

  public goBack(target: WebAiTarget): void {
    const view = this.views.get(target)
    if (view && view.webContents.navigationHistory.canGoBack()) {
      view.webContents.navigationHistory.goBack()
    }
  }

  public openExternal(target: WebAiTarget): void {
    const adapters = loadSiteAdapters()
    shell.openExternal(adapters[target].url)
  }

  public readClipboardAsMarkdown(): { ok: boolean; markdown?: string; reason?: string } {
    const html = clipboard.readHTML().trim()
    const text = clipboard.readText().trim()
    if (!html && !text) {
      return { ok: false, reason: '剪贴板为空，请先在网页端复制 AI 的回复内容。' }
    }
    // Prefer plain text if it already looks like Markdown (e.g. from Gemini/DeepSeek "Copy" button)
    if (text && (text.includes('\n') || text.includes('```') || text.includes('$$') || text.includes('##'))) {
      return { ok: true, markdown: text }
    }
    if (html) {
      try {
        const md = this.turndown.turndown(html).trim()
        if (md) return { ok: true, markdown: md }
      } catch {
        // fallback to plain text
      }
    }
    return { ok: true, markdown: text }
  }

  public async injectAsk(
    target: WebAiTarget,
    prompt: string,
    imageBase64?: string,
    autoSend = false
  ): Promise<{ ok: boolean; reason?: string; imageAttached?: boolean; sent?: boolean; clipboardOnly?: boolean }> {
    const adapters = loadSiteAdapters()
    const view = this.ensureView(target)

    // Always mirror into system clipboard first so user can also Ctrl+V directly if needed
    const hasPrompt = Boolean(prompt && prompt.trim())
    if (imageBase64) {
      try {
        const img = nativeImage.createFromDataURL(imageBase64)
        if (hasPrompt) {
          clipboard.write({ image: img, text: prompt })
        } else {
          // Pure image only — zero unsolicited text!
          clipboard.writeImage(img)
        }
      } catch {
        if (hasPrompt) clipboard.writeText(prompt)
      }
    } else if (hasPrompt) {
      clipboard.writeText(prompt)
    }

    const curUrl = await this.waitForNonBlankUrl(view, 4000)
    if (!this.isTrustedProviderUrl(target, curUrl, adapters[target].url)) {
      return {
        ok: false,
        reason: `安全拦截：当前网页 (${curUrl || '加载中'}) 不在 ${adapters[target].name} 允许域名内，已阻止注入（内容已复制到剪贴板）`
      }
    }

    const selectorsJson = JSON.stringify(adapters[target].inputSelectors)
    const sendSelectorsJson = JSON.stringify(adapters[target].sendButtonSelectors)
    const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

    /**
     * 定位并聚焦输入框，**不依赖页面布局**（兼容 iPad / 移动端 UA 带来的 position:fixed 底部输入框）。
     * 顺序：适配器选择器（可见）→ 适配器选择器（忽略可见性）→ 通用兜底（穿透开放 shadow root）。
     */
    const resolveComposer = async (): Promise<{
      ok: boolean
      via?: string
      tag?: string
      length?: number
      x?: number
      y?: number
    }> => {
      try {
        const result = await view.webContents.executeJavaScript(
          `(() => {
            const selectors = ${selectorsJson};
            const isVisible = (el) => {
              try {
                const style = window.getComputedStyle(el);
                if (!style || style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) {
                  return false;
                }
                const rect = el.getBoundingClientRect();
                return rect.width > 36 && rect.height > 12;
              } catch { return false; }
            };
            // 穿透开放的 shadow root（新版/移动端站点常见）
            const deepQuery = (root, selector, limit) => {
              const out = [];
              const walk = (node) => {
                if (!node || out.length >= limit) return;
                try {
                  const found = node.querySelectorAll(selector);
                  for (const item of found) out.push(item);
                } catch {}
                let all = [];
                try { all = node.querySelectorAll('*'); } catch {}
                for (const el of all) {
                  if (out.length >= limit) return;
                  if (el.shadowRoot) walk(el.shadowRoot);
                }
              };
              walk(root);
              return out;
            };
            const measure = (el) => {
              try { return String(el.isContentEditable ? el.innerText : (el.value == null ? '' : el.value)).trim().length; }
              catch { return 0; }
            };
            const focusEl = (el) => {
              try { el.scrollIntoView({ block: 'center' }); } catch {}
              try { el.focus({ preventScroll: true }); } catch {}
              if (el.isContentEditable) {
                try {
                  const range = document.createRange();
                  range.selectNodeContents(el);
                  range.collapse(false);
                  const sel = window.getSelection();
                  if (sel) { sel.removeAllRanges(); sel.addRange(range); }
                } catch {}
              } else if (typeof el.setSelectionRange === 'function') {
                try { el.setSelectionRange(el.value.length, el.value.length); } catch {}
              }
            };

            let el = null;
            let via = '';
            for (const sel of selectors) {
              const found = deepQuery(document, sel, 50).find(isVisible);
              if (found) { el = found; via = 'adapter:' + sel; break; }
            }
            if (!el) {
              for (const sel of selectors) {
                const found = deepQuery(document, sel, 50)[0];
                if (found) { el = found; via = 'adapter-hidden:' + sel; break; }
              }
            }
            if (!el) {
              const pool = deepQuery(
                document,
                'textarea, [contenteditable="true"], [contenteditable=""], div[role="textbox"], div[role="combobox"], input[type="text"]',
                400
              ).filter((node) => {
                try { return isVisible(node) && !node.disabled && !node.readOnly; } catch { return false; }
              });
              pool.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top);
              if (pool[0]) { el = pool[0]; via = 'generic'; }
            }
            if (!el) return { ok: false };
            focusEl(el);
            const r = el.getBoundingClientRect();
            return {
              ok: true,
              via: via,
              tag: el.tagName,
              length: measure(el),
              x: Math.round(r.left + Math.min(Math.max(r.width * 0.5, 8), Math.max(8, r.width - 8))),
              y: Math.round(r.top + Math.min(Math.max(r.height * 0.5, 8), Math.max(8, r.height - 8)))
            };
          })()`,
          true
        )
        if (!result || typeof result !== 'object') return { ok: false }
        return result as { ok: boolean; via?: string; tag?: string; length?: number; x?: number; y?: number }
      } catch {
        return { ok: false }
      }
    }

    /** 当前焦点输入框里的文本长度，用于判断粘贴是否真的生效（会穿透 shadow DOM 取焦点） */
    const readComposerLength = async (): Promise<number> => {
      try {
        const value = await view.webContents.executeJavaScript(
          `(() => {
            let el = document.activeElement;
            while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
            if (!el) return -1;
            try { return String(el.isContentEditable ? el.innerText : (el.value == null ? '' : el.value)).trim().length; }
            catch { return -1; }
          })()`,
          true
        )
        return typeof value === 'number' ? value : -1
      } catch {
        return -1
      }
    }

    /** 发送原生鼠标点击到输入框坐标，确保移动端/Quill 编辑器真正获得 Chromium 焦点 */
    const clickComposerPoint = async (x?: number, y?: number): Promise<void> => {
      if (typeof x !== 'number' || typeof y !== 'number' || x <= 0 || y <= 0) return
      try {
        view.webContents.focus()
        view.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
        view.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
        await sleep(80)
      } catch {
        // ignore
      }
    }

    try {
      const first = await resolveComposer()
      if (!first.ok) {
        return {
          ok: false,
          reason: '未找到网页输入框（内容已复制到剪贴板，请直接 Ctrl+V 粘贴）'
        }
      }

      let imageAttached = false
      if (imageBase64) {
        try {
          const img = nativeImage.createFromDataURL(imageBase64)
          clipboard.writeImage(img)
          await clickComposerPoint(first.x, first.y)
          view.webContents.focus()
          view.webContents.paste()
          imageAttached = true
          await sleep(420)
        } catch {
          // ignore
        }
      }

      if (hasPrompt) {
        clipboard.writeText(prompt)
        const expectAtLeast = Math.max(1, Math.min(prompt.trim().length, 16))
        const baseline = await readComposerLength()
        let pasted = false
        for (let attempt = 0; attempt < 3 && !pasted; attempt += 1) {
          if (attempt > 0) await sleep(260)
          const target2 = await resolveComposer()
          if (!target2.ok) continue
          await clickComposerPoint(target2.x, target2.y)
          view.webContents.focus()
          if (attempt < 2) {
            view.webContents.paste()
          } else {
            // 最后一次兜底走 Chromium 原生 insertText（兼容部分移动端编辑器忽略 paste 事件的情况）
            await view.webContents.insertText(prompt)
          }
          await sleep(240)
          const after = await readComposerLength()
          if (after > baseline || (baseline <= 0 && after >= expectAtLeast)) pasted = true
        }
        if (!pasted) {
          return {
            ok: false,
            reason: '输入框已定位但粘贴未生效（内容已复制到剪贴板，请直接 Ctrl+V 粘贴）'
          }
        }
      }

      let sent = false
      if (autoSend && hasPrompt) {
        await sleep(imageBase64 ? 500 : 180)
        view.webContents.focus()
        const beforeSendLen = await readComposerLength()
        view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' })
        view.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' })
        await sleep(260)
        const afterEnterLen = await readComposerLength()
        if (beforeSendLen > 0 && afterEnterLen >= beforeSendLen) {
          // 移动端布局下回车可能只换行不提交，改为取发送按钮坐标后走原生鼠标点击（不调用合成 btn.click()）
          const sendPoint = (await view.webContents
            .executeJavaScript(
              `(() => {
                const selectors = ${sendSelectorsJson};
                const deepQuery = (root, selector) => {
                  const out = [];
                  const walk = (node) => {
                    if (!node || out.length >= 30) return;
                    try { for (const i of node.querySelectorAll(selector)) out.push(i); } catch {}
                    let all = [];
                    try { all = node.querySelectorAll('*'); } catch {}
                    for (const el of all) { if (el.shadowRoot) walk(el.shadowRoot); }
                  };
                  walk(root);
                  return out;
                };
                for (const sel of [...selectors, 'button[aria-label*="Submit"]', 'button.submit']) {
                  for (const btn of deepQuery(document, sel)) {
                    const rect = btn.getBoundingClientRect();
                    const style = window.getComputedStyle(btn);
                    if (
                      rect.width > 12 &&
                      rect.height > 12 &&
                      style.display !== 'none' &&
                      style.visibility !== 'hidden' &&
                      !btn.disabled &&
                      btn.getAttribute('aria-disabled') !== 'true'
                    ) {
                      return { x: Math.round(rect.left + rect.width * 0.5), y: Math.round(rect.top + rect.height * 0.5) };
                    }
                  }
                }
                return null;
              })()`,
              true
            )
            .catch(() => null)) as { x: number; y: number } | null
          if (sendPoint) {
            await clickComposerPoint(sendPoint.x, sendPoint.y)
            sent = true
          } else {
            sent = false
          }
        } else {
          sent = true
        }
      }

      return { ok: true, imageAttached, sent }
    } catch (err) {
      return {
        ok: false,
        reason: `自动填入未命中（内容已复制到剪贴板，可直接 Ctrl+V）: ${
          err instanceof Error ? err.message : String(err)
        }`
      }
    }
  }

  public async attachFile(
    target: WebAiTarget,
    filePath: string
  ): Promise<{ ok: boolean; method?: string; reason?: string }> {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, reason: '找不到要发送的论文 PDF 文件' }
    }
    const stat = fs.statSync(filePath)
    if (stat.size > 50 * 1024 * 1024) {
      return { ok: false, reason: '论文文件超过 50 MB，请直接拖拽至网页上传' }
    }

    const adapters = loadSiteAdapters()
    const view = this.ensureView(target)
    const curUrl = await this.waitForNonBlankUrl(view, 4000)
    if (!this.isTrustedProviderUrl(target, curUrl, adapters[target].url)) {
      return {
        ok: false,
        reason: `安全拦截：当前网页 (${curUrl || '加载中'}) 不在 ${adapters[target].name} 允许域名内，已阻止发送 PDF 附件`
      }
    }
    const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const absPath = path.resolve(filePath)
    const wc = view.webContents
    const dbg = wc.debugger
    const wasAttached = dbg.isAttached()

    // Prefer Chromium browser-process native file upload (zero base64, zero synthetic untrusted DragEvent JS):
    // 1) Native DOM.setFileInputFiles on existing <input type="file"> (piercing Shadow DOM)
    // 2) Native Input.dispatchDragEvent (dragEnter -> dragOver -> drop) with real OS file path
    try {
      if (!wasAttached) {
        dbg.attach('1.3')
      }

      // Strategy 1: Native <input type="file"> via CDP DOM.setFileInputFiles (isTrusted === true)
      try {
        await dbg.sendCommand('DOM.enable')
        const doc = (await dbg.sendCommand('DOM.getDocument', { depth: -1, pierce: true })) as {
          root?: Record<string, unknown>
        }

        type CdpNode = {
          nodeId?: number
          nodeName?: string
          attributes?: string[]
          children?: CdpNode[]
          shadowRoots?: CdpNode[]
          contentDocument?: CdpNode
        }

        const fileInputNodes: Array<{ nodeId: number; accept: string; score: number }> = []
        const walk = (node?: CdpNode): void => {
          if (!node) return
          if (node.nodeName?.toUpperCase() === 'INPUT' && typeof node.nodeId === 'number') {
            const attrs = node.attributes || []
            const map: Record<string, string> = {}
            for (let i = 0; i + 1 < attrs.length; i += 2) {
              map[attrs[i].toLowerCase()] = attrs[i + 1]
            }
            if ((map['type'] || '').toLowerCase() === 'file' && !('disabled' in map)) {
              const acc = (map['accept'] || '').toLowerCase()
              const isImageOnly =
                acc.length > 0 &&
                !acc.includes('pdf') &&
                !acc.includes('*') &&
                !acc.includes('application') &&
                acc.includes('image/')
              if (!isImageOnly) {
                const score = acc.includes('pdf') ? 3 : !acc || acc.includes('*') ? 2 : 1
                fileInputNodes.push({ nodeId: node.nodeId, accept: acc, score })
              }
            }
          }
          if (Array.isArray(node.children)) {
            for (const c of node.children) walk(c)
          }
          if (Array.isArray(node.shadowRoots)) {
            for (const s of node.shadowRoots) walk(s)
          }
          if (node.contentDocument) walk(node.contentDocument)
        }
        walk(doc.root as CdpNode | undefined)

        if (fileInputNodes.length > 0) {
          fileInputNodes.sort((a, b) => b.score - a.score)
          const targetNodeId = fileInputNodes[0].nodeId
          // Reset file list to [] first so Blink ALWAYS fires a genuine change event even when re-uploading the same PDF path
          try {
            await dbg.sendCommand('DOM.setFileInputFiles', {
              nodeId: targetNodeId,
              files: []
            })
            await sleep(30)
          } catch {
            // ignore
          }
          await dbg.sendCommand('DOM.setFileInputFiles', {
            nodeId: targetNodeId,
            files: [absPath]
          })
          return { ok: true, method: 'native-file-input' }
        }
      } catch {
        // Fall through to native OS-level drag-and-drop via CDP Input.dispatchDragEvent
      }

      // Strategy 2: Native browser-process drag-and-drop (identical to dragging from Explorer, isTrusted === true)
      const selectorsJson = JSON.stringify(adapters[target].inputSelectors)
      const dropPoint = (await wc
        .executeJavaScript(
          `(() => {
            const selectors = ${selectorsJson};
            const isVisible = (el) => {
              try {
                const st = window.getComputedStyle(el);
                if (!st || st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') === 0) return false;
                const r = el.getBoundingClientRect();
                return r.width > 36 && r.height > 12;
              } catch { return false; }
            };
            const deepQuery = (root, selector, limit) => {
              const out = [];
              const walk = (node) => {
                if (!node || out.length >= limit) return;
                try { for (const i of node.querySelectorAll(selector)) out.push(i); } catch {}
                let all = [];
                try { all = node.querySelectorAll('*'); } catch {}
                for (const el of all) {
                  if (out.length >= limit) return;
                  if (el.shadowRoot) walk(el.shadowRoot);
                }
              };
              walk(root);
              return out;
            };
            let el = null;
            for (const sel of selectors) {
              const found = deepQuery(document, sel, 40).find(isVisible);
              if (found) { el = found; break; }
            }
            if (!el) {
              el = document.querySelector('main, [role="main"], form') || document.body;
            }
            const r = el.getBoundingClientRect();
            const vw = Math.max(100, window.innerWidth || 800);
            const vh = Math.max(100, window.innerHeight || 600);
            const x = Math.round(Math.min(vw - 20, Math.max(20, r.left + r.width * 0.5)));
            const y = Math.round(Math.min(vh - 20, Math.max(20, r.top + r.height * 0.5)));
            return { x, y };
          })()`,
          true
        )
        .catch(() => ({ x: 300, y: 360 }))) as { x: number; y: number }

      const dragData = {
        items: [],
        files: [absPath],
        dragOperationsMask: 1
      }
      wc.focus()
      await dbg.sendCommand('Input.dispatchDragEvent', {
        type: 'dragEnter',
        x: dropPoint.x,
        y: dropPoint.y,
        data: dragData
      })
      await sleep(60)
      await dbg.sendCommand('Input.dispatchDragEvent', {
        type: 'dragOver',
        x: dropPoint.x,
        y: dropPoint.y,
        data: dragData
      })
      await sleep(60)
      await dbg.sendCommand('Input.dispatchDragEvent', {
        type: 'drop',
        x: dropPoint.x,
        y: dropPoint.y,
        data: dragData
      })
      return { ok: true, method: 'native-drag-drop' }
    } catch {
      // Last-resort fallback only if CDP cannot attach (e.g. external DevTools open)
      const fileName = path.basename(filePath)
      const base64 = fs.readFileSync(filePath).toString('base64')
      const script = buildAttachFileScript(adapters[target], fileName, 'application/pdf', base64)
      try {
        const result = await wc.executeJavaScript(script, true)
        return result
      } catch (err) {
        return {
          ok: false,
          reason: `发送 PDF 到网页失败：${err instanceof Error ? err.message : String(err)}`
        }
      }
    } finally {
      if (!wasAttached && !this.identityScriptIds.has(wc.id) && dbg.isAttached()) {
        try {
          dbg.detach()
        } catch {
          // ignore
        }
      }
    }
  }

  public async captureLastResponse(
    target: WebAiTarget
  ): Promise<{ ok: boolean; markdown?: string; text?: string; reason?: string }> {
    const adapters = loadSiteAdapters()
    const view = this.views.get(target)
    if (!view) {
      return { ok: false, reason: '网页 AI 面板尚未加载' }
    }

    const script = buildCaptureResponseScript(adapters[target])
    try {
      const res = (await view.webContents.executeJavaScript(script, true)) as {
        ok: boolean
        html?: string
        text?: string
        reason?: string
      }
      if (!res.ok) return res

      let md = res.text || ''
      if (res.html) {
        try {
          md = this.turndown.turndown(res.html)
        } catch {
          md = res.text || ''
        }
      }
      return { ok: true, markdown: md.trim(), text: (res.text || '').trim() }
    } catch (err) {
      return {
        ok: false,
        reason: `捕获失败: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  }

  public getActiveTarget(): WebAiTarget | null {
    return this.activeTarget
  }

  private async waitForNonBlankUrl(view: WebContentsView, timeoutMs = 4000): Promise<string> {
    const existing = view.webContents.getURL()
    if (existing && existing !== 'about:blank') return existing
    return await new Promise<string>((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        view.webContents.removeListener('did-navigate', onNav)
        view.webContents.removeListener('did-finish-load', onNav)
        resolve(view.webContents.getURL())
      }
      const onNav = () => {
        const u = view.webContents.getURL()
        if (u && u !== 'about:blank') finish()
      }
      const timer = setTimeout(finish, timeoutMs)
      view.webContents.on('did-navigate', onNav)
      view.webContents.on('did-finish-load', onNav)
    })
  }

  private isTrustedProviderUrl(target: WebAiTarget, rawUrl: string, adapterUrl?: string): boolean {
    try {
      const parsed = new URL(rawUrl)
      if (parsed.protocol !== 'https:') return false
      const host = parsed.hostname.toLowerCase()
      const allowedByTarget: Record<WebAiTarget, string[]> = {
        gemini: ['gemini.google.com', 'business.gemini.google', 'aistudio.google.com'],
        deepseek: ['chat.deepseek.com'],
        claude: ['claude.ai'],
        chatgpt: ['chatgpt.com', 'chat.openai.com']
      }
      const allowed = [...(allowedByTarget[target] || [])]
      if (adapterUrl) {
        try {
          const adHost = new URL(adapterUrl).hostname.toLowerCase()
          if (adHost && !allowed.includes(adHost)) allowed.push(adHost)
        } catch {
          // ignore
        }
      }
      return allowed.some((d) => host === d || host.endsWith(`.${d}`))
    } catch {
      return false
    }
  }

  public async clearSiteCache(
    target: WebAiTarget | 'all',
    includeCookies = true
  ): Promise<WebAiTarget[]> {
    const targets: WebAiTarget[] =
      target === 'all' ? ['gemini', 'deepseek', 'claude', 'chatgpt'] : [target]
    const cleared: WebAiTarget[] = []

    for (const t of targets) {
      const existing = this.views.get(t)
      if (existing) {
        try {
          if (this.hostWin && !this.hostWin.isDestroyed()) {
            this.hostWin.contentView.removeChildView(existing)
          }
          if (this.mainWin && !this.mainWin.isDestroyed() && this.mainWin !== this.hostWin) {
            this.mainWin.contentView.removeChildView(existing)
          }
          this.identityScriptIds.delete(existing.webContents.id)
          ;(existing.webContents as unknown as { destroy?: () => void }).destroy?.()
        } catch {
          // ignore
        }
        this.views.delete(t)
        if (this.activeTarget === t) this.activeTarget = null
      }

      const part = `persist:paperstudio-${t}`
      const ses = session.fromPartition(part)
      try {
        await ses.clearCache()
      } catch {
        // ignore
      }
      try {
        if (includeCookies) {
          await ses.clearStorageData()
        } else {
          await ses.clearStorageData({ storages: ['cachestorage', 'serviceworkers', 'shadercache'] })
        }
      } catch {
        // ignore
      }
      cleared.push(t)
    }
    return cleared
  }

  public destroyAll(): void {
    for (const view of this.views.values()) {
      try {
        this.identityScriptIds.delete(view.webContents.id)
        this.mainWin?.contentView.removeChildView(view)
        ;(view.webContents as unknown as { destroy?: () => void }).destroy?.()
      } catch {
        // ignore
      }
    }
    this.views.clear()
  }
}

export const webViewManager = new WebViewManager()
