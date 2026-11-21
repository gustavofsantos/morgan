// The only place the editor touches the DOM: mounts a ProseMirror view bound to one content doc and
// returns the function that tears it down. The editor never owns the data; it writes through
// `replicas.changeContent` and follows the replica for everyone else's changes.
import { EditorState, Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import type { BoardReplicas } from '../board/replicas'
import { dispatchLocal, remoteTransaction, toPMDoc, type DocIO } from './binding'
import { editorPlugins } from './commands'
import { commentDecorations } from './commentDecorations'
import { TableNodeView } from './TableNodeView'
import { bindPresence, presencePlugin } from './presence'
import './tables.css'

export type EditorMount = { element: HTMLElement; replicas: BoardReplicas; contentId: string; onEscape?: (() => void) | undefined }

const caretBlock = new Plugin({
  props: {
    decorations({ doc, selection }) {
      const { $head } = selection
      if (!$head.depth) return null
      // The caret identifies its block. The class only suppresses pointer hover there.
      return DecorationSet.create(doc, [Decoration.node($head.before(1), $head.after(1), { class: 'pm-caret-block' })])
    },
  },
})

export function mountEditor({ element, replicas, contentId, onEscape }: EditorMount): () => void {
  const read = () => replicas.snapshot().contents.get(contentId)
  let seen = read()
  let writing = false
  let activeThread: string | null = null
  const io: DocIO = {
    read: () => read() ?? {},
    write: (change) => {
      // The replica notifies subscribers synchronously; our own write is not a remote change.
      writing = true
      try {
        replicas.changeContent(contentId, change)
      } finally {
        writing = false
        seen = read()
      }
    },
  }
  const view = new EditorView(element, {
    state: EditorState.create({ doc: toPMDoc(seen), plugins: [...editorPlugins(onEscape), caretBlock, presencePlugin(), commentDecorations(read, () => activeThread)] }),
    dispatchTransaction: (tr) => view.updateState(dispatchLocal(view.state, tr, io)),
    nodeViews: { table: (node) => new TableNodeView(node, replicas, contentId) },
    attributes: {
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': 'Document body',
      'aria-keyshortcuts': 'Alt+Shift+ArrowUp Alt+Shift+ArrowDown',
      spellcheck: 'true',
    },
  })
  const stopPresence = bindPresence(view, contentId)
  const onCommentActive = (event: Event) => {
    activeThread = (event as CustomEvent<string | null>).detail
    view.dispatch(view.state.tr.setMeta('addToHistory', false))
  }
  window.addEventListener('morgan-comment-active', onCommentActive)
  const unsubscribe = replicas.subscribeContent(contentId, () => {
    const doc = read()
    if (writing || doc === seen) return
    seen = doc
    const tr = remoteTransaction(view.state, doc)
    view.dispatch(tr ?? view.state.tr.setMeta('addToHistory', false))
  })
  return () => {
    unsubscribe()
    stopPresence()
    window.removeEventListener('morgan-comment-active', onCommentActive)
    view.destroy()
  }
}
