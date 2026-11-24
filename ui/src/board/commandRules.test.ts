import { expect, test } from 'vitest'
import { archiveCommand, doubleClickAction, edgeSelectCommand, enterCommand, escapeClearsSelection, historyCommand, selectAllCommand, type BoardState, type KeyFacts } from './commandRules'

const key = (over: Partial<KeyFacts>): KeyFacts => ({
  key: 'Enter', repeat: false, meta: false, ctrl: false, alt: false, shift: false,
  defaultPrevented: false, inTextField: false, inControl: false, ...over,
})
const postit = { id: 'p', kind: 'postit' as const, contentId: 'c', x: 0, y: 0, w: 1, h: 1, mode: 'minimized' as const, z: 'a', contentLoaded: true }
const doc = { ...postit, id: 'd', kind: 'doc' as const }
const state = (over: Partial<BoardState> = {}): BoardState => ({
  tool: 'pointer', spaceHeld: false, nodeIds: [], nodesIdle: true, editingNodeId: null,
  selectedEdgeId: null, editingEdgeId: null, edgeExists: false,
  node: (id) => ({ p: postit, d: doc })[id as 'p' | 'd'], ...over,
})

test('Enter edits the selected edge first, then a single selected post-it', () => {
  expect(enterCommand(key({}), state({ selectedEdgeId: 'e', edgeExists: true, nodeIds: ['p'] }))).toEqual({ type: 'EDIT_EDGE', id: 'e' })
  expect(enterCommand(key({}), state({ nodeIds: ['p'] }))).toEqual({ type: 'EDIT_POSTIT', id: 'p' })
})

test('Enter edits the text of a single selected shape, whatever its content', () => {
  const shape = { ...postit, id: 's', kind: 'shape' as const, contentLoaded: false }
  const withShape = (nodeIds: string[]) => state({ nodeIds, node: (id) => ({ s: shape, p: postit, d: doc })[id as 's' | 'p' | 'd'] })
  expect(enterCommand(key({}), withShape(['s']))).toEqual({ type: 'EDIT_SHAPE', id: 's' })
  expect(enterCommand(key({}), withShape(['s', 'p']))).toBeNull()
  expect(doubleClickAction({ onChrome: false, nodeId: 's', onDocHeader: false }, { ...withShape([]), tool: 'pointer' })).toEqual({ type: 'EDIT_SHAPE', id: 's' })
})

test('Enter ignores docs, multi-selection, controls, repeats and modifiers', () => {
  expect(enterCommand(key({}), state({ nodeIds: ['d'] }))).toBeNull()
  expect(enterCommand(key({}), state({ nodeIds: ['p', 'd'] }))).toBeNull()
  expect(enterCommand(key({ inControl: true }), state({ nodeIds: ['p'] }))).toBeNull()
  expect(enterCommand(key({ repeat: true }), state({ nodeIds: ['p'] }))).toBeNull()
  expect(enterCommand(key({ meta: true }), state({ nodeIds: ['p'] }))).toBeNull()
  expect(enterCommand(key({}), state({ nodeIds: ['p'], editingNodeId: 'p' }))).toBeNull()
})

test('Delete archives selected nodes and edge; nothing selected does nothing', () => {
  expect(archiveCommand(key({ key: 'Delete' }), state({ nodeIds: ['p'], selectedEdgeId: 'e' })))
    .toEqual({ type: 'ARCHIVE', nodeIds: ['p'], connectionIds: ['e'] })
  expect(archiveCommand(key({ key: 'Backspace' }), state())).toBeNull()
})

test('Delete is blocked while editing, mid-gesture or in a text field', () => {
  const selected = { nodeIds: ['p'] }
  expect(archiveCommand(key({ key: 'Delete' }), state({ ...selected, editingNodeId: 'p' }))).toBeNull()
  expect(archiveCommand(key({ key: 'Delete' }), state({ ...selected, editingEdgeId: 'e' }))).toBeNull()
  expect(archiveCommand(key({ key: 'Delete' }), state({ ...selected, nodesIdle: false }))).toBeNull()
  expect(archiveCommand(key({ key: 'Delete', inTextField: true }), state(selected))).toBeNull()
})

