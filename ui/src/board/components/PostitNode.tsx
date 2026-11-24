// A post-it: its text, edited in place, with its tags.
import { CommentIcon } from '../../icons'
import { NodeTags } from '../../tags/NodeTags'
import { postitText } from '../content'
import { NOTE_COMMENT_EVENT } from '../NoteComments'
import { readThreads } from '../threads'
import { NOTE_MARKER } from '../replicas'
import { useContent } from '../useBoard'
import type { ComponentViewProps } from './viewProps'
import { WriterMark } from './WriterMark'

export function PostitNode({ node, selected, editing, replicas, selection, tags, allTags, boards, writer, style }: ComponentViewProps) {
  const content = useContent(replicas, node.contentId, (doc) => doc)
  const onFinishEdit = () => selection.send({ type: 'FINISH_EDIT' })
  const text = postitText(content)
  // Typing `[] ` first makes the note a todo list (#167).
  const onText = (value: string) => {
    replicas.updatePostit(node.contentId, value)
    if (NOTE_MARKER.test(value) && !NOTE_MARKER.test(text)) selection.send({ type: 'CONVERT_NOTE', contentId: node.contentId })
  }
  const open = readThreads(content).filter((thread) => !thread.resolved).length
  return (
    <article aria-label={text ? `Post-it: ${text}` : 'Empty post-it'} className="node node--postit" style={style} data-node-id={node.id} data-mode={node.mode} data-selected={selected || undefined} data-writer={writer || undefined}>
      {editing && content ? (
        <textarea
          aria-label="Post-it text"
          className="node__postit-input"
          data-board-chrome
          data-node-scroll
          autoFocus
          value={text}
          placeholder="Empty note"
          onChange={(event) => onText(event.currentTarget.value)}
          onBlur={onFinishEdit}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              onFinishEdit()
            }
          }}
        />
      ) : (
        <div className="node__postit-text" data-node-scroll={node.mode === 'expanded' || undefined}>
          {text || <span className="node__placeholder">Empty note</span>}
        </div>
      )}
      {open > 0 && (
        <button type="button" className="node__comments" aria-label={`${open} comment${open === 1 ? '' : 's'}`} data-board-chrome onClick={() => window.dispatchEvent(new CustomEvent(NOTE_COMMENT_EVENT, { detail: { contentId: node.contentId, nodeId: node.id } }))}>
          <CommentIcon size={12} />{open}
        </button>
      )}
      <NodeTags contentId={node.contentId} title="post-it" tags={tags} allTags={allTags} boards={boards} />
      <WriterMark writer={writer} />
    </article>
  )
}
