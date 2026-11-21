import { memo, useDeferredValue, useMemo, useState } from 'react'
import type { ActorRefFrom } from 'xstate'
import { applyTag, mergeTag, removeTag, type TagRef } from '../tags/core'
import { TagChips } from '../tags/TagChips'
import { TagInput } from '../tags/TagInput'
import { contentTitle, postitText, type BoardNode, type ContentDoc } from './model'
import type { BoardReplicas } from './replicas'
import type { selectionMachine } from './selection'
import { previewLines } from '../doc/blocks'
import { DocEditor, DocLoading } from '../doc/DocEditor'
import { useContent } from './useBoard'
import { ExpandIcon, FileIcon, MinimizeIcon } from '../icons'

type NodeViewProps = {
  node: BoardNode
  selected: boolean
  editing: boolean
  replicas: BoardReplicas
  selection: ActorRefFrom<typeof selectionMachine>
  openFocus: (id: string, animate: boolean) => void
  /** The active tags of this node's content. */
  tags: readonly TagRef[]
  /** Every active tag, for autocomplete and merge. */
  allTags: readonly TagRef[]
}

function ResizeGrip() {
  return (
    <span className="node__resize-grip" data-resize-handle aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M11 4L4 11M11 8L8 11" />
      </svg>
    </span>
  )
}

/** Read-only first blocks of a minimized doc; skeleton bars while the doc has no text yet. */
function DocPreview({ content }: { content: ContentDoc | undefined }) {
  // In focus, prioritize the editor over rebuilding and repainting its canvas preview.
  const previewContent = useDeferredValue(content)
  const lines = useMemo(() => previewLines(previewContent), [previewContent])
  if (lines.length === 0) {
    return (
      <div className="node__preview" aria-hidden="true">
        <span style={{ width: '62%' }} />
        <span style={{ width: '78%' }} />
        <span style={{ width: '48%' }} />
      </div>
    )
  }
  return (
    <div className="node__preview node__preview--text">
      {lines.map((line, index) => (
        <p key={index}>{line}</p>
      ))}
    </div>
  )
}

const sameNode = (a: BoardNode, b: BoardNode) =>
  a.id === b.id && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.mode === b.mode && a.kind === b.kind && a.contentId === b.contentId

/** Memoized: a change to one node must not re-render the other 500. Props are stable except `node`, compared by value. */
export const NodeView = memo(function NodeView({ node, selected, editing, replicas, selection, openFocus, tags, allTags }: NodeViewProps) {
  const content = useContent(replicas, node.contentId, (doc) => doc)
  const [tagging, setTagging] = useState(false)
  const onEdit = (text: string) => replicas.updatePostit(node.contentId, text)
  const onFinishEdit = () => selection.send({ type: 'FINISH_EDIT' })
  const onToggleMode = () => replicas.toggleNodeMode(node.id)
  const style = {
    transform: `translate(${node.x}px, ${node.y}px)`,
    width: `var(--node-preview-w, ${node.w}px)`,
    height: `var(--node-preview-h, ${node.h}px)`,
  }
  const expanded = node.mode === 'expanded'
  if (node.kind === 'postit') {
    return (
      <article aria-label={postitText(content) ? `Post-it: ${postitText(content)}` : 'Empty post-it'} className="node node--postit" style={style} data-node-id={node.id} data-mode={node.mode} data-selected={selected || undefined}>
        {editing && content ? (
          <textarea
            aria-label="Post-it text"
            className="node__postit-input"
            data-board-chrome
            data-node-scroll
            autoFocus
            value={postitText(content)}
            placeholder="Empty note"
            onChange={(event) => onEdit(event.currentTarget.value)}
            onBlur={onFinishEdit}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                onFinishEdit()
              }
            }}
          />
        ) : (
          <div className="node__postit-text" data-node-scroll={expanded || undefined}>
            {postitText(content) || <span className="node__placeholder">Empty note</span>}
          </div>
        )}
        {selected && !editing && <button type="button" className="node__promote" data-board-chrome onClick={() => replicas.promotePostit(node.contentId)}>Convert to document</button>}
        <ResizeGrip />
      </article>
    )
  }
  const title = contentTitle(content)
  return (
    <article tabIndex={-1} className="node node--doc" style={style} data-node-id={node.id} data-mode={node.mode} data-selected={selected || undefined} aria-label={title || 'Untitled document'}>
      <header className="node__header">
        <FileIcon size={14} />
        <span className="node__title">{title || 'Untitled'}</span>
        <button type="button" className="node__mode-button" aria-label="Open in focus" title="Focus (Enter)" data-board-chrome onClick={(event) => openFocus(node.id, event.detail > 0)}><ExpandIcon size={12} /></button>
        <button
          type="button"
          className="node__mode-button"
          aria-label={expanded ? 'Minimize document' : 'Expand document'}
          title={expanded ? 'Minimize (Space)' : 'Expand (Space)'}
          data-board-chrome
          onClick={onToggleMode}
        >
          {expanded ? <MinimizeIcon size={12} /> : <ExpandIcon size={12} />}
        </button>
      </header>
      {expanded
        ? content ? <DocEditor replicas={replicas} contentId={node.contentId} /> : <DocLoading />
        : <DocPreview content={content} />}
      <footer className="node__footer" data-board-chrome>
        <TagChips
          tags={tags}
          label={`Tags of ${title || 'document'}`}
          onRemove={(tag) => void removeTag(node.contentId, tag.id)}
          onMerge={(from, into) => mergeTag(from.id, into.id)}
          allTags={allTags}
        />
        {tagging ? (
          <TagInput
            tags={allTags}
            applied={tags}
            label={`Add tag to ${title || 'document'}`}
            onChoose={(tag) => {
              setTagging(false)
              void applyTag(node.contentId, tag.id)
            }}
            onCancel={() => setTagging(false)}
          />
        ) : (
          <button type="button" className="node__tag-add" aria-label={`Add tag to ${title || 'document'}`} data-board-chrome onClick={() => setTagging(true)}>
            + tag
          </button>
        )}
      </footer>
      <ResizeGrip />
    </article>
  )
}, (prev, next) => sameNode(prev.node, next.node) && prev.selected === next.selected && prev.editing === next.editing && prev.replicas === next.replicas && prev.selection === next.selection && prev.openFocus === next.openFocus && prev.tags === next.tags && prev.allTags === next.allTags)
