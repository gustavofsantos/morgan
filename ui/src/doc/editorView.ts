// The only place the editor touches the DOM: mounts a ProseMirror view bound to one content doc and
// returns the function that tears it down. The editor never owns the data; it writes through
// `replicas.changeContent` and follows the replica for everyone else's changes.
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import type { BoardReplicas } from '../board/replicas'
import { dispatchLocal, remoteTransaction, toPMDoc, type DocIO } from './binding'
import { editorPlugins } from './commands'

export type EditorMount = { element: HTMLElement; replicas: BoardReplicas; contentId: string }

export function mountEditor({ element, replicas, contentId }: EditorMount): () => void {
  const read = () => replicas.snapshot().contents.get(contentId)
  let seen = read()
  let writing = false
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
    state: EditorState.create({ doc: toPMDoc(seen), plugins: editorPlugins() }),
    dispatchTransaction: (tr) => view.updateState(dispatchLocal(view.state, tr, io)),
    attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Document body', spellcheck: 'true' },
  })
  const unsubscribe = replicas.subscribe(() => {
    const doc = read()
    // Board drags and edits to other docs also notify; only a new version of this doc matters.
    if (writing || doc === seen) return
    seen = doc
    const tr = remoteTransaction(view.state, doc)
    if (tr) view.dispatch(tr)
  })
  return () => {
    unsubscribe()
    view.destroy()
  }
}
