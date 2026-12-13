import fs from 'node:fs'
import type { PaperDetails, PaperDetailsRecord } from '@shared/types'
import { getPaperRecordPath, writePaperRecord } from './vault'

function paperDetailsLocation(vaultPath: string, pdfPath: string): PaperDetailsRecord {
  const dataPath = getPaperRecordPath(vaultPath, pdfPath, 'metadata')
  const stat = fs.statSync(pdfPath)
  return {
    signature: `${stat.size}:${stat.mtimeMs}`,
    dataPath
  }
}

export function loadPaperDetails(vaultPath: string, pdfPath: string): PaperDetailsRecord {
  const record = paperDetailsLocation(vaultPath, pdfPath)
  if (!fs.existsSync(record.dataPath)) return record
  try {
    const saved = JSON.parse(fs.readFileSync(record.dataPath, 'utf-8')) as PaperDetailsRecord
    if (saved.signature === record.signature && saved.details?.title) {
      record.details = saved.details
    }
  } catch {
    // Regenerate details if the saved file cannot be read.
  }
  return record
}

export function savePaperDetails(
  vaultPath: string,
  pdfPath: string,
  signature: string,
  details: PaperDetails
): string {
  const record = paperDetailsLocation(vaultPath, pdfPath)
  if (signature !== record.signature) throw new Error('论文文件已变化，请重新提取。')
  writePaperRecord(record.dataPath, { signature, details })
  return record.dataPath
}

interface CrossrefWork {
  title?: string[]
  author?: { given?: string; family?: string; name?: string }[]
  type?: string
  'container-title'?: string[]
  event?: { name?: string; location?: string; start?: { 'date-parts'?: number[][] } }
  publisher?: string
  published?: { 'date-parts'?: number[][] }
  issued?: { 'date-parts'?: number[][] }
  volume?: string
  issue?: string
  page?: string
  ISBN?: string[]
  ISSN?: string[]
  subject?: string[]
  language?: string
  URL?: string
  resource?: { primary?: { URL?: string } }
  license?: { URL: string }[]
}

export async function lookupPaperDoi(doi: string): Promise<Partial<PaperDetails> | null> {
  if (typeof doi !== 'string' || !/^10\.\d{4,9}\/[-._;()/:A-Z0-9]+$/i.test(doi) || doi.length > 180) return null
  const identifier = doi.split('/').map(encodeURIComponent).join('/')
  try {
    const response = await fetch(`https://api.crossref.org/works/${identifier}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6500)
    })
    if (!response.ok) return null
    const { message: work } = await response.json() as { message?: CrossrefWork }
    if (!work?.title?.[0]) return null

    const dateParts = work.published?.['date-parts']?.[0] || work.issued?.['date-parts']?.[0]
      || work.event?.start?.['date-parts']?.[0]
    const remote: Partial<PaperDetails> = {
      title: work.title[0],
      authors: work.author?.map((author) => author.name || [author.given, author.family].filter(Boolean).join(' ')),
      type: work.type,
      container: work['container-title']?.[0],
      conference: work.event?.name,
      location: work.event?.location,
      publisher: work.publisher,
      date: dateParts?.map((value, index) => index === 0 ? String(value) : String(value).padStart(2, '0')).join('-'),
      volume: work.volume,
      issue: work.issue,
      pages: work.page,
      isbn: work.ISBN,
      issn: work.ISSN,
      keywords: work.subject,
      language: work.language,
      url: work.resource?.primary?.URL || work.URL,
      license: work.license?.[0]?.URL,
      source: 'Crossref'
    }
    return Object.fromEntries(Object.entries(remote).filter(([, value]) => value && (!Array.isArray(value) || value.length)))
  } catch {
    return null
  }
}
