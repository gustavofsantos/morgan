import { createActor, fromCallback } from 'xstate'
import { describe, expect, it } from 'vitest'
import { docEditorMachine } from './docEditorMachine'

function start() {
  const log: string[] = []
  const machine = docEditorMachine.provide({
    actors: {
      view: fromCallback(({ input }) => {
        const name = input.element.id
        log.push(`mount ${name}`)
        return () => log.push(`destroy ${name}`)
      }),
    },
  })
  const actor = createActor(machine).start()
  const element = (id: string) => Object.assign(document.createElement('div'), { id })
  return { actor, log, element }
}

describe('docEditorMachine', () => {
  it('mounts a view when the element arrives and destroys it when the element leaves', () => {
    const { actor, log, element } = start()
    expect(actor.getSnapshot().value).toBe('unmounted')
    actor.send({ type: 'MOUNT', element: element('a') })
    expect(actor.getSnapshot().value).toBe('mounted')
    actor.send({ type: 'UNMOUNT' })
    expect(actor.getSnapshot().value).toBe('unmounted')
    expect(log).toEqual(['mount a', 'destroy a'])
  })

  it('replaces the view when a different element arrives', () => {
    const { actor, log, element } = start()
    actor.send({ type: 'MOUNT', element: element('a') })
    actor.send({ type: 'MOUNT', element: element('b') })
    expect(log).toEqual(['mount a', 'destroy a', 'mount b'])
  })

  it('ignores an unmount when nothing is mounted and destroys the view when the actor stops', () => {
    const { actor, log, element } = start()
    actor.send({ type: 'UNMOUNT' })
    expect(log).toEqual([])
    actor.send({ type: 'MOUNT', element: element('a') })
    actor.stop()
    expect(log).toEqual(['mount a', 'destroy a'])
  })
})
