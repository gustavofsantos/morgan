import { useCallback, useSyncExternalStore } from 'react'
import type { ContentDoc } from './content'
import type { BoardReplicas } from './replicas'

/** Subscribe to one content document, optionally selecting a stable primitive value. */
export function useContent<T>(replicas: BoardReplicas, id: string, select: (doc: ContentDoc | undefined) => T): T {
  const subscribe = useCallback((listener: () => void) => replicas.subscribeContent(id, listener), [replicas, id])
  return useSyncExternalStore(subscribe, () => select(replicas.snapshot().contents.get(id)))
}
