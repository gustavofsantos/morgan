// Editing board text (#157): list commands and rules, the edit machine and the Text tool, without a DOM editor.
import { EditorState, TextSelection } from 'prosemirror-state'
import { describe, expect, it } from 'vitest'
import { createActor } from 'xstate'
import { NO_KEYS, type ToolPoint } from '../interaction/contract'
import { textBox, textTool } from '../interaction/textTool'
import { viewportMachine } from '../viewport'
import { blocksOfDoc, docOf } from './editorSchema'
import { backspaceToParagraph, exitEmptyItem, LIST_RULES, splitItem } from './editorPlugins'
import { textEditMachine } from './textEditMachine'
import type { TextBlock } from './blocks'

function stateAt(blocks: TextBlock[], pos: number) {
  const state = EditorState.create({ doc: docOf(blocks) })
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}
const run = (command: typeof splitItem, state: EditorState) => {
  let next = state
  const handled = command(state, (tr) => { next = state.apply(tr) })
  return { handled, blocks: blocksOfDoc(next.doc) }
}

describe('list editing', () => {
  it('continues a list on Enter, unchecked, and ends it on an empty item', () => {
    const checked = stateAt([{ type: 'check', checked: true, runs: [{ text: 'Banner' }] }], 7)
    expect(run(splitItem, checked).blocks).toEqual([{ type: 'check', checked: true, runs: [{ text: 'Banner' }] }, { type: 'check', checked: false, runs: [] }])
    expect(run(exitEmptyItem, stateAt([{ type: 'bullet', runs: [] }], 1)).blocks).toEqual([{ type: 'paragraph', runs: [] }])
    expect(run(exitEmptyItem, checked).handled).toBe(false)
  })
  it('turns a list item back into a paragraph with Backspace at its start', () => {
    expect(run(backspaceToParagraph, stateAt([{ type: 'ordered', runs: [{ text: 'One' }] }], 1)).blocks).toEqual([{ type: 'paragraph', runs: [{ text: 'One' }] }])
    expect(run(backspaceToParagraph, stateAt([{ type: 'paragraph', runs: [{ text: 'One' }] }], 1)).handled).toBe(false)
  })
  it('starts lists from "- ", "1. " and "[] "', () => {
    for (const [typed, type] of [['- ', 'bullet'], ['1. ', 'ordered'], ['[] ', 'check']] as const) {
      const state = stateAt([{ type: 'paragraph', runs: [{ text: typed }] }], 1 + typed.length)
      // InputRule keeps its pattern and handler internal; the plugin calls them as these.
      type Rule = { match: RegExp; handler: (s: EditorState, m: RegExpMatchArray, start: number, end: number) => { doc: EditorState['doc'] } | null }
      const rule = (LIST_RULES as unknown as Rule[]).find((candidate) => candidate.match.test(typed))!
      const tr = rule.handler(state, rule.match.exec(typed)!, 1, 1 + typed.length)
      expect(tr && blocksOfDoc(tr.doc)[0].type).toBe(type)
    }
  })
})

describe('text edit machine', () => {
  it('steps the size, aligns, and finishes once', () => {
    const edit = createActor(textEditMachine, { input: { size: 16, align: 'left' } }).start()
    edit.send({ type: 'STEP_SIZE', up: true })
    edit.send({ type: 'ALIGN', align: 'right' })
    edit.send({ type: 'FINISH' })
    edit.send({ type: 'STEP_SIZE', up: true })
    expect(edit.getSnapshot().context).toEqual({ size: 20, align: 'right', finished: true })
  })
})

describe('Text tool', () => {
  const at = (x: number, y: number): ToolPoint => ({ screen: { x, y }, world: { x, y } })
  function tool() {
    const viewport = createActor(viewportMachine, { input: { view: { x: 0, y: 0, scale: 1 } } }).start()
    viewport.send({ type: 'SELECT_TOOL', tool: 'text' })
    const placed: unknown[] = []
    viewport.on('placeText', (event) => placed.push(event))
    return { viewport, placed, actor: createActor(textTool, { input: { viewport } }).start() }
  }
  it('places text at a click, its first line centred on the press', () => {
    const { actor, placed, viewport } = tool()
    actor.send({ type: 'tool.down', at: at(100, 100), hit: { kind: 'canvas' }, keys: NO_KEYS })
    actor.send({ type: 'tool.move', at: at(101, 100), keys: NO_KEYS })
    actor.send({ type: 'tool.up', at: at(101, 100), hit: { kind: 'canvas' }, keys: NO_KEYS })
    expect(placed).toEqual([{ type: 'placeText', at: { x: 100, y: 100 - 11.2 }, width: null }])
    expect(viewport.getSnapshot().context.tool).toBe('pointer')
  })
  it('sets a width with a drag, showing it while dragging, and cancels cleanly', () => {
    const { actor, placed, viewport } = tool()
    actor.send({ type: 'tool.down', at: at(300, 100), hit: { kind: 'canvas' }, keys: NO_KEYS })
    actor.send({ type: 'tool.move', at: at(100, 140), keys: NO_KEYS })
    expect(viewport.getSnapshot().context.textDraft).toMatchObject({ x: 100, w: 200 })
    actor.send({ type: 'tool.cancel' })
    expect(viewport.getSnapshot().context.textDraft).toBeNull()
    actor.send({ type: 'tool.down', at: at(100, 100), hit: { kind: 'canvas' }, keys: NO_KEYS })
    actor.send({ type: 'tool.move', at: at(110, 100), keys: NO_KEYS })
    actor.send({ type: 'tool.up', at: at(110, 100), hit: { kind: 'canvas' }, keys: NO_KEYS })
    expect(placed).toEqual([{ type: 'placeText', at: { x: 100, y: 100 - 11.2 }, width: 40 }])
    expect(textBox({ x: 0, y: 0 }, { x: 500, y: 0 }).w).toBe(500)
    actor.send({ type: 'tool.down', at: at(0, 0), hit: { kind: 'canvas' }, keys: NO_KEYS })
    actor.send({ type: 'tool.cancel' })
    expect(actor.getSnapshot().value).toBe('idle')
  })
})
