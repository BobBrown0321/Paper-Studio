import type { CitationFormat, PaperDetails } from './types'

export const CITATION_FORMATS: Array<{ id: CitationFormat; label: string; shortDesc: string }> = [
  { id: 'gbt7714', label: 'GB/T 7714', shortDesc: '国标参考文献格式' },
  { id: 'ieee', label: 'IEEE', shortDesc: 'IEEE 期刊/会议格式' },
  { id: 'bibtex', label: 'BibTeX', shortDesc: 'LaTeX .bib 条目' },
  { id: 'apa', label: 'APA', shortDesc: 'APA 第 7 版' }
]

const MONTH_ABBR = [
  'Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'Jun.',
  'Jul.', 'Aug.', 'Sep.', 'Oct.', 'Nov.', 'Dec.'
]

const BIBTEX_MONTHS = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun',
  'jul', 'aug', 'sep', 'oct', 'nov', 'dec'
]

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'on', 'of', 'in', 'for', 'to', 'with', 'by', 'from', 'and', 'or', 'using', 'based', 'via'
])

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/

interface ParsedAuthor {
  raw: string
  isCjk: boolean
  family: string
  given: string[]
}

function cleanText(value?: string): string {
  return (value || '').replace(/\s+/g, ' ').trim()
}

function parseDate(date?: string): { year?: string; month?: number; day?: number } {
  const text = cleanText(date)
  if (!text) return {}
  const match = text.match(/(\d{4})(?:[-/.](\d{1,2}))?(?:[-/.](\d{1,2}))?/)
  if (!match) return {}
  const year = match[1]
  const month = match[2] ? Number(match[2]) : undefined
  const day = match[3] ? Number(match[3]) : undefined
  return {
    year,
    month: month && month >= 1 && month <= 12 ? month : undefined,
    day: day && day >= 1 && day <= 31 ? day : undefined
  }
}

function parseAuthor(rawName: string): ParsedAuthor {
  const raw = cleanText(rawName)
  if (!raw) return { raw: '', isCjk: false, family: '', given: [] }
  if (CJK_RE.test(raw)) {
    return { raw, isCjk: true, family: raw, given: [] }
  }
  if (raw.includes(',')) {
    const [familyPart, ...rest] = raw.split(',')
    const family = cleanText(familyPart)
    const given = cleanText(rest.join(' '))
      .split(/\s+/)
      .filter(Boolean)
    return { raw, isCjk: false, family: family || raw, given }
  }
  const tokens = raw.split(/\s+/).filter(Boolean)
  if (tokens.length === 1) {
    return { raw, isCjk: false, family: tokens[0], given: [] }
  }
  const family = tokens[tokens.length - 1]
  const given = tokens.slice(0, -1)
  return { raw, isCjk: false, family, given }
}

function toInitials(tokens: string[], withDots: boolean, preserveHyphen: boolean): string {
  const parts: string[] = []
  for (const token of tokens) {
    const cleaned = token.replace(/\.+$/g, '')
    if (!cleaned) continue
    if (preserveHyphen && cleaned.includes('-')) {
      const sub = cleaned
        .split('-')
        .filter(Boolean)
        .map((seg) => `${seg[0].toUpperCase()}${withDots ? '.' : ''}`)
        .join('-')
      if (sub) parts.push(sub)
    } else if (cleaned.includes('-')) {
      for (const seg of cleaned.split('-').filter(Boolean)) {
        parts.push(`${seg[0].toUpperCase()}${withDots ? '.' : ''}`)
      }
    } else {
      parts.push(`${cleaned[0].toUpperCase()}${withDots ? '.' : ''}`)
    }
  }
  return parts.join(' ')
}

function isConference(details: PaperDetails): boolean {
  return (
    details.type === 'proceedings-article' ||
    (!details.type && Boolean(details.conference))
  )
}

