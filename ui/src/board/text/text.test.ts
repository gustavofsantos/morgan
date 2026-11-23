// Board text (#157): reading blocks, layout, patches and the editor's doc conversion, with a measure
// that gives every character the same advance so positions are exact.
import { describe, expect, it } from 'vitest'
import { alignOf, blocksOf, colorOf, fontOf, isEmpty, linkOf, plainText, sizeOf, stepSize, type TextBlock } from './blocks'
import { blocksOfDoc, docOf } from './editorSchema'
import { layoutText, LIST_INDENT, type Measure } from './layout'
import { canvasMeasure } from './measure'
import { measuredBox, textContentPatch, textPlacementPatch, textResizePatch } from './textPatches'

/** 10 px per character at 16 px (scaled with the font size), ascent 12 and descent 4 at 16 px. */
const mono: Measure = {
  width: (font, text) => [...text].length * Number.parseFloat(/(\d+(?:\.\d+)?)px/u.exec(font)?.[1] ?? '16') * 0.625,
  metrics: (size) => ({ ascent: size * 0.75, descent: size * 0.25 }),
}
const para = (text: string, marks?: TextBlock['runs'][number]['marks']): TextBlock => ({ type: 'paragraph', runs: [marks ? { text, marks } : { text }] })
const style = (blocks: TextBlock[], size = 16) => ({ blocks, size, align: 'left' as const })

