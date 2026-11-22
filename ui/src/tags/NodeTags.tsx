import { useState } from 'react'
import { applyTag, mergeTag, removeTag, type TagRef } from './core'
import { TagChips } from './TagChips'
import { TagInput } from './TagInput'

export type NodeTagsProps = {
  /** Content id of the doc or post-it; tags are stored on it. */
  contentId: string
  /** Name used in labels, e.g. "Launch checklist". */
  title: string
  /** The active tags of this node. */
  tags: readonly TagRef[]
  /** Every active tag, for autocomplete and merge. */
  allTags: readonly TagRef[]
  /** How many boards this content sits on. Shown when it is more than one. */
  boards?: number
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The tag footer of a doc or post-it node: chips, "+ tag" autocomplete, and an inline error line
 * when an add, remove or merge fails. Writes go to the core; the chips refresh from the tag index.
 */
export function NodeTags({ contentId, title, tags, allTags, boards = 1 }: NodeTagsProps) {
  const [tagging, setTagging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = title || 'node'
  const attempt = (write: Promise<void>) =>
    write.then(
      () => setError(null),
      (failure: unknown) => setError(messageOf(failure)),
    )
  return (
    <footer className="node__footer" data-board-chrome>
      <TagChips
        tags={tags}
        label={`Tags of ${name}`}
        onRemove={(tag) => void attempt(removeTag(contentId, tag.id))}
        // A rejected merge is shown inside the chip's options menu, which stays open.
        onMerge={(from, into) => mergeTag(from.id, into.id)}
        allTags={allTags}
      />
      {tagging ? (
        <TagInput
          tags={allTags}
          applied={tags}
          label={`Add tag to ${name}`}
          onChoose={(tag) => {
            setTagging(false)
            void attempt(applyTag(contentId, tag.id))
          }}
          onCancel={() => setTagging(false)}
        />
      ) : (
        <button type="button" className="node__tag-add" aria-label={`Add tag to ${name}`} data-board-chrome onClick={() => setTagging(true)}>
          + tag
        </button>
      )}
      {boards > 1 && (
        <span className="node__boards" title={`The same ${name} sits on ${boards} boards; an edit shows on all of them`}>
          On {boards} boards
        </span>
      )}
      {error && (
        <p className="node__tag-error" role="alert">
          Tag change failed: {error}
        </p>
      )}
    </footer>
  )
}
