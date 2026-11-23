import { describe, expect, it } from 'vitest'
import { DEFAULT_STYLE, PALETTE, PALETTE_FALLBACK, resolveStyle, styleFields } from './shapePalette'

describe('shape style', () => {
  it('defaults a shape, and a sticky to the post-it colours', () => {
    expect(resolveStyle(undefined, 'rectangle')).toEqual(DEFAULT_STYLE)
    expect(resolveStyle({}, 'diamond')).toEqual(DEFAULT_STYLE)
    expect(resolveStyle(undefined, 'sticky')).toMatchObject({ fill: 'yellow', stroke: 'yellow' })
  })

  it('takes every part the record names', () => {
    const style = resolveStyle({ fill: 'none', stroke: 'red', stroke_width: 6, dash: 'dotted', opacity: 0.5 }, 'ellipse')
    expect(style).toEqual({ fill: 'none', stroke: 'red', strokeWidth: 6, dash: 'dotted', opacity: 0.5 })
  })

  it('falls back per part for a value a newer build wrote', () => {
    const style = resolveStyle({ fill: 'magenta', stroke: 'blue', stroke_width: 3, dash: 'wavy', opacity: 0 }, 'rectangle')
    expect(style).toEqual({ ...DEFAULT_STYLE, stroke: 'blue' })
    expect(resolveStyle('red', 'rectangle')).toEqual(DEFAULT_STYLE)
    expect(resolveStyle({ stroke: 'none' }, 'rectangle').stroke).toBe('neutral')
  })

  it('writes only what differs from the shape’s default, and reads it back', () => {
    const style = resolveStyle({ fill: 'green', dash: 'dashed' }, 'rectangle')
    expect(styleFields(style, 'rectangle')).toEqual({ fill: 'green', dash: 'dashed' })
    expect(styleFields(resolveStyle(undefined, 'sticky'), 'sticky')).toEqual({})
    expect(styleFields(resolveStyle(undefined, 'sticky'), 'rectangle')).toEqual({ fill: 'yellow', stroke: 'yellow' })
  })

  it('has a light colour pair for every palette name', () => {
    for (const name of PALETTE) expect(PALETTE_FALLBACK[name].fill).toMatch(/^#[0-9a-f]{6}$/)
    expect(Object.keys(PALETTE_FALLBACK).toSorted()).toEqual(PALETTE.toSorted())
  })
})