describe('reading blocks', () => {
  it('keeps what this build knows and drops the rest', () => {
    const blocks = blocksOf([
      { type: 'heading', runs: [{ text: 'Sale', marks: ['bold', 'underline', { color: 'pink' }, { color: 'red' }, { link: 'https://example.com' }] }, { words: 'x' }] },
      { type: 'check', checked: true, runs: [] },
      'nonsense',
    ])
    expect(blocks).toEqual([
      { type: 'paragraph', runs: [{ text: 'Sale', marks: ['bold', { color: 'red' }, { link: 'https://example.com' }] }] },
      { type: 'check', checked: true, runs: [] },
    ])
    expect(colorOf(blocks[0].runs[0])).toBe('red')
    expect(linkOf(blocks[0].runs[0])).toBe('https://example.com')
    expect(blocksOf(undefined)).toEqual([{ type: 'paragraph', runs: [] }])
    expect([sizeOf(2), sizeOf(32), alignOf('justify'), alignOf('center')]).toEqual([16, 32, 'left', 'center'])
  })
  it('reads plain text, emptiness, fonts and size steps', () => {
    const blocks: TextBlock[] = [para('Summer sale'), { type: 'bullet', runs: [{ text: 'Banner' }] }]
    expect(plainText(blocks)).toBe('Summer sale\nBanner')
    expect(isEmpty([para('')])).toBe(true)
    expect(isEmpty(blocks)).toBe(false)
    expect(fontOf({ text: 'a', marks: ['bold', 'italic'] }, 20)).toMatch(/^italic 600 20px 'Inter/u)
    expect(fontOf({ text: 'a', marks: ['code'] }, 20)).toMatch(/^400 18px 'JetBrains/u)
    expect([stepSize(16, true), stepSize(16, false), stepSize(17, false), stepSize(96, true), stepSize(12, false)]).toEqual([20, 14, 16, 96, 12])
  })
})

describe('layout', () => {
  it('runs a line at its natural width without a set width', () => {
    const layout = layoutText(style([para('Summer sale'), para('')]), null, mono)
    expect(layout.width).toBe(110)
    expect(layout.height).toBe(Math.ceil(2 * 16 * 1.4))
    expect(layout.lines[0].pieces.map((piece) => [piece.text, piece.x])).toEqual([['Summer', 0], ['sale', 70]])
    expect(layout.lines[0].baseline).toBeCloseTo((22.4 - 16) / 2 + 12)
  })
  it('wraps at the width, hangs spaces, keeps touching segments together and splits a long word', () => {
    const layout = layoutText(style([para('Pay $60 at 9:00 today, well-known supercalifragilistic')]), 100, mono)
    // Words joined by '|': "$60" and "9:00" stay whole, "well-" may end a line, the long word is split.
    const lines = layout.lines.map((line) => line.pieces.map((piece) => piece.text).join('|'))
    expect(lines).toEqual(['Pay|$60|at', '9:00', 'today,', 'well-|known', 's|u|p|e|r|c|a|l|i|f', 'r|a|g|i|l|i|s|t|i|c'])
  })
  it('indents lists with their markers, numbering ordered runs, and aligns', () => {
    const blocks: TextBlock[] = [
      { type: 'ordered', runs: [{ text: 'One' }] },
      { type: 'ordered', runs: [{ text: 'Two' }] },
      para('Gap'),
      { type: 'ordered', runs: [{ text: 'One' }] },
      { type: 'check', checked: true, runs: [{ text: 'Done' }] },
      { type: 'bullet', runs: [{ text: 'Dot' }] },
    ]
    const layout = layoutText(style(blocks), 200, mono)
    expect(layout.lines.map((line) => line.marker?.label ?? null)).toEqual(['1.', '2.', null, '1.', '•', '•'])
    expect(layout.lines[4].marker).toEqual({ kind: 'check', label: '•', checked: true })
    expect(layout.lines[0].pieces[0].x).toBe(16 * LIST_INDENT)
    const centred = layoutText({ blocks: [para('Sale')], size: 16, align: 'center' }, 100, mono)
    expect(centred.lines[0].pieces[0].x).toBe(30)
    const right = layoutText({ blocks: [para('Sale')], size: 16, align: 'right' }, 100, mono)
    expect(right.lines[0].pieces[0].x).toBe(60)
  })
  it('carries marks to pieces', () => {
    const layout = layoutText(style([{ type: 'paragraph', runs: [{ text: 'off', marks: ['strike', 'code', { color: 'red' }, { link: 'https://example.com' }] }] }]), null, mono)
    expect(layout.lines[0].pieces[0]).toMatchObject({ strike: true, code: true, color: 'red', link: true })
  })
  it('estimates without a canvas', () => {
    const estimate = canvasMeasure(null)
    expect(estimate.width('400 16px Inter', 'abcd')).toBeCloseTo(4 * 16 * 0.55)
    expect(estimate.width('400 16px Inter', 'abcd')).toBeCloseTo(4 * 16 * 0.55)
    expect(estimate.metrics(10)).toEqual({ ascent: 9.7, descent: 2.4 })
  })
})

describe('text patches', () => {
  const record = (fields: Record<string, unknown>) => ({ id: 't1', type: 'text', fields: { x: 0, y: 0, z: 'a0', ...fields } })
  it('places empty text, wrapping when a width was dragged', () => {
    const free = textPlacementPatch({ id: 't1', at: { x: 5, y: 6 }, width: null, z: 'a0', createdAt: 1 })
    expect(free.set).toMatchObject({ x: 5, y: 6, blocks: [{ type: 'paragraph', runs: [] }] })
    expect(free.set.wrap).toBeUndefined()
    expect(textPlacementPatch({ id: 't1', at: { x: 0, y: 0 }, width: 200, z: 'a0', createdAt: 1 }).set).toMatchObject({ wrap: true, w: 200 })
  })
  it('sets words, size and alignment with the box they need, and nothing when nothing changes', () => {
    const blocks = [para('Summer sale')]
    const box = measuredBox({ blocks, size: 16, align: 'left', wrap: false, w: 1 })
    const patch = textContentPatch(record({ blocks: [para('')], w: 1, h: 23 }), { blocks, size: 24, align: 'center' })
    expect(patch?.set).toMatchObject({ blocks, size: 24, align: 'center' })
    expect(textContentPatch(record({ blocks, w: box.w, h: box.h }), { blocks })).toBeUndefined()
    expect(textContentPatch({ id: 's', type: 'shape', fields: {} }, { blocks })).toBeUndefined()
  })
  it('rewraps on a resize that changes the ratio, and scales the font when it keeps it', () => {
    const blocks = [para('Summer sale starts Friday')]
    const base = record({ blocks, w: 200, h: 23, size: 16 })
    const rewrap = textResizePatch(base, { x: 0, y: 0, w: 100, h: 23 })
    expect(rewrap?.set).toMatchObject({ wrap: true, w: 100 })
    const scaled = textResizePatch(base, { x: 0, y: 0, w: 400, h: 46 })
    expect(scaled?.set).toMatchObject({ size: 32 })
    expect(textResizePatch({ id: 's', type: 'shape', fields: {} }, { x: 0, y: 0, w: 1, h: 1 })).toBeUndefined()
  })
})

describe('editor doc', () => {
  it('round-trips blocks through ProseMirror', () => {
    const blocks: TextBlock[] = [
      { type: 'paragraph', runs: [{ text: '20% off', marks: ['bold', { color: 'red' }] }, { text: ' for members, ' }, { text: 'rules', marks: ['italic', 'strike', 'code', { link: 'https://example.com/rules' }] }] },
      { type: 'check', checked: true, runs: [{ text: 'Banner' }] },
      { type: 'ordered', runs: [{ text: 'Publish' }] },
      { type: 'bullet', runs: [] },
      para(''),
    ]
    const back = blocksOfDoc(docOf(blocks))
    expect(back.slice(0, 3)).toEqual(blocks.slice(0, 3))
    expect(back.slice(3)).toEqual([{ type: 'bullet', runs: [] }, { type: 'paragraph', runs: [] }])
  })
})
