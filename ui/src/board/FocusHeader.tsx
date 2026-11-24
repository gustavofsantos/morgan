import { Comments } from './CommentPanel'
import { CopyLinkButton } from '../doc/CopyLinkButton'
import { CloseIcon, CornersOutIcon, CrosshairIcon, FileIcon } from '../icons'
import type { BoardNode } from './model'
import type { ContentDoc } from './content'
import type { BoardReplicas } from './replicas'

type Props = {
  node: BoardNode
  content: ContentDoc | undefined
  title: string
  replicas: BoardReplicas
  fullscreen: boolean
  actions: { close: () => void; toggleFullscreen: () => void; locate: (node: BoardNode) => void }
}

/** The focus panel's header: what is open, its comments, and Copy link, Locate, Full screen and Close. */
export function FocusHeader({ node, content, title, replicas, fullscreen, actions }: Props) {
  return (
    <header className="focus-panel__header">
      <span className="focus-panel__mark"><FileIcon size={20} /></span>
      <span className="focus-panel__identity"><strong>Document</strong>{content && <small>{title}.md</small>}</span>
      {content && <Comments content={content} contentId={node.contentId} replicas={replicas} />}
      <CopyLinkButton key={node.contentId} docId={node.contentId} />
      <button type="button" aria-label="Locate on canvas" title="Locate on canvas" onClick={() => actions.locate(node)}><CrosshairIcon size={18} /></button>
      <button type="button" aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} title="Full screen" onClick={actions.toggleFullscreen}><CornersOutIcon size={18} /></button>
      <button type="button" aria-label="Close focus" title="Close (Esc)" onClick={actions.close}><CloseIcon size={18} /></button>
    </header>
  )
}
