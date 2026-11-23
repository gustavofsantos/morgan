// A document: its title (renamed in place), a preview of its first blocks when minimized, the
// editor when expanded, and its tags.
import { useDeferredValue, useMemo } from 'react'
import { previewLines } from '../../doc/blocks'
import { DocEditor, DocLoading } from '../../doc/DocEditor'
import { FileIcon } from '../../icons'
import { NodeTags } from '../../tags/NodeTags'
import { contentTitle, type ContentDoc } from '../content'
import { useContent } from '../useBoard'
import type { ComponentViewProps } from './viewProps'
import { WriterMark } from './WriterMark'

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

export function DocNode({ node, selected, editing, replicas, selection, tags, allTags, boards, writer, style }: ComponentViewProps) {
  const content = useContent(replicas, node.contentId, (doc) => doc)
  const onFinishEdit = () => selection.send({ type: 'FINISH_EDIT' })
  const title = contentTitle(content)
  const body = content ? <DocEditor replicas={replicas} contentId={node.contentId} /> : <DocLoading />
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
      {node.mode === 'expanded' ? body : <DocPreview content={content} />}
      <NodeTags contentId={node.contentId} title={title} tags={tags} allTags={allTags} boards={boards} />
      <WriterMark writer={writer} />
    </article>
  )
}
