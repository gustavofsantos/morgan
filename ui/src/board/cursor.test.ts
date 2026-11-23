import { expect, it } from 'vitest'
import { cursorFor, TOOL_KEYS } from './cursor'

it('shows the cursor for the tool and gesture, a caret for the Text tool (#157)', () => {
  expect(cursorFor('pointer', { panning: true, spaceHeld: false })).toBe('grabbing')
  expect(cursorFor('pointer', { panning: false, spaceHeld: true })).toBe('grab')
  expect(cursorFor('hand', { panning: false, spaceHeld: false })).toBe('grab')
  expect(cursorFor('text', { panning: false, spaceHeld: false })).toBe('text')
  expect(cursorFor('shape', { panning: false, spaceHeld: false })).toBe('crosshair')
  expect(cursorFor('pointer', { panning: false, spaceHeld: false })).toBe('')
  expect(TOOL_KEYS.t).toBe('text')
})
