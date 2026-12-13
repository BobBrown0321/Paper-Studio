export function formatShortcutFromEvent(e: KeyboardEvent): string | null {
  const key = e.key
  if (key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta') {
    return null
  }

  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')

  let mainKey = key
  if (mainKey === ' ') mainKey = 'Space'
  else if (mainKey.length === 1) mainKey = mainKey.toUpperCase()

  // Also normalize e.code digits/letters when Shift/Alt transforms characters (e.g. Shift+1 -> !)
  if (e.code.startsWith('Digit') && parts.length > 0) {
    mainKey = e.code.slice(5)
  } else if (e.code.startsWith('Key') && parts.length > 0) {
    mainKey = e.code.slice(3).toUpperCase()
  } else if (e.code === 'Backslash') {
    mainKey = '\\'
  }

  parts.push(mainKey)
  return parts.join('+')
}

export function matchesShortcut(e: KeyboardEvent, shortcut?: string): boolean {
  if (!shortcut || !shortcut.trim()) return false
  const actual = formatShortcutFromEvent(e)
  if (!actual) return false
  return actual.toLowerCase() === shortcut.trim().toLowerCase()
}
