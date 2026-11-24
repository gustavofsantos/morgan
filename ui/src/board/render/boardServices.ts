// The watchers every mounted component reads from: the tag index, the sessions on the board and the
// agents writing right now. One of each per open board (each polls the core), shared by all the
// component roots of the overlay, so 40 mounted components never start 40 watchers.
import { createActor } from 'xstate'
import { sessionSummaries } from '../../session/sessionCore'
import { activeWriters } from '../../session/changesCore'
import { readTagIndex } from '../../tags/useTagIndex'
import { tagIndexMachine } from '../../tags/tagIndex'
import { activeWritersMachine } from '../activeWriters'
import type { BoardViewStore } from '../boardView'
import { sessionSummariesMachine } from '../sessionSummaries'
import { createZoomStore } from '../../terminal/zoom'

export function createBoardServices(view: BoardViewStore) {
  const tags = createActor(tagIndexMachine, { input: { read: readTagIndex } })
  const sessions = createActor(sessionSummariesMachine, {
    input: {
      read: sessionSummaries,
      sessionIds: () => view.getSnapshot().nodes.flatMap((node) => (node.kind === 'session' ? node.contentId : [])),
      subscribe: view.subscribe,
    },
  })
  const writers = createActor(activeWritersMachine, { input: { read: activeWriters } })
  const actors = [tags, sessions, writers] as const
  return {
    /** The board's zoom, for the components that follow it once it settles (terminals). */
    zoom: createZoomStore(),
    tags,
    sessions,
    writers,
    start: () => actors.forEach((actor) => actor.start()),
    stop: () => actors.forEach((actor) => actor.stop()),
  }
}

export type BoardServices = ReturnType<typeof createBoardServices>
