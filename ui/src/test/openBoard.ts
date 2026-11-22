// An open board for tests: a board record with its title, optional extra records and content docs.
// Writes go through the transport, which tests mock; Automerge must be initialized first.
import type * as A from '@automerge/automerge/slim'
import type { ContentDoc } from '../board/content'
import { createOpenBoard, type OpenBoard } from '../board/openBoard'
import { BoardReplicas } from '../board/replicas'
import type { RecordSnapshot } from '../board/scene/types'
import { uuidv7 } from '../board/uuid'

export type TestBoard = {
  id?: string
  title?: string
  records?: RecordSnapshot
  contents?: ReadonlyMap<string, A.Doc<ContentDoc>>
}

export function testBoard({ id = uuidv7(), title = 'My board', records = {}, contents = new Map() }: TestBoard = {}): OpenBoard {
  const replicas = new BoardReplicas({ id, contents })
  return createOpenBoard({ replicas, records: { [id]: { type: 'board', title }, ...records }, cursor: 0 })
}