function gbtTypeCode(details: PaperDetails): string {
  switch (details.type) {
    case 'journal-article':
      return '[J]'
    case 'proceedings-article':
      return '[C]'
    case 'book':
    case 'book-chapter':
      return '[M]'
    case 'dissertation':
      return '[D]'
    case 'report':
      return '[R]'
    case 'posted-content':
      return '[EB/OL]'
    default:
      return details.conference ? '[C]' : '[J]'
  }
}

function formatAuthorsGbt(authors: ParsedAuthor[]): string {
  if (authors.length === 0) return ''
  const hasCjk = authors.some((a) => a.isCjk)
  const formatOne = (a: ParsedAuthor): string => {
    if (a.isCjk) return a.raw
    const surname = a.family.toUpperCase()
    const initials = toInitials(a.given, false, false)
    return initials ? `${surname} ${initials}` : surname
  }
  if (authors.length <= 3) {
    return authors.map(formatOne).join(', ')
  }
  const head = authors.slice(0, 3).map(formatOne).join(', ')
  return hasCjk ? `${head}, 等` : `${head}, et al`
}

function formatGbt7714(details: PaperDetails): string {
  const parsedAuthors = (details.authors || []).map(parseAuthor).filter((a) => a.raw)
  const authorStr = formatAuthorsGbt(parsedAuthors)
  const title = cleanText(details.title)
  const code = gbtTypeCode(details)
  const { year } = parseDate(details.date)
  const container = cleanText(details.container || details.conference)
  const publisher = cleanText(details.publisher)
  const location = cleanText(details.location)
  const volume = cleanText(details.volume)
  const issue = cleanText(details.issue)
  const pages = cleanText(details.pages)
  const doi = cleanText(details.doi)

  const parts: string[] = []
  if (authorStr) parts.push(`${authorStr}.`)

  if (code === '[C]') {
    const titlePart = container ? `${title}${code}//${container}.` : `${title}${code}.`
    parts.push(titlePart)
    const pubPlace = location && publisher ? `${location}: ${publisher}` : location || publisher
    const yearPages = [year, pages ? (year ? `: ${pages}` : pages) : ''].join('')
    if (pubPlace && yearPages) {
      parts.push(`${pubPlace}, ${yearPages}.`)
    } else if (pubPlace) {
      parts.push(`${pubPlace}.`)
    } else if (yearPages) {
      parts.push(`${yearPages}.`)
    }
  } else {
    parts.push(`${title}${code}.`)
    const meta: string[] = []
    if (container) meta.push(container)
    if (year) meta.push(year)
    const volIssue = volume && issue ? `${volume}(${issue})` : volume || (issue ? `(${issue})` : '')
    if (volIssue) meta.push(volIssue)
    let pubLine = meta.join(', ')
    if (pages) {
      pubLine = pubLine ? `${pubLine}: ${pages}` : pages
    }
    if (pubLine) parts.push(`${pubLine}.`)
    else if (publisher) parts.push(`${publisher}.`)
  }

  if (doi) {
    parts.push(`DOI:${doi}.`)
  } else if (code === '[EB/OL]' && details.url) {
    parts.push(`${cleanText(details.url)}.`)
  }

  return parts.join(' ').replace(/\.\.+/g, '.')
}

function formatAuthorsIeee(authors: ParsedAuthor[]): string {
  if (authors.length === 0) return ''
  const formatOne = (a: ParsedAuthor): string => {
    if (a.isCjk) return a.raw
    const initials = toInitials(a.given, true, true)
    return initials ? `${initials} ${a.family}` : a.family
  }
  if (authors.length > 6) {
    return `${formatOne(authors[0])} et al.`
  }
  const formatted = authors.map(formatOne)
  if (formatted.length === 1) return formatted[0]
  if (formatted.length === 2) return `${formatted[0]} and ${formatted[1]}`
  return `${formatted.slice(0, -1).join(', ')}, and ${formatted[formatted.length - 1]}`
}

