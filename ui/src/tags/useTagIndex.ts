import { useActorRef, useSelector } from '@xstate/react'
import { latestChangeSeq } from '../board/core'
import { boardCounts, itemTags, tagsTree, type TagRef } from './core'
import { tagIndexMachine, type TagIndexRead, type TagIndexSnapshot } from './tagIndex'
import { flattenTree } from './tagOptions'

/** Reads the tag index when the store moved past `since`. The core's change sequence says when. */
export async function readTagIndex(since: number | null): Promise<TagIndexRead> {
  const seq = await latestChangeSeq()
  if (seq === since) return null
  const [tree, items, counts] = await Promise.all([tagsTree(), itemTags(), boardCounts()])
  return { seq, tags: flattenTree(tree), items, counts }
}

const TAG_INDEX_INPUT = { read: readTagIndex }
const NO_TAGS: TagRef[] = []

/**
 * The active tags of every item and the flat tag list, kept current as the store changes.
 * Call it once per view and pass the parts down; each call starts its own watcher.
 */
export function useTagIndex(): TagIndexSnapshot & { error: string | null } {
  const actor = useActorRef(tagIndexMachine, { input: TAG_INDEX_INPUT })
  const tags = useSelector(actor, (snapshot) => snapshot.context.tags)
  const tagsByTarget = useSelector(actor, (snapshot) => snapshot.context.tagsByTarget)
  const boardCounts = useSelector(actor, (snapshot) => snapshot.context.boardCounts)
  const error = useSelector(actor, (snapshot) => snapshot.context.error)
  return { tags, tagsByTarget, boardCounts, error }
}

/** The tags of one item. A shared empty list keeps memoized children from re-rendering. */
export function tagsFor(index: TagIndexSnapshot, targetId: string): TagRef[] {
  return index.tagsByTarget[targetId] ?? NO_TAGS
}

/** How many boards a doc or post-it sits on; 1 when the index has not seen it yet. */
export function boardCountFor(index: TagIndexSnapshot, contentId: string): number {
  return index.boardCounts[contentId] ?? 1
}
