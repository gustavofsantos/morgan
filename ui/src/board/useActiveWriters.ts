import { useActorRef, useSelector } from '@xstate/react'
import { activeWriters } from '../session/changesCore'
import { activeWritersMachine } from './activeWriters'

/** The blocks, nodes and connections agents wrote to in the last few seconds. */
export function useActiveWriters() {
  const actor = useActorRef(activeWritersMachine, { input: { read: activeWriters } })
  return useSelector(actor, (snapshot) => snapshot.context.writers)
}