function formatIeee(details: PaperDetails): string {
  const parsedAuthors = (details.authors || []).map(parseAuthor).filter((a) => a.raw)
  const authorStr = formatAuthorsIeee(parsedAuthors)
  const title = cleanText(details.title).replace(/\.$/, '')
  const { year, month } = parseDate(details.date)
  const container = cleanText(details.container || details.conference)
  const location = cleanText(details.location)
  const volume = cleanText(details.volume)
  const issue = cleanText(details.issue)
  const pages = cleanText(details.pages)?.replace(/-/g, '–')
  const doi = cleanText(details.doi)
  const conf = isConference(details)

  const segments: string[] = []
  if (authorStr) segments.push(authorStr)
  segments.push(`"${title},"`)

  if (container) {
    if (conf) {
      const hasProc = /^(?:in\s+)?proc\.?\b|proceedings\b/i.test(container)
      segments.push(hasProc ? (container.toLowerCase().startsWith('in ') ? container : `in ${container}`) : `in Proc. ${container}`)
    } else {
      segments.push(container)
    }
  }

  if (conf && location) segments.push(location)
  if (volume) segments.push(`vol. ${volume}`)
  if (issue) segments.push(`no. ${issue}`)
  if (pages) segments.push(pages.includes('–') ? `pp. ${pages}` : `p. ${pages}`)

  if (month && year) {
    segments.push(`${MONTH_ABBR[month - 1]} ${year}`)
  } else if (year) {
    segments.push(year)
  }

  if (doi) segments.push(`doi: ${doi}`)

  // Join with commas, avoiding double punctuation right after `"Title,"`
  let result = ''
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    if (i === 0) {
      result = seg
    } else if (result.endsWith(',"')) {
      result += ` ${seg}`
    } else {
      result += `, ${seg}`
    }
  }
  return result.endsWith('.') ? result : `${result}.`
}

function escapeBibtex(value: string): string {
  return value
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_])/g, '\\$1')
}

function buildBibtexKey(details: PaperDetails, authors: ParsedAuthor[], year?: string): string {
  const firstFamily = (authors[0]?.family || 'paper')
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase() || 'paper'
  const titleWord =
    cleanText(details.title)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .find((w) => w.length >= 3 && !STOP_WORDS.has(w)) || 'work'
  return `${firstFamily}${year || ''}${titleWord}`
}

function bibtexEntryType(details: PaperDetails): string {
  switch (details.type) {
    case 'journal-article':
      return 'article'
    case 'proceedings-article':
      return 'inproceedings'
    case 'book':
      return 'book'
    case 'book-chapter':
      return 'incollection'
    case 'dissertation':
      return 'phdthesis'
    case 'report':
      return 'techreport'
    default:
      if (details.conference) return 'inproceedings'
      if (details.container) return 'article'
      return 'misc'
  }
}

