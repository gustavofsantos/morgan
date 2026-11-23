import { createActor } from 'xstate'
import { describe, expect, it } from 'vitest'
import { connectionsMachine, dropResult, type Emitted } from './connections'

function started() {
  const actor = createActor(connectionsMachine).start()
  const written: Emitted[] = []
  actor.on('createConnection', (event) => written.push(event))
  actor.on('updateConnector', (event) => written.push(event))
  return { actor, written }
}

describe('connections machine (#156)', () => {
  it('draws a new connector from an anchor to an item and writes it on drop', () => {
    const { actor, written } = started()
    actor.send({ type: 'SELECT', id: 'old' })
    actor.send({ type: 'START', from: { id: 'checkout', anchor: 'right' }, at: { x: 10, y: 5 } })
    expect(actor.getSnapshot().context.selectedId).toBeNull()
    actor.send({ type: 'MOVE', end: { id: 'paid', anchor: 'left' }, target: 'paid' })
    expect(actor.getSnapshot().context.drag).toMatchObject({ kind: 'new', to: { id: 'paid' }, target: 'paid', moved: true })
    actor.send({ type: 'DROP' })
    expect(actor.getSnapshot().context.drag).toBeNull()
    expect(written).toEqual([{ type: 'createConnection', from: { id: 'checkout', anchor: 'right' }, to: { id: 'paid', anchor: 'left' } }])
  })

  it('writes nothing for a press that never moved, a drop on its own item, or a cancel', () => {
    const { actor, written } = started()
    actor.send({ type: 'START', from: { id: 'a' }, at: { x: 0, y: 0 } })
    actor.send({ type: 'DROP' })
    actor.send({ type: 'START', from: { id: 'a' }, at: { x: 0, y: 0 } })
    actor.send({ type: 'MOVE', end: { id: 'a', anchor: 'top' }, target: 'a' })
    actor.send({ type: 'DROP' })
    actor.send({ type: 'GRAB_BEND', id: 'c', bend: 0 })
    actor.send({ type: 'MOVE_BEND', bend: 30 })
    actor.send({ type: 'CANCEL' })
    actor.send({ type: 'DROP' })
    expect(written).toEqual([])
    expect(actor.getSnapshot().matches('idle')).toBe(true)
  })

  it('rebinds or frees an end, moves an elbow and slides a label', () => {
    const { actor, written } = started()
    actor.send({ type: 'GRAB_END', id: 'c', which: 'to', end: { id: 'b' } })
    actor.send({ type: 'MOVE', end: { x: 300, y: 40 }, target: null })
    actor.send({ type: 'DROP' })
    actor.send({ type: 'GRAB_BEND', id: 'c', bend: 4 })
    actor.send({ type: 'MOVE_LABEL', labelAt: 0.9 })
    actor.send({ type: 'MOVE_BEND', bend: 24.4 })
    actor.send({ type: 'DROP' })
    actor.send({ type: 'GRAB_LABEL', id: 'c', labelAt: 0.5 })
    actor.send({ type: 'MOVE', end: { x: 0, y: 0 }, target: null })
    actor.send({ type: 'MOVE_LABEL', labelAt: 0.12345 })
    actor.send({ type: 'DROP' })
    expect(written).toEqual([
      { type: 'updateConnector', id: 'c', set: { to: { x: 300, y: 40 } } },
      { type: 'updateConnector', id: 'c', set: { bend: 24 } },
      { type: 'updateConnector', id: 'c', set: { label_at: 0.123 } },
    ])
  })

  it('a bend back to zero unsets it; selection and label editing are tracked', () => {
    expect(dropResult({ kind: 'bend', id: 'c', bend: 0.2, moved: true })).toEqual({ type: 'updateConnector', id: 'c', set: { bend: null } })
    const { actor } = started()
    actor.send({ type: 'EDIT', id: 'c' })
    expect(actor.getSnapshot().context).toMatchObject({ selectedId: 'c', editingId: 'c' })
    actor.send({ type: 'GRAB_LABEL', id: 'c', labelAt: 0.5 })
    expect(actor.getSnapshot().context.editingId).toBeNull()
    actor.send({ type: 'FINISH_EDIT' })
    actor.send({ type: 'CLEAR' })
    expect(actor.getSnapshot().context.selectedId).toBeNull()
  })
})
