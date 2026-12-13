import type {
  AppearanceSettings,
  AppSettings,
  ColorPaletteId,
  CustomThemePreset,
  ThemeColors,
  ThemeMode,
  ThemeProfile
} from '@shared/types'

export const THEME_PRESETS: Record<
  ColorPaletteId,
  { label: string; mode: ThemeMode; colors: ThemeColors }
> = {
  'agy-midnight': {
    label: '午夜蓝',
    mode: 'dark',
    colors: { background: '#0F1218', foreground: '#E6EDF3', accent: '#4F8CFF' }
  },
  'obsidian-violet': {
    label: '暗夜紫',
    mode: 'dark',
    colors: { background: '#1A1A1D', foreground: '#E0E1E4', accent: '#9B72F2' }
  },
  'emerald-slate': {
    label: '深林松石',
    mode: 'dark',
    colors: { background: '#101716', foreground: '#E2EFEC', accent: '#2DD4BF' }
  },
  'rose-noir': {
    label: '暗夜玫瑰',
    mode: 'dark',
    colors: { background: '#191518', foreground: '#EFE4EB', accent: '#F472B6' }
  },
  'graphite-gold': {
    label: '石墨金',
    mode: 'dark',
    colors: { background: '#1F1F23', foreground: '#DED9CD', accent: '#C8AA4D' }
  },
  'deep-ocean': {
    label: '深海青',
    mode: 'dark',
    colors: { background: '#10242C', foreground: '#D4E9EC', accent: '#36C2DC' }
  },
  'indigo-night': {
    label: '靛蓝夜',
    mode: 'dark',
    colors: { background: '#161C33', foreground: '#D7DEF2', accent: '#7C86F2' }
  },
  'amber-night': {
    label: '琥珀夜',
    mode: 'dark',
    colors: { background: '#241D13', foreground: '#DED3BC', accent: '#E9A73F' }
  },
  'paper-light': {
    label: '极简白',
    mode: 'light',
    colors: { background: '#F8FAFC', foreground: '#0F172A', accent: '#4F46E5' }
  },
  'warm-parchment': {
    label: '羊皮纸',
    mode: 'light',
    colors: { background: '#F7F3E8', foreground: '#2D261E', accent: '#C26A1B' }
  },
  'mist-blue': {
    label: '雾岚蓝',
    mode: 'light',
    colors: { background: '#F4F8FD', foreground: '#1B2A3A', accent: '#3B82F6' }
  },
  'mint-fresh': {
    label: '薄荷青',
    mode: 'light',
    colors: { background: '#F1FAF6', foreground: '#14352B', accent: '#10B981' }
  },
  'peach-cream': {
    label: '蜜桃奶',
    mode: 'light',
    colors: { background: '#FDF6F1', foreground: '#3A2620', accent: '#F0705A' }
  },
  'lavender-mist': {
    label: '薰衣草',
    mode: 'light',
    colors: { background: '#F8F6FD', foreground: '#2C2540', accent: '#8B5CF6' }
  }
}

const DEFAULT_PRESET: Record<ThemeMode, ColorPaletteId> = {
  light: 'paper-light',
  dark: 'agy-midnight'
}

function isPreset(preset: unknown): preset is ColorPaletteId {
  return typeof preset === 'string' && Object.hasOwn(THEME_PRESETS, preset)
}

export function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const hex = value.trim().replace(/^#/, '').toUpperCase()
  if (/^[0-9A-F]{6}$/.test(hex)) return `#${hex}`
  if (/^[0-9A-F]{3}$/.test(hex)) {
    return `#${Array.from(hex, (digit) => digit + digit).join('')}`
  }
  return null
}

function readProfile(mode: ThemeMode, profile?: ThemeProfile, legacy?: ColorPaletteId): ThemeProfile {
  const preset = isPreset(profile?.preset) ? profile.preset : legacy
  const matchingPreset = preset && THEME_PRESETS[preset].mode === mode ? preset : DEFAULT_PRESET[mode]
  const customId = typeof profile?.customId === 'string' && profile.customId ? profile.customId : undefined
  if (!profile?.colors) {
    return customId ? { preset: matchingPreset, customId } : { preset: matchingPreset }
  }
  const defaults = THEME_PRESETS[matchingPreset].colors
  return {
    preset: matchingPreset,
    colors: {
      background: normalizeHex(profile.colors.background) ?? defaults.background,
      foreground: normalizeHex(profile.colors.foreground) ?? defaults.foreground,
      accent: normalizeHex(profile.colors.accent) ?? defaults.accent
    },
    ...(customId ? { customId } : {})
  }
}

function readThemeColors(value: unknown): ThemeColors | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<ThemeColors>
  const background = normalizeHex(raw.background)
  const foreground = normalizeHex(raw.foreground)
  const accent = normalizeHex(raw.accent)
  if (!background || !foreground || !accent) return null
  return { background, foreground, accent }
}