function formatBibtex(details: PaperDetails): string {
  const parsedAuthors = (details.authors || []).map(parseAuthor).filter((a) => a.raw)
  const { year, month } = parseDate(details.date)
  const entryType = bibtexEntryType(details)
  const key = buildBibtexKey(details, parsedAuthors, year)
  const container = cleanText(details.container || details.conference)

  const fields: Array<[string, string]> = []
  if (parsedAuthors.length > 0) {
    const bibAuthors = parsedAuthors
      .map((a) => {
        if (a.isCjk) return a.raw
        const given = a.given.join(' ')
        return given ? `${a.family}, ${given}` : a.family
      })
      .join(' and ')
    fields.push(['author', `{${escapeBibtex(bibAuthors)}}`])
  }
  fields.push(['title', `{${escapeBibtex(cleanText(details.title))}}`])
  if (container) {
    const fieldName = entryType === 'inproceedings' || entryType === 'incollection' ? 'booktitle' : 'journal'
    fields.push([fieldName, `{${escapeBibtex(container)}}`])
  }
  if (year) fields.push(['year', `{${year}}`])
  if (month) fields.push(['month', BIBTEX_MONTHS[month - 1]])
  if (cleanText(details.volume)) fields.push(['volume', `{${escapeBibtex(cleanText(details.volume))}}`])
  if (cleanText(details.issue)) fields.push(['number', `{${escapeBibtex(cleanText(details.issue))}}`])
  if (cleanText(details.pages)) {
    const normPages = cleanText(details.pages).replace(/\s*[–—-]+\s*/g, '--')
    fields.push(['pages', `{${normPages}}`])
  }
  if (cleanText(details.publisher)) fields.push(['publisher', `{${escapeBibtex(cleanText(details.publisher))}}`])
  if (cleanText(details.location)) fields.push(['address', `{${escapeBibtex(cleanText(details.location))}}`])
  if (cleanText(details.doi)) fields.push(['doi', `{${cleanText(details.doi)}}`])
  if (cleanText(details.url)) fields.push(['url', `{${cleanText(details.url)}}`])

  const body = fields.map(([k, v]) => `  ${k.padEnd(9)} = ${v}`).join(',\n')
  return `@${entryType}{${key},\n${body}\n}`
}

function formatAuthorsApa(authors: ParsedAuthor[]): string {
  if (authors.length === 0) return ''
  const formatOne = (a: ParsedAuthor): string => {
    if (a.isCjk) return a.raw
    const initials = toInitials(a.given, true, true)
    return initials ? `${a.family}, ${initials}` : a.family
  }
  const formatted = authors.map(formatOne)
  if (formatted.length === 1) return formatted[0]
  if (formatted.length <= 20) {
    return `${formatted.slice(0, -1).join(', ')}, & ${formatted[formatted.length - 1]}`
  }
  return `${formatted.slice(0, 19).join(', ')}, ... ${formatted[formatted.length - 1]}`
}

function formatApa(details: PaperDetails): string {
  const parsedAuthors = (details.authors || []).map(parseAuthor).filter((a) => a.raw)
  const authorStr = formatAuthorsApa(parsedAuthors)
  const { year } = parseDate(details.date)
  const title = cleanText(details.title).replace(/\.$/, '')
  const container = cleanText(details.container || details.conference)
  const volume = cleanText(details.volume)
  const issue = cleanText(details.issue)
  const pages = cleanText(details.pages)?.replace(/-/g, '–')
  const doi = cleanText(details.doi)
  const url = cleanText(details.url)

  const parts: string[] = []
  if (authorStr) parts.push(authorStr.endsWith('.') ? authorStr : `${authorStr}.`)
  parts.push(`(${year || 'n.d.'}).`)
  parts.push(`${title}.`)

  if (container) {
    let sourceStr = container
    if (volume) {
      sourceStr += `, ${volume}${issue ? `(${issue})` : ''}`
    }
    if (pages) {
      sourceStr += `, ${pages}`
    }
    parts.push(`${sourceStr}.`)
  } else if (cleanText(details.publisher)) {
    parts.push(`${cleanText(details.publisher)}.`)
  }

  if (doi) {
    parts.push(`https://doi.org/${doi}`)
  } else if (url) {
    parts.push(url)
  }

  return parts.join(' ')
}

export function formatPaperCitation(details: PaperDetails, format: CitationFormat): string {
  switch (format) {
    case 'gbt7714':
      return formatGbt7714(details)
    case 'ieee':
      return formatIeee(details)
    case 'bibtex':
      return formatBibtex(details)
    case 'apa':
      return formatApa(details)
  }
}

export function formatAllCitations(details: PaperDetails): Record<CitationFormat, string> {
  return {
    gbt7714: formatGbt7714(details),
    ieee: formatIeee(details),
    bibtex: formatBibtex(details),
    apa: formatApa(details)
  }
}
