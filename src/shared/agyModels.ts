import type { AgyModelInfo } from './types'

export type AgyEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export const EFFORT_LABELS: Record<AgyEffort, string> = {
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大'
}

const EFFORT_ORDER: AgyEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export const FALLBACK_MODELS: AgyModelInfo[] = [
  { slug: 'gemini-4-carbon-low', displayName: 'Gemini 4 Carbon (Low)' },
  { slug: 'gemini-4-carbon-medium', displayName: 'Gemini 4 Carbon (Medium)' },
  { slug: 'gemini-4-carbon-high', displayName: 'Gemini 4 Carbon (High)' },
  { slug: 'gemini-4-neon-low', displayName: 'Gemini 4 Neon (Low)' },
  { slug: 'gemini-4-neon-medium', displayName: 'Gemini 4 Neon (Medium)' },
  { slug: 'gemini-4-neon-high', displayName: 'Gemini 4 Neon (High)' },
  { slug: 'gemini-4-neon-xhigh', displayName: 'Gemini 4 Neon (XHigh)' },
  { slug: 'claude-sonnet-5-5-medium', displayName: 'Claude Sonnet 5.5 (Medium)' },
  { slug: 'claude-opus-5-5-high', displayName: 'Claude Opus 5.5 (High)' }
]

interface GroupedModelFamily {
  baseSlug: string
  label: string
  variants: Partial<Record<AgyEffort, string>>
  efforts: AgyEffort[]
  standaloneSlug?: string
}

export function groupAgyModels(models: AgyModelInfo[]): GroupedModelFamily[] {
  const families = new Map<string, GroupedModelFamily>()
  for (const m of models) {
    const match = m.slug.match(/^(.*)-(low|medium|high|xhigh|max)$/)
    if (match) {
      const baseSlug = match[1]
      const eff = match[2] as AgyEffort
      const cleanLabel = m.displayName.replace(/\s*\((Low|Medium|High|XHigh|Max)\)\s*$/i, '').trim() || baseSlug
      let fam = families.get(baseSlug)
      if (!fam) {
        fam = { baseSlug, label: cleanLabel, variants: {}, efforts: [] }
        families.set(baseSlug, fam)
      }
      fam.variants[eff] = m.slug
      if (!fam.efforts.includes(eff)) fam.efforts.push(eff)
    } else {
      families.set(m.slug, {
        baseSlug: m.slug,
        label: m.displayName || m.slug,
        variants: {},
        efforts: [],
        standaloneSlug: m.slug
      })
    }
  }
  for (const fam of families.values()) {
    fam.efforts.sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b))
  }
  return Array.from(families.values())
}

export function splitSlugAndEffort(fullSlug: string): { base: string; effort: AgyEffort } {
  const m = fullSlug.match(/^(.*)-(low|medium|high|xhigh|max)$/)
  if (m) return { base: m[1], effort: m[2] as AgyEffort }
  return { base: fullSlug, effort: 'medium' }
}