test('Cmd/Ctrl+Z undoes a board edit and Shift redoes it; a text field keeps its own undo', () => {
  expect(historyCommand(key({ key: 'z', ctrl: true }))).toEqual({ type: 'UNDO' })
  expect(historyCommand(key({ key: 'z', meta: true, repeat: true }))).toEqual({ type: 'UNDO' })
  expect(historyCommand(key({ key: 'Z', meta: true, shift: true }))).toEqual({ type: 'REDO' })
  expect(historyCommand(key({ key: 'z', ctrl: true, inTextField: true }))).toBeNull()
  expect(historyCommand(key({ key: 'z' }))).toBeNull()
  expect(historyCommand(key({ key: 'z', ctrl: true, alt: true }))).toBeNull()
  expect(historyCommand(key({ key: 'y', ctrl: true }))).toBeNull()
  expect(archiveCommand(key({ key: 'z', ctrl: true }), state())).toBeNull()
})

test('double-click opens a minimized doc from anywhere, an expanded one from its header, and edits a post-it', () => {
  const facts = { onChrome: false, nodeId: 'd', onDocHeader: false }
  expect(doubleClickAction(facts, state())).toEqual({ type: 'OPEN_FOCUS', id: 'd' })
  const expanded = state({ node: (id) => (id === 'd' ? { ...doc, mode: 'expanded' as const } : undefined) })
  expect(doubleClickAction(facts, expanded)).toBeNull()
  expect(doubleClickAction({ ...facts, onDocHeader: true }, expanded)).toEqual({ type: 'OPEN_FOCUS', id: 'd' })
  expect(doubleClickAction({ ...facts, nodeId: 'p' }, state())).toEqual({ type: 'EDIT_POSTIT', id: 'p' })
})

test('double-click is ignored on chrome, other tools and while space is held', () => {
  const facts = { onChrome: false, nodeId: 'p', onDocHeader: false }
  expect(doubleClickAction({ ...facts, onChrome: true }, state())).toBeNull()
  expect(doubleClickAction(facts, state({ tool: 'hand' }))).toBeNull()
  expect(doubleClickAction(facts, state({ spaceHeld: true }))).toBeNull()
  expect(doubleClickAction({ ...facts, nodeId: undefined }, state())).toBeNull()
})

test('edges are selected or edited only with the pointer tool and no space pan', () => {
  expect(edgeSelectCommand('e', false, state())).toEqual({ type: 'SELECT_EDGE', id: 'e', edit: false })
  expect(edgeSelectCommand('e', true, state())).toEqual({ type: 'SELECT_EDGE', id: 'e', edit: true })
  expect(edgeSelectCommand('e', false, state({ tool: 'connection' }))).toBeNull()
  expect(edgeSelectCommand('e', false, state({ spaceHeld: true }))).toBeNull()
})

test('⌘A or Ctrl+A selects everything, but not in a text field or with other modifiers', () => {
  expect(selectAllCommand(key({ key: 'a', meta: true }))).toEqual({ type: 'SELECT_ALL' })
  expect(selectAllCommand(key({ key: 'A', ctrl: true }))).toEqual({ type: 'SELECT_ALL' })
  expect(selectAllCommand(key({ key: 'a' }))).toBeNull()
  expect(selectAllCommand(key({ key: 'a', meta: true, inTextField: true }))).toBeNull()
  expect(selectAllCommand(key({ key: 'a', meta: true, shift: true }))).toBeNull()
  expect(selectAllCommand(key({ key: 'a', meta: true, defaultPrevented: true }))).toBeNull()
})

test('Escape clears selected items only when it has nothing else to do', () => {
  const facts = { ...state({ nodeIds: ['p'] }), gesture: false }
  expect(escapeClearsSelection(facts)).toBe(true)
  expect(escapeClearsSelection({ ...facts, gesture: true })).toBe(false)
  expect(escapeClearsSelection({ ...facts, tool: 'postit' })).toBe(false)
  expect(escapeClearsSelection({ ...facts, editingNodeId: 'p' })).toBe(false)
  expect(escapeClearsSelection({ ...facts, nodesIdle: false })).toBe(false)
  expect(escapeClearsSelection({ ...facts, nodeIds: [] })).toBe(false)
})

test('Enter enters a single selected terminal, loaded or not, and not one that is already entered (#184)', () => {
  const terminal = { ...postit, id: 't', kind: 'terminal' as const, contentLoaded: false }
  const withTerminal = (over: Partial<BoardState> = {}) => state({ nodeIds: ['t'], node: (id) => (id === 't' ? terminal : undefined), ...over })
  expect(enterCommand(key({}), withTerminal())).toEqual({ type: 'EDIT_POSTIT', id: 't' })
  expect(enterCommand(key({}), withTerminal({ editingNodeId: 't' }))).toBeNull()
})
