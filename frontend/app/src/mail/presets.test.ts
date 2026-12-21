import { DEFAULT_COMMAND, DEFAULT_OUTPUT } from '@morgan/client'
import { describe, expect, it } from 'vitest'

import { PRESETS, outputOf, presetOf } from './presets'

describe('command presets', () => {
  it('knows the preset a command came from, and none once it was changed', () => {
    expect(presetOf(DEFAULT_COMMAND, DEFAULT_OUTPUT)?.label).toBe('Claude Code')
    expect(presetOf(`${DEFAULT_COMMAND} --verbose`, DEFAULT_OUTPUT)).toBeNull()
    expect(presetOf(DEFAULT_COMMAND, { ...DEFAULT_OUTPUT, answer: 'text' })).toBeNull()
  })

  it('puts every value in a variable, never in the command text', () => {
    for (const preset of PRESETS) expect(preset.command).toMatch(/"\$MORGAN_PROMPT(_FULL)?"/)
  })

  it('reads the output fields, trimmed, with JSON when the format is unknown', () => {
    const fields: Record<string, string> = { format: 'yaml', answer: ' result ', session: '', failed: 'is_error' }
    expect(outputOf((name) => fields[name] ?? '')).toEqual({ format: 'json', answer: 'result', session: '', failed: 'is_error' })
    expect(outputOf((name) => (name === 'format' ? 'text' : '')).format).toBe('text')
  })
})
