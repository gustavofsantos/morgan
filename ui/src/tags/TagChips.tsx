import type { TagRef } from './core'
import './tags.css'

export type TagChipsProps = {
  /** The tags to show, in the order given. Renders nothing when empty. */
  tags: readonly TagRef[]
  /** Accessible name of the list, e.g. "Tags of Invoice review". */
  label: string
  /** Removes the tag from the item. Leave out for read-only chips. */
  onRemove?: (tag: TagRef) => void
}

/** Tag chips for a node footer or a board card: `#ledger/posting`, each with an optional remove. */
export function TagChips({ tags, label, onRemove }: TagChipsProps) {
  if (tags.length === 0) return null
  return (
    <ul className="tag-chips" aria-label={label}>
      {tags.map((tag) => (
        <li key={tag.id} className="tag-chip">
          <span className="tag-chip__hash" aria-hidden="true">
            #
          </span>
          <span className="tag-chip__path">{tag.path}</span>
          {onRemove && (
            <button
              type="button"
              className="tag-chip__remove"
              aria-label={`Remove tag ${tag.path}`}
              onClick={() => onRemove(tag)}
            >
              ×
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}
