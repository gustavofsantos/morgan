import { createActor } from 'xstate'
import { expect, test } from 'vitest'
import { selectionMachine } from './selection'

test('starts editing when a post-it is placed or chosen and keeps selection on exit', () => {
  const selection = createActor(selectionMachine).start()
  selection.send({ type: 'NODE_CREATED', id: 'new', kind: 'postit' })
  expect(selection.getSnapshot().context).toMatchObject({ ids: ['new'], editingId: 'new' })
  selection.send({ type: 'FINISH_EDIT' })
  expect(selection.getSnapshot().context).toMatchObject({ ids: ['new'], editingId: null })
  selection.send({ type: 'EDIT_POSTIT', id: 'existing' })
  expect(selection.getSnapshot().context).toMatchObject({ ids: ['existing'], editingId: 'existing' })
})
