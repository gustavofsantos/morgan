import { useState } from 'react'
import type { TagRef } from './core'
import { TagInput } from './TagInput'
import { shortTagPath } from './tagLabel'
import './tags.css'

export type TagChipsProps = {
  /** The tags to show, in the order given. Renders nothing when empty. */
  tags: readonly TagRef[]
  /** Accessible name of the list, e.g. "Tags of Shipment review". */
  label: string
  /** Removes the tag from the item. Leave out for read-only chips. */
  onRemove?: (tag: TagRef) => void
  /**
   * Merges `from` into `into` (an alias; see `mergeTag`). Turns on the chip options menu, which
   * offers "Merge into…" through the same autocomplete. A rejected merge is shown in the menu.
   */
  onMerge?: (from: TagRef, into: TagRef) => Promise<void>
  /** Every active tag, for the merge target search. Required with `onMerge`. */
  allTags?: readonly TagRef[]
}

const NO_TAGS: TagRef[] = []

/** The open chip options menu, and whether its merge picker is showing. */
type Menu = { tagId: string; merging: boolean; error: string | null }

/** Tag chips for a node footer or a board card: `#orders/returns`, each with an optional remove. */
export function TagChips({ tags, label, onRemove, onMerge, allTags = NO_TAGS }: TagChipsProps) {
  const [menu, setMenu] = useState<Menu | null>(null)
  if (tags.length === 0) return null
  const closeMenu = () => setMenu(null)
  const merge = async (from: TagRef, into: TagRef) => {
    if (!onMerge) return
    try {
      await onMerge(from, into)
      closeMenu()
    } catch (error) {
      setMenu({ tagId: from.id, merging: true, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return (
    <ul className="tag-chips" aria-label={label}>
      {tags.map((tag) => {
        const open = menu?.tagId === tag.id ? menu : null
        return (
          <li key={tag.id} className="tag-chip">
            <span className="tag-chip__hash" aria-hidden="true">
              #
            </span>
            {/* Long paths show their last segments; the full path is the title and the accessible name. */}
            <span className="tag-chip__path" title={tag.path} aria-hidden="true">
              {shortTagPath(tag.path)}
            </span>
            <span className="tag-chip__full">{tag.path}</span>
            {onMerge && (
              <button
                type="button"
                className="tag-chip__remove"
                aria-label={`Tag options for ${tag.path}`}
                aria-expanded={open !== null}
                onClick={() => setMenu(open ? null : { tagId: tag.id, merging: false, error: null })}
              >
                ⋯
              </button>
            )}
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
            {open && (
              <div className="tag-menu" role="group" aria-label={`Options for ${tag.path}`}>
                {open.merging ? (
                  <TagInput
                    tags={allTags}
                    applied={[tag]}
                    label={`Merge ${tag.path} into`}
                    allowCreate={false}
                    onChoose={(into) => void merge(tag, into)}
                    onCancel={closeMenu}
                  />
                ) : (
                  <button type="button" className="tag-menu__item" onClick={() => setMenu({ ...open, merging: true })}>
                    Merge into…
                  </button>
                )}
                {open.error && (
                  <p className="tag-input__error" role="alert">
                    Could not merge: {open.error}
                  </p>
                )}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
