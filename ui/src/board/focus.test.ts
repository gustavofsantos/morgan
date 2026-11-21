import { createActor } from 'xstate'
import { describe, expect, it } from 'vitest'
import { focusMachine } from './focus'

describe('document focus', () => {
  it('returns from full screen before closing the document', () => {
    const actor = createActor(focusMachine).start()
    actor.send({ type: 'OPEN', id: 'doc' })
    actor.send({ type: 'FULLSCREEN' })
    actor.send({ type: 'ESCAPE' })
    expect(actor.getSnapshot().context).toEqual({ id: 'doc', fullscreen: false, animate: false, comment: null })
    actor.send({ type: 'ESCAPE' })
    expect(actor.getSnapshot().context).toEqual({ id: null, fullscreen: false, animate: false, comment: null })
  })
})
