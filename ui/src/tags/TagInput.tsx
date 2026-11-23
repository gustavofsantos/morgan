import { useActorRef, useSelector } from '@xstate/react'
import { useId, useMemo, type KeyboardEvent } from 'react'
import type { TagRef } from './core'
import { createTagPath } from './createTagPath'
import { tagInputMachine, type TagInputInput } from './tagInputMachine'
import { tagOptions, type TagOption } from './tagOptions'
import './tags.css'

const TAG_INPUT: TagInputInput = { createPath: createTagPath }

export type TagInputProps = {
  /** Every active tag, flattened (see `flattenTree`). Matches are drawn from these. */
  tags: readonly TagRef[]
  /** Tags already on the item. They are left out of the rows. */
  applied: readonly TagRef[]
  /** Accessible name of the field, e.g. "Add tag to Shipment review". */
  label: string
  /** Called with the chosen tag: an existing one, or one just created. */
  onChoose: (tag: TagRef) => void
  /** Called on Escape, after the query is cleared. */
  onCancel?: () => void
  /** False for a merge target: only existing tags can be chosen. Defaults to true. */
  allowCreate?: boolean
}

/**
 * Adds a tag by typing a path. Enter or a click chooses the highlighted row; a create row
 * (`Create tag x/y`) is the only way to make a new tag. Keyboard: arrows move, Enter chooses,
 * Escape cancels.
 */
export function TagInput({ tags, applied, label, onChoose, onCancel, allowCreate = true }: TagInputProps) {
  const actor = useActorRef(tagInputMachine, { input: TAG_INPUT })
  const query = useSelector(actor, (snapshot) => snapshot.context.query)
  const highlighted = useSelector(actor, (snapshot) => snapshot.context.highlighted)
  const error = useSelector(actor, (snapshot) => snapshot.context.error)
  const creating = useSelector(actor, (snapshot) => snapshot.matches('creating'))

  const appliedIds = useMemo(() => applied.map((tag) => tag.id), [applied])
  const options = useMemo(() => tagOptions(query, tags, appliedIds, allowCreate), [query, tags, appliedIds, allowCreate])
  const active = Math.min(highlighted, Math.max(options.length - 1, 0))
  const listId = useId()
  const optionId = (index: number) => `${listId}-option-${index}`

  const choose = (option: TagOption | undefined) => actor.send({ type: 'CONFIRM', option, onChoose })

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      actor.send({ type: 'MOVE', step: event.key === 'ArrowDown' ? 1 : -1, count: options.length })
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(options[active])
    } else if (event.key === 'Escape') {
      actor.send({ type: 'CANCEL' })
      onCancel?.()
    }
  }

  return (
    <div className="tag-input">
      <input
        className="tag-input__field"
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-activedescendant={options.length > 0 ? optionId(active) : undefined}
        placeholder="Tag path, e.g. orders/returns"
        value={query}
        disabled={creating}
        onChange={(event) => actor.send({ type: 'INPUT', value: event.target.value })}
        onKeyDown={onKeyDown}
      />
      {options.length > 0 && (
        <div id={listId} role="listbox" aria-label="Matching tags" className="tag-input__list">
          {options.map((option, index) => (
            <button
              key={option.kind === 'tag' ? option.tag.id : 'create'}
              id={optionId(index)}
              type="button"
              role="option"
              aria-selected={index === active}
              className="tag-input__option"
              // Keep focus in the field while a row is clicked.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => actor.send({ type: 'HIGHLIGHT', index })}
              onClick={() => choose(option)}
            >
              {option.kind === 'tag' ? (
                <>
                  <span aria-hidden="true">#</span>
                  <span className="tag-input__path" title={option.tag.path}>{option.tag.path}</span>
                </>
              ) : (
                <>
                  Create tag <code>{option.path}</code>
                </>
              )}
            </button>
          ))}
        </div>
      )}
      {options.length === 0 && query === '' && (
        <p className="tag-input__hint">No tags yet. Type a path to create one.</p>
      )}
      {error && (
        <p className="tag-input__error" role="alert">
          Could not create the tag: {error}
        </p>
      )}
    </div>
  )
}
