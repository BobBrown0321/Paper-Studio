import fs from 'node:fs'
import type { PaperWorkspacePreferences } from '@shared/types'
import { getPaperRecordPath, writePaperRecord } from './vault'

function sanitize(value: unknown): PaperWorkspacePreferences {
  if (!value || typeof value !== 'object') return {}
  const { translationView, rightTab, sidebarTab } = value as PaperWorkspacePreferences
  const preferences: PaperWorkspacePreferences = {}
  if (
    translationView === 'pdf' ||
    translationView === 'md' ||
    translationView === 'summary' ||
    translationView === 'notes'
  ) {
    preferences.translationView = translationView
  }
  if (
    rightTab === 'gemini' ||
    rightTab === 'deepseek' ||
    rightTab === 'claude' ||
    rightTab === 'chatgpt' ||
    rightTab === 'agy' ||
    rightTab === 'codex' ||
    rightTab === 'api' ||
    rightTab === 'notes'
  ) {
    preferences.rightTab = rightTab
  }
  if (sidebarTab === 'files' || sidebarTab === 'outline' || sidebarTab === 'annotations') {
    preferences.sidebarTab = sidebarTab
  }
  return preferences
}

function readWorkspace(file: string): PaperWorkspacePreferences {
  try {
    return sanitize(JSON.parse(fs.readFileSync(file, 'utf-8')))
  } catch {
    return {}
  }
}

export function loadPaperWorkspace(vaultPath: string, pdfPath: string): PaperWorkspacePreferences {
  return readWorkspace(getPaperRecordPath(vaultPath, pdfPath, 'workspace'))
}

export function savePaperWorkspace(vaultPath: string, pdfPath: string, patch: unknown): void {
  const file = getPaperRecordPath(vaultPath, pdfPath, 'workspace')
  const changes = sanitize(patch)
  if (Object.keys(changes).length > 0) writePaperRecord(file, { ...readWorkspace(file), ...changes })
}
