import { createActor } from 'xstate'
import { expect, test } from 'vitest'
import { labelEditorMachine } from './labelEditor'

function start(label: string) {
  const calls: string[] = []
  const actor = createActor(
    labelEditorMachine.provide({
      actions: {
        save: (_, params) => void calls.push(`save:${params.label}`),
        close: () => void calls.push('close'),
      },
    }),
    { input: { label } },
  ).start()
  return { actor, calls }
}

test('commit saves the trimmed draft once, then closes', () => {
  const { actor, calls } = start('old')
  actor.send({ type: 'CHANGE', value: '  new  ' })
  actor.send({ type: 'COMMIT' })
  actor.send({ type: 'COMMIT' }) // the blur after Enter
  expect(calls).toEqual(['save:new', 'close'])
  expect(actor.getSnapshot().status).toBe('done')
})

test('commit without a change closes without saving', () => {
  const { actor, calls } = start('same')
  actor.send({ type: 'CHANGE', value: ' same ' })
  actor.send({ type: 'COMMIT' })
  expect(calls).toEqual(['close'])
})

test('cancel discards the draft, and the blur after Escape does nothing', () => {
  const { actor, calls } = start('old')
  actor.send({ type: 'CHANGE', value: 'typed' })
  actor.send({ type: 'CANCEL' })
  actor.send({ type: 'COMMIT' })
  expect(calls).toEqual(['close'])
})

test('clearing the label saves an empty string', () => {
  const { actor, calls } = start('old')
  actor.send({ type: 'CHANGE', value: '' })
  actor.send({ type: 'COMMIT' })
  expect(calls).toEqual(['save:', 'close'])
})
