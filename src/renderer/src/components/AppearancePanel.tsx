import React, { useEffect, useState } from 'react'
import { Monitor, Moon, Save, Sun, Trash2 } from 'lucide-react'
import type {
  AppearanceSettings,
  ColorPaletteId,
  CustomThemePreset,
  ThemeColors,
  ThemeMode
} from '@shared/types'
import { normalizeHex, THEME_PRESETS } from '../utils/appearance'

const MODES = [
  { id: 'system', label: '跟随系统', icon: Monitor },
  { id: 'light', label: '浅色', icon: Sun },
  { id: 'dark', label: '深色', icon: Moon }
] as const

const CONTRAST_OPTIONS = [
  { id: 'default', label: '默认' },
  { id: 'strong', label: '增强' }
] as const

const COLOR_FIELDS: ReadonlyArray<{ key: keyof ThemeColors; label: string }> = [
  { key: 'background', label: '背景色' },
  { key: 'foreground', label: '文字色' },
  { key: 'accent', label: '强调色' }
]

const GROUP_CLASS = 'overflow-hidden rounded-2xl border border-obsidian-border bg-obsidian-secondary'
const ROW_CLASS = 'flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2'
const SEGMENT_CLASS = 'inline-flex flex-wrap gap-0.5 rounded-lg border border-obsidian-border bg-obsidian-bg p-0.5 text-xs'
const getSegmentClass = (selected: boolean) =>
  `flex items-center gap-1.5 rounded-md px-2.5 py-1.5 ${
    selected
      ? 'bg-obsidian-accent/15 font-semibold text-obsidian-text'
      : 'text-obsidian-muted hover:bg-obsidian-hover hover:text-obsidian-text'
  }`

function ColorField({
  id,
  label,
  value,
  onChange
}: {
  id: string
  label: string
  value: string
  onChange: (hex: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])

  const commit = (input: string) => {
    const next = normalizeHex(input) ?? value
    setDraft(next)
    if (next !== value) onChange(next)
  }

  return (
    <div className={ROW_CLASS}>
      <label htmlFor={id}>{label}</label>
      <div className="flex items-center gap-2 rounded-lg border border-obsidian-border bg-obsidian-bg px-2 py-1.5 focus-within:border-obsidian-accent">
        <input
          type="color"
          value={value}
          aria-label={`${label}取色器`}
          onChange={(event) => commit(event.currentTarget.value)}
          className="h-5 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
        />
        <input
          id={id}
          type="text"
          aria-invalid={normalizeHex(draft) === null}
          autoComplete="off"
          spellCheck={false}
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={(event) => commit(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.currentTarget.blur()
            }
            if (event.key === 'Escape') {
              event.stopPropagation()
              setDraft(value)
            }
          }}
          className="w-[8ch] bg-transparent font-mono text-xs uppercase outline-none aria-invalid:text-rose-500"
        />
      </div>
    </div>
  )
}

/** 「保存为我的主题」输入行：给当前配色起个名字存成可复用的预设 */
function SavePresetRow({ mode, onSave }: { mode: ThemeMode; onSave: (name: string) => void }) {
  const [name, setName] = useState('')
  const fallback = mode === 'light' ? '我的浅色主题' : '我的深色主题'
  const submit = () => {
    onSave(name.trim() || fallback)
    setName('')
  }

  return (
    <div className={ROW_CLASS}>
      <div className="min-w-0">保存为我的主题</div>
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={name}
          maxLength={24}
          placeholder={mode === 'light' ? '浅色主题名称' : '深色主题名称'}
          onChange={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              submit()
            }
          }}
          className="w-32 rounded-lg border border-obsidian-border bg-obsidian-bg px-2.5 py-1.5 text-xs outline-none focus:border-obsidian-accent"
        />
        <button
          type="button"
          onClick={submit}
          title="保存当前配色为我的主题"
          className="flex items-center gap-1 rounded-lg bg-obsidian-accent px-2.5 py-1.5 text-xs font-medium text-white hover:bg-obsidian-accentHover"
        >
          <Save size={13} />
          保存
        </button>
      </div>
    </div>
  )
}

