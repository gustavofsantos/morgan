// Text inside shapes (#155): wrapping and placement, with a fixed-width measure (8 px a character).
import { describe, expect, it } from 'vitest'
import { firstLineY, SHAPE_LINE_HEIGHT, wrapLines } from './shapeText'

const measure = (text: string) => Array.from(text).length * 8

describe('shape text', () => {
  it('has no lines for no text, and keeps a short text on one line', () => {
    expect(wrapLines('', 100, measure)).toEqual([])
    expect(wrapLines('Paid?', 100, measure)).toEqual(['Paid?'])
  })

  it('wraps at word boundaries to the width', () => {
    // 100 px fits 12 characters.
    expect(wrapLines('Check stock for the 12 sale SKUs', 100, measure)).toEqual(['Check stock', 'for the 12', 'sale SKUs'])
  })

  it('always breaks on a newline, and keeps blank lines', () => {
    expect(wrapLines('Orders\n\ndatabase', 400, measure)).toEqual(['Orders', '', 'database'])
  })

  it('breaks a word wider than the box by character, without losing any', () => {
    const lines = wrapLines('Supercalifragilistic ok', 80, measure)
    expect(lines.join('')).toBe('Supercalifragilisticok'.slice(0, 20) + 'ok')
    expect(lines.slice(0, -1).every((line) => measure(line) <= 80)).toBe(true)
    expect(lines.at(-1)).toBe('ok')
  })

  it('keeps an emoji whole when it breaks by character', () => {
    expect(wrapLines('🚀🚀🚀🚀', 16, measure)).toEqual(['🚀🚀', '🚀🚀'])
  })

  it('centres the lines on the box, and starts from the top when the text is taller', () => {
    const box = { y: 100, h: 100 }
    expect(firstLineY(box, 1)).toBe(100 + 40 + SHAPE_LINE_HEIGHT / 2)
    expect(firstLineY(box, 2)).toBe(100 + 30 + SHAPE_LINE_HEIGHT / 2)
    expect(firstLineY(box, 6)).toBe(100 + SHAPE_LINE_HEIGHT / 2)
  })
})
