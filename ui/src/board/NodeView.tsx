import { memo, useDeferredValue, useMemo } from 'react'
import type { ActorRefFrom } from 'xstate'
import type { TagRef } from '../tags/core'
import { NodeTags } from '../tags/NodeTags'
import { type BoardNode } from './model'
import { contentTitle, postitText, type ContentDoc } from './content'
import type { BoardReplicas } from './replicas'
import type { selectionMachine } from './selection'
import { previewLines } from '../doc/blocks'
import { DocEditor, DocLoading } from '../doc/DocEditor'
import { useContent } from './useBoard'
import { FileIcon } from '../icons'
import type { SessionSummary } from '../session/sessionCore'
import { SessionOrb } from './SessionOrb'

type NodeViewProps = {
  node: BoardNode
  selected: boolean
  editing: boolean
  replicas: BoardReplicas
  selection: ActorRefFrom<typeof selectionMachine>
  /** The active tags of this node's content. */
  tags: readonly TagRef[]
  /** How many boards this node's content sits on. */
  boards: number
  /** Every active tag, for autocomplete and merge. */
  allTags: readonly TagRef[]
  /** The session a session node shows, once read. */
  session?: SessionSummary | undefined
  /** Who is writing to this node right now: an agent's name, for the editing mark. */
  writer?: string | undefined
}

/** "Ledger retry editing": a `warn-dot` and the writer's name, while an agent writes to the node. */
function WriterMark({ writer }: { writer: string | undefined }) {
  if (!writer) return null
  return (
    <output className="node__writer" data-board-chrome>
      <i className="node__writer-dot" aria-hidden="true" />
      <span className="node__writer-name">{writer}</span> editing
    </output>
  )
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
export const NodeView = memo(function NodeView({ node, selected, editing, replicas, selection, tags, allTags, boards, session, writer }: NodeViewProps) {
  const content = useContent(replicas, node.contentId, (doc) => doc)
    const onEdit = (text: string) => replicas.updatePostit(node.contentId, text)
  const onFinishEdit = () => selection.send({ type: 'FINISH_EDIT' })
  const style = {
    transform: `translate(${node.x}px, ${node.y}px)`,
    width: `var(--node-preview-w, ${node.w}px)`,
    height: `var(--node-preview-h, ${node.h}px)`,
  }
  const expanded = node.mode === 'expanded'
  if (node.kind === 'session') return <SessionOrb nodeId={node.id} sessionId={node.contentId} selected={selected} style={style} session={session} />
  if (node.kind === 'postit') {
    return (
      <article aria-label={postitText(content) ? `Post-it: ${postitText(content)}` : 'Empty post-it'} className="node node--postit" style={style} data-node-id={node.id} data-mode={node.mode} data-selected={selected || undefined} data-writer={writer || undefined}>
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
        <NodeTags contentId={node.contentId} title="post-it" tags={tags} allTags={allTags} boards={boards} />
        <WriterMark writer={writer} />
        <ResizeGrip />
      </article>
    )
  }
  const title = contentTitle(content)
  return (
    <article tabIndex={-1} className="node node--doc" style={style} data-node-id={node.id} data-mode={node.mode} data-selected={selected || undefined} data-writer={writer || undefined} aria-label={title || 'Untitled document'}>
      <header className="node__header">
        <FileIcon size={14} />
        {editing ? (
          <input
            aria-label="Document title"
            className="node__title-input"
            data-board-chrome
            autoFocus
            value={title}
            placeholder="Untitled"
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => replicas.renameDoc(node.contentId, event.currentTarget.value)}
            onBlur={onFinishEdit}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                onFinishEdit()
              }
            }}
          />
        ) : (
          <span className="node__title">{title || 'Untitled'}</span>
        )}
      </header>
      {expanded
        ? content ? <DocEditor replicas={replicas} contentId={node.contentId} /> : <DocLoading />
        : <DocPreview content={content} />}
      <NodeTags contentId={node.contentId} title={title} tags={tags} allTags={allTags} boards={boards} />
      <WriterMark writer={writer} />
      <ResizeGrip />
    </article>
  )
}, (prev, next) => sameNode(prev.node, next.node) && prev.selected === next.selected && prev.editing === next.editing && prev.replicas === next.replicas && prev.selection === next.selection && prev.tags === next.tags && prev.allTags === next.allTags && prev.boards === next.boards && prev.session === next.session && prev.writer === next.writer)