export function AppearancePanel({
  appearance,
  onChange
}: {
  appearance: AppearanceSettings
  onChange: (next: AppearanceSettings) => void
}) {
  const customPresets = appearance.customPresets ?? []

  const renderProfile = (mode: ThemeMode, title: string) => {
    const profile = appearance[mode]
    const colors = profile.colors ?? THEME_PRESETS[profile.preset].colors
    const builtinPresets = Object.entries(THEME_PRESETS).filter(([, preset]) => preset.mode === mode)
    const modeCustomPresets = customPresets.filter((preset) => preset.mode === mode)
    const activeCustom = modeCustomPresets.find((preset) => preset.id === profile.customId)
    const selectValue = activeCustom ? activeCustom.id : profile.colors ? 'custom' : profile.preset

    const savePreset = (name: string) => {
      const custom: CustomThemePreset = {
        id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: name.slice(0, 24),
        mode,
        colors: { ...colors }
      }
      onChange({
        ...appearance,
        customPresets: [...customPresets, custom],
        [mode]: { preset: profile.preset, colors: { ...colors }, customId: custom.id }
      })
    }

    const removeActivePreset = () => {
      if (!activeCustom) return
      onChange({
        ...appearance,
        customPresets: customPresets.filter((preset) => preset.id !== activeCustom.id),
        [mode]: { preset: profile.preset }
      })
    }

    return (
      <section key={mode} aria-labelledby={`theme-${mode}-heading`}>
        <h3 id={`theme-${mode}-heading`} className="mb-2 px-1 text-sm font-semibold">{title}</h3>
        <div className={`${GROUP_CLASS} divide-y divide-obsidian-border/70`}>
          <div className={ROW_CLASS}>
            <label htmlFor={`theme-${mode}-preset`}>预设</label>
            <div className="flex items-center gap-1.5">
              <select
                id={`theme-${mode}-preset`}
                value={selectValue}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  const custom = modeCustomPresets.find((preset) => preset.id === value)
                  if (custom) {
                    onChange({
                      ...appearance,
                      [mode]: { preset: profile.preset, colors: { ...custom.colors }, customId: custom.id }
                    })
                    return
                  }
                  if (value === 'custom') return
                  onChange({
                    ...appearance,
                    [mode]: { preset: value as ColorPaletteId }
                  })
                }}
                className="w-40 rounded-lg border border-obsidian-border bg-obsidian-bg px-2.5 py-1.5 text-xs"
              >
                {profile.colors && !activeCustom && (
                  <option value="custom" disabled>自定义（未保存）</option>
                )}
                <optgroup label="内置配色">
                  {builtinPresets.map(([id, preset]) => (
                    <option key={id} value={id}>{preset.label}</option>
                  ))}
                </optgroup>
                {modeCustomPresets.length > 0 && (
                  <optgroup label="我的主题">
                    {modeCustomPresets.map((preset) => (
                      <option key={preset.id} value={preset.id}>{preset.name}</option>
                    ))}
                  </optgroup>
                )}
              </select>
              {activeCustom && (
                <button
                  type="button"
                  onClick={removeActivePreset}
                  title={`删除「${activeCustom.name}」`}
                  aria-label={`删除「${activeCustom.name}」`}
                  className="rounded-lg border border-obsidian-border p-1.5 text-obsidian-muted hover:bg-obsidian-hover hover:text-rose-400"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>
          {COLOR_FIELDS.map(({ key, label }) => (
            <ColorField
              key={key}
              id={`theme-${mode}-${key}`}
              label={label}
              value={colors[key]}
              onChange={(value) =>
                onChange({
                  ...appearance,
                  [mode]: { preset: profile.preset, colors: { ...colors, [key]: value } }
                })
              }
            />
          ))}
          <SavePresetRow mode={mode} onSave={savePreset} />
        </div>
      </section>
    )
  }

  return (
    <div className="space-y-5 text-sm text-obsidian-text">
      <div className={`${GROUP_CLASS} divide-y divide-obsidian-border/70`}>
        <div className={ROW_CLASS}>
          <span>主题模式</span>
          <div role="group" aria-label="主题模式" className={SEGMENT_CLASS}>
            {MODES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={appearance.mode === id}
                className={getSegmentClass(appearance.mode === id)}
                onClick={() => onChange({ ...appearance, mode: id })}
              >
                <Icon size={13} aria-hidden />
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className={ROW_CLASS}>
          <span>对比度</span>
          <div role="group" aria-label="对比度" className={SEGMENT_CLASS}>
            {CONTRAST_OPTIONS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={appearance.contrast === id}
                className={getSegmentClass(appearance.contrast === id)}
                onClick={() => onChange({ ...appearance, contrast: id })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {renderProfile('light', '浅色主题')}
        {renderProfile('dark', '深色主题')}
      </div>
    </div>
  )
}
