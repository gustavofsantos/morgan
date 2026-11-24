import { useActorRef, useSelector } from '@xstate/react'
import { useDeferredValue, useMemo, useRef } from 'react'
import { fromPromise } from 'xstate'
import { A } from './automerge'
import { otherBoardCount } from './core'
import { coreAvailable } from '../transport'
import { draftForTarget, type ThreadDraft } from './threads'
import { Comments } from './CommentPanel'
import { MarginComments } from './MarginComments'
import { DocEditor, DocLoading } from '../doc/DocEditor'
import { readBlocks } from '../doc/blocks'
import { CloseIcon, CornersOutIcon, CrosshairIcon, FileIcon } from '../icons'
import { type BoardConnection, type BoardNode } from './model'
import { contentTitle, postitText, type ContentDoc } from './content'
import type { BoardReplicas } from './replicas'

type Props = {
  node: BoardNode
  content: ContentDoc | undefined
  nodes: readonly BoardNode[]
  edges: readonly BoardConnection[]
  contents: ReadonlyMap<string, ContentDoc>
  replicas: BoardReplicas
  fullscreen: boolean
  animate: boolean
  initialDraft?: ThreadDraft | null
  close: () => void
  toggleFullscreen: () => void
  locate: (node: BoardNode) => void
}

const loadPlacements = fromPromise(async ({ input }: { input: { docId: string; boardId: string } }) =>
  coreAvailable() ? otherBoardCount(input.docId, input.boardId).catch(() => undefined) : undefined,
)

export function FocusPanel({ node, content, nodes, edges, contents, replicas, fullscreen, animate, initialDraft, close, toggleFullscreen, locate }: Props) {
  const panelRef = useRef<HTMLElement>(null)
  const title = contentTitle(content) || 'Untitled'
  const placements = useActorRef(loadPlacements, { input: { docId: node.contentId, boardId: replicas.snapshot().id } })
  const otherBoards = useSelector(placements, (state) => state.output)
  const links = edges.filter((edge) => edge.from === node.id || edge.to === node.id)
  // Refresh the footer together, at lower priority than the live editor.
  const footerContent = useDeferredValue(content)
  const heads = useMemo(() => footerContent ? A.getHeads(footerContent).toSorted() : [], [footerContent])
  const revision = heads[0]?.slice(0, 7)
  const words = useMemo(() => readBlocks(footerContent, false).reduce(
    (count, block) => count + (block.text.match(/\S+/g)?.length ?? 0), 0,
  ), [footerContent])
  const leaveEditor = () => {
    if (document.querySelector('[data-comment-open], [data-margin-active]')) window.dispatchEvent(new Event('morgan-comment-escape'))
    else panelRef.current?.focus()
  }
  const selectTarget = (target: EventTarget | null) => {
      if (!document.querySelector('[data-comment-selecting]') || !(target instanceof Element)) return
      if (!target.closest('[data-block-id], .focus-panel__title')) return
      window.dispatchEvent(new CustomEvent('morgan-comment-draft', { detail: draftForTarget(node.contentId, title, target) }))
  }
  return (
    <article ref={panelRef} tabIndex={-1} onClick={(event) => selectTarget(event.target)} onKeyDown={(event) => { if (event.key === 'Enter' && document.querySelector('[data-comment-selecting]')) selectTarget(event.target) }} className="focus-panel" data-fullscreen={fullscreen || undefined} data-animate={animate || undefined} aria-label={content ? `${title}, in focus` : 'Document in focus'}>
      <header className="focus-panel__header">
        <span className="focus-panel__mark"><FileIcon size={20} /></span>
        <span className="focus-panel__identity"><strong>Document</strong>{content && <small>{title}.md</small>}</span>
        {content && <Comments content={content} contentId={node.contentId} replicas={replicas} />}
        <button type="button" aria-label="Locate on canvas" title="Locate on canvas" onClick={() => locate(node)}><CrosshairIcon size={18} /></button>
        <button type="button" aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} title="Full screen" onClick={toggleFullscreen}><CornersOutIcon size={18} /></button>
        <button type="button" aria-label="Close focus" title="Close (Esc)" onClick={close}><CloseIcon size={18} /></button>
      </header>
      {content ? <div className="focus-panel__body" data-doc-scroll>
        <input
          aria-label="Document title"
          className="focus-panel__title"
          value={contentTitle(content)}
          placeholder="Untitled"
          onChange={(event) => replicas.renameDoc(node.contentId, event.currentTarget.value)}
          onKeyDown={(event) => {
            // Enter moves into the body, like a document's title anywhere else.
            if (event.key === 'Enter') {
              event.preventDefault()
              document.querySelector<HTMLElement>('.focus-panel .ProseMirror')?.focus()
            }
          }}
        />
        <DocEditor replicas={replicas} contentId={node.contentId} onEscape={leaveEditor} />
        <MarginComments content={content} contentId={node.contentId} title={title} replicas={replicas} initialDraft={initialDraft ?? null} />
        <details className="focus-panel__connections" open>
          <summary>Connected on this board · {links.length}</summary>
          <div className="focus-panel__links">
            {links.map((edge) => {
              const other = nodes.find((item) => item.id === (edge.from === node.id ? edge.to : edge.from))
              if (!other) return null
              const otherContent = contents.get(other.contentId)
              return <button key={edge.id} type="button" onClick={() => locate(other)}>{contentTitle(otherContent) || postitText(otherContent) || 'Untitled'}<small>{edge.label}</small></button>
            })}
          </div>
          {otherBoards !== undefined && <small className="focus-panel__other-boards">Also on {otherBoards} other {otherBoards === 1 ? 'board' : 'boards'}</small>}
        </details>
      </div> : <DocLoading />}
      {content && (
        <footer className="focus-panel__footer">
          <span>{words} {words === 1 ? 'word' : 'words'}</span>
          <span title={heads.join(', ')}>Rev {revision}<output>{heads.length > 1 && ' · Merged changes'}</output></span>
          <span>/ blocks · Esc back · M comment</span>
        </footer>
      )}
    </article>
  )
}
