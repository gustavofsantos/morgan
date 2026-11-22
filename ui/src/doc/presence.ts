import { Plugin, PluginKey } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { publishPresence, readPresence, type DocPresence } from '../board/core'
import { activeWriters, type ActiveWriter } from '../session/changesCore'
import { agentBlockDecorations } from './agentBlocks'
import { uuidv7 } from '../board/uuid'
import { coreAvailable } from '../transport'

/** What the editor draws besides its own caret: other writers' cursors, and the blocks agents are writing to. */
type PresenceState = { peers: DocPresence[]; writers: ActiveWriter[] }
const presenceKey = new PluginKey<PresenceState>('morgan-presence')
let sessionId: string | undefined

function writerSession(): string {
  if (sessionId) return sessionId
  sessionId = window.sessionStorage.getItem('morgan-writer-session') ?? uuidv7()
  window.sessionStorage.setItem('morgan-writer-session', sessionId)
  return sessionId
}

/** A presence update is a view decoration and never enters document history. */
export function presencePlugin(): Plugin<PresenceState> {
  return new Plugin<PresenceState>({
    key: presenceKey,
    state: {
      init: () => ({ peers: [], writers: [] }),
      apply: (transaction, current) => (transaction.getMeta(presenceKey) as PresenceState | undefined) ?? current,
    },
    props: {
      decorations(state) {
        const { peers: cursors = [], writers = [] } = presenceKey.getState(state) ?? {}
        if (!cursors.length && !writers.length) return null
        const decorations: Decoration[] = agentBlockDecorations(state.doc, writers)
        state.doc.forEach((node, offset) => {
          if (!node.isTextblock) return
          for (const cursor of cursors) {
            if (cursor.block_id !== node.attrs.id) continue
            const codePoints = Array.from(node.textContent)
            const anchor = offset + 1 + codePoints.slice(0, cursor.anchor).join('').length
            const head = offset + 1 + codePoints.slice(0, cursor.head).join('').length
            if (anchor !== head) decorations.push(Decoration.inline(Math.min(anchor, head), Math.max(anchor, head), { class: 'pm-peer-selection' }))
            decorations.push(Decoration.widget(head, () => {
              const marker = document.createElement('span')
              marker.className = 'pm-peer-cursor'
              marker.setAttribute('aria-label', `${cursor.writer_name} editing`)
              marker.dataset.writer = cursor.writer_name
              return marker
            }, { key: JSON.stringify([cursor.session_id, cursor.writer_name]), side: -1 }))
          }
        })
        return DecorationSet.create(state.doc, decorations)
      },
    },
  })
}

/** The editor's lifecycle actor starts and stops the heartbeat with its view. */
export function bindPresence(view: EditorView, docId: string): () => void {
  if (!coreAvailable()) return () => undefined
  const id = writerSession()
  let stopped = false
  let pending = false
  let last = ''
  const heartbeat = async () => {
    if (pending || stopped) return
    pending = true
    try {
      const { $anchor, $head } = view.state.selection
      const blockId: unknown = $anchor.parent.attrs.id
      if (view.hasFocus() && typeof blockId === 'string' && $anchor.sameParent($head) && $anchor.parent.isTextblock) {
        const text = $anchor.parent.textContent
        await publishPresence(docId, {
          session_id: id,
          writer_name: 'Local editor',
          block_id: blockId,
          anchor: Array.from(text.slice(0, $anchor.parentOffset)).length,
          head: Array.from(text.slice(0, $head.parentOffset)).length,
        })
      }
      const peers = (await readPresence(docId)).filter((cursor) => cursor.session_id !== id)
      const writers = (await activeWriters()).filter((writer) => writer.doc_id === docId)
      const seen = JSON.stringify([peers, writers])
      if (!stopped && seen !== last) {
        last = seen
        view.dispatch(view.state.tr.setMeta(presenceKey, { peers, writers }).setMeta('addToHistory', false))
      }
    } catch {
      // A newly created document may not have reached the store yet. Retry on the next heartbeat.
    } finally {
      pending = false
    }
  }
  void heartbeat()
  const timer = window.setInterval(() => { void heartbeat() }, 1000)
  return () => { stopped = true; window.clearInterval(timer) }
}