function readCustomPresets(value: unknown): CustomThemePreset[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const presets: CustomThemePreset[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const raw = item as Partial<CustomThemePreset>
    const colors = readThemeColors(raw.colors)
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!colors || !id || seen.has(id)) continue
    if (raw.mode !== 'light' && raw.mode !== 'dark') continue
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 24) : '未命名主题'
    seen.add(id)
    presets.push({ id, name, mode: raw.mode, colors })
  }
  return presets
}

export function readAppearance(
  settings: Pick<AppSettings, 'appearance' | 'theme' | 'colorPalette'>
): AppearanceSettings {
  const { appearance, colorPalette } = settings
  const legacy = isPreset(colorPalette) ? colorPalette : undefined
  const previousMode = legacy ? THEME_PRESETS[legacy].mode : settings.theme === 'light' ? 'light' : 'dark'
  const mode = appearance?.mode
  return {
    mode: mode === 'system' || mode === 'light' || mode === 'dark' ? mode : previousMode,
    contrast: appearance?.contrast === 'strong' ? 'strong' : 'default',
    light: readProfile('light', appearance?.light, legacy),
    dark: readProfile('dark', appearance?.dark, legacy),
    customPresets: readCustomPresets(appearance?.customPresets)
  }
}

type RGB = [number, number, number]
const BLACK: RGB = [0, 0, 0]
const WHITE: RGB = [255, 255, 255]

function parseHex(hex: string): RGB {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ]
}

function mix(from: RGB, to: RGB, weight: number): RGB {
  const blend = (channel: 0 | 1 | 2) => Math.round(from[channel] + (to[channel] - from[channel]) * weight)
  return [blend(0), blend(1), blend(2)]
}

function luminance(color: RGB): number {
  const linear = (channel: number) => {
    const srgb = channel / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(color[0]) + 0.7152 * linear(color[1]) + 0.0722 * linear(color[2])
}

function contrast(first: RGB, second: RGB): number {
  const a = luminance(first) + 0.05
  const b = luminance(second) + 0.05
  return Math.max(a, b) / Math.min(a, b)
}

function readableText(background: RGB): RGB {
  return contrast(BLACK, background) >= contrast(WHITE, background) ? BLACK : WHITE
}

function increaseContrast(color: RGB, background: RGB, ratio: number): RGB {
  const target = readableText(background)
  for (let step = 0; step < 20; step++) {
    const candidate = mix(color, target, step / 20)
    if (contrast(candidate, background) >= ratio) return candidate
  }
  return target
}

export function applyAppearance(
  root: HTMLElement,
  appearance: AppearanceSettings,
  systemMode: ThemeMode
): void {
  const mode = appearance.mode === 'system' ? systemMode : appearance.mode
  const profile = appearance[mode]
  const strong = appearance.contrast === 'strong'
  const colors = profile.colors ?? THEME_PRESETS[profile.preset].colors
  const background = parseHex(colors.background)
  const backgroundInk = readableText(background)
  const foreground = parseHex(colors.foreground)
  const accent = parseHex(colors.accent)
  const surface = mix(background, backgroundInk, strong ? 0.075 : 0.045)
  const text = strong ? increaseContrast(foreground, surface, 7) : foreground
  const fill = strong ? increaseContrast(accent, surface, 4.5) : accent
  const onAccent = readableText(fill)
  const tokens: Record<string, string> = {
    '--bg-primary-rgb': background.join(' '),
    '--bg-secondary-rgb': surface.join(' '),
    '--bg-tertiary-rgb': mix(background, backgroundInk, strong ? 0.11 : 0.07).join(' '),
    '--bg-hover-rgb': mix(background, backgroundInk, strong ? 0.15 : 0.11).join(' '),
    '--border-color-rgb': mix(background, backgroundInk, strong ? 0.4 : 0.16).join(' '),
    '--text-primary-rgb': text.join(' '),
    '--text-muted-rgb': (strong
      ? increaseContrast(mix(background, text, 0.78), surface, 4.5)
      : mix(background, text, 0.76)
    ).join(' '),
    '--accent-rgb': fill.join(' '),
    '--accent-hover-rgb': mix(fill, onAccent === BLACK ? WHITE : BLACK, 0.12).join(' '),
    '--canvas-stage': `rgb(${mix(background, BLACK, 0.07).join(' ')})`,
    '--glow-accent': `rgb(${fill.join(' ')} / 0.2)`
  }

  root.dataset.palette = profile.preset
  root.classList.toggle('dark', mode === 'dark')
  root.style.colorScheme = mode
  root.style.setProperty('--on-accent', `rgb(${onAccent.join(' ')})`)
  for (const [property, value] of Object.entries(tokens)) {
    if (profile.colors || strong) root.style.setProperty(property, value)
    else root.style.removeProperty(property)
  }
}
