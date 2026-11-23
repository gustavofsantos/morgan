// Board text edited in place (#157), as spike #139 measured it: a ProseMirror editor mounted over the
// item at its world size, scaled with the view, so every glyph sits where the canvas drew it (the canvas
// stops drawing the item meanwhile, render/paintText.ts). It opens when the selection machine's
// `editingId` names a text item: new text starts in it; Enter, a double-click or "Edit text" opens it.
// Escape or a press elsewhere saves the words, size and alignment as one batch; empty text is removed.
import { useActorRef, useSelector } from '@xstate/react'
import { EditorState, Selection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { useCallback, useState, useSyncExternalStore } from 'react'
import type { ActorRefFrom } from 'xstate'
import { archive, setTextContent } from './boardEdits'
import type { Machines } from './gestures'
import type { BoardText } from './model'
import { isEmpty, TEXT_LINE_HEIGHT } from './text/blocks'
import { blocksOfDoc, docOf } from './text/editorSchema'
import { textEditorPlugins } from './text/editorPlugins'
import { textEditMachine } from './text/textEditMachine'

type Edit = ActorRefFrom<typeof textEditMachine>

/** Saves the edit once: the words with the size and alignment, or removes the item when it is empty. */
function save(view: EditorView, at: { text: BoardText; edit: Edit; machines: Machines }) {
  const { text, edit, machines } = at
  if (edit.getSnapshot().context.finished) return
  edit.send({ type: 'FINISH' })
  const blocks = blocksOfDoc(view.state.doc)
  const { size, align } = edit.getSnapshot().context
  if (isEmpty(blocks)) archive(machines.board, [text.id], [])
  else setTextContent(machines.board, text.id, { blocks, size, align })
  machines.selection.send({ type: 'FINISH_EDIT' })
}

function TextInput(props: { text: BoardText; machines: Machines }) {
  // The item and machines as the edit began: a board change meanwhile (a peer's, an agent's) must not
  // remount the editor, which would end the edit.
  const [{ text, machines }] = useState(props)
  const edit = useActorRef(textEditMachine, { input: { size: text.size, align: text.align } })
  const { size, align } = useSelector(edit, ({ context }) => context)
  // Mounted once per edit: ProseMirror owns this element's content until it is destroyed.
  const mount = useCallback((element: HTMLDivElement | null) => {
    if (!element) return undefined
    let view: EditorView | null = null
    const finish = () => view && save(view, { text, edit, machines })
    const plugins = textEditorPlugins({ stepSize: (up) => edit.send({ type: 'STEP_SIZE', up }), align: (to) => edit.send({ type: 'ALIGN', align: to }), finish })
    view = new EditorView(element, {
      state: EditorState.create({ doc: docOf(text.blocks), plugins }),
      attributes: { class: 'board-text', 'aria-label': 'Board text', role: 'textbox', 'aria-multiline': 'true' },
      // A window.prompt (⌘K) takes focus for a moment: save only if focus does not come back.
      handleDOMEvents: { blur: () => void setTimeout(() => view?.hasFocus() || finish(), 0) },
    })
    view.focus()
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)))
    return () => {
      finish()
      view?.destroy()
      view = null
    }
  }, [text, edit, machines])
  const width = props.text.wrap ? `${props.text.w}px` : 'max-content'
  return <div ref={mount} className="board-text-edit__body" style={{ fontSize: size, lineHeight: TEXT_LINE_HEIGHT, textAlign: align, width }} />
}

export function BoardTextEditor({ machines }: { machines: Machines }) {
  const { actor, selection, board } = machines
  const editingId = useSelector(selection, ({ context }) => context.editingId)
  const view = useSelector(actor, ({ context }) => context.view)
  const { texts } = useSyncExternalStore(board.view.subscribe, board.view.getSnapshot)
  const text = editingId ? texts.find((item) => item.id === editingId) : undefined
  if (!text) return null
  const style = { left: view.x + text.x * view.scale, top: view.y + text.y * view.scale, transform: `scale(${view.scale})` }
  return (
    <div className="board-text-edit" style={style} data-board-chrome>
      <TextInput key={text.id} text={text} machines={machines} />
    </div>
  )
}
