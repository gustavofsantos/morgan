import type { Diagram, Note } from '@morgan/protocol'

import { ChoicePanel } from './ChoicePanel'
import { CreateDiagram } from './CreateDiagram'
import { fillOf } from './colors'
import { frameOf, legendOf, onScreen, optionsOf, titleOf, usageOf } from './diagram-state'
import { coveredByMenu } from './dom'
import { NotationPanel } from './NotationPanel'
import type { Camera, Choosing, Point, Size, WhiteboardContext, WhiteboardEvent } from './types'

interface Props {
  ctx: WhiteboardContext
  send: (event: WhiteboardEvent) => void
}

interface FramesProps {
  diagrams: Diagram[]
  notes: Record<string, Note>
  onNotation: (diagram: string) => void
}

/** A diagram's frame on the wall: its title and purpose on top, its legend and Notação below. */
function Frame({ diagram, notes, onNotation }: { diagram: Diagram } & Omit<FramesProps, 'diagrams'>) {
  const legend = legendOf(diagram, notes)
  return (
    <section className="frame" aria-label={`Diagrama ${diagram.title}`} data-frame={diagram.id}
      style={{ left: diagram.x, top: diagram.y, width: diagram.w, height: diagram.h }}>
      <header className="frame-head" data-frame-move={diagram.id} title="Arraste para mover o diagrama">
        <h2>{diagram.title}</h2>
        {diagram.purpose === '' ? null : <p>{diagram.purpose}</p>}
      </header>
      <footer className="frame-foot">
        <ul className="legend" aria-label="Legenda">
          {legend.map((item) => (
            <li key={item.id}><i style={{ background: fillOf(item.color) }} aria-hidden="true" />{item.name} <span>{item.count}</span></li>
          ))}
        </ul>
        <button type="button" className="frame-notation" onClick={() => onNotation(diagram.id)}>Notação</button>
      </footer>
    </section>
  )
}

/** The frames of a board, under its lines and notes. Their bodies let presses pass through to the wall. */
export function Frames({ diagrams, notes, onNotation }: FramesProps) {
  return (
    <>
      {diagrams.map((diagram) => <Frame key={diagram.id} diagram={diagram} notes={notes} onNotation={onNotation} />)}
    </>
  )
}

/** Just right of a note, on the wall: where the panels that ask about it open. */
const beside = (note: Note) => ({ x: note.x + note.w + 12, y: note.y })

/** Where a chooser opens: beside the note it is about, or where a new member is drawn. */
function spot(choosing: Choosing, note: Note | undefined): Point | null {
  if (choosing.kind === 'create') return choosing.at
  return note == null ? null : beside(note)
}

/** Which type a note dropped in a frame takes, or which type a new member gets. */
function Chooser({ ctx, send }: Props) {
  const { choosing } = ctx
  const frame = choosing == null ? undefined : frameOf(ctx.diagrams, choosing.diagram)
  if (choosing == null || frame == null) return null
  const enter = choosing.kind === 'enter'
  const at = spot(choosing, enter ? ctx.notes[choosing.note] : undefined)
  if (at == null) return null
  return (
    <ChoicePanel
      title={enter ? `Entrar em ${frame.title} como` : 'Tipo do novo membro'}
      hint="Setas e Enter"
      empty="Ainda não há tipos. Crie um no painel Notação."
      options={frame.notation.nodeTypes.map((type, index) => ({ id: type.id, label: type.name, on: index === choosing.index }))}
      at={at}
      camera={ctx.camera}
      viewport={ctx.viewport}
      cancel={enter ? 'Deixar fora' : 'Cancelar'}
      onPick={(id) => send({ type: 'pick', id })}
      onCancel={() => send({ type: 'escape' })}
    />
  )
}

/** "Conectar a…": first the target member, then the connection type. */
function Connecting({ ctx, send }: Props) {
  const { connect } = ctx
  const from = connect == null ? undefined : ctx.notes[connect.from]
  if (connect == null || from == null) return null
  const target = connect.to == null ? undefined : ctx.notes[connect.to]
  const title = target == null ? 'Conectar a…' : `Conectar ${titleOf(from)} a ${titleOf(target)} como…`
  const options = optionsOf(ctx).map((option, index) => ({ ...option, on: index === connect.index }))
  const empty = connect.to == null ? 'Não há outro membro neste diagrama.' : 'Este diagrama não tem tipos de conexão.'
  return (
    <ChoicePanel
      title={title}
      hint="Setas e Enter"
      empty={empty}
      options={options}
      at={beside(from)}
      camera={ctx.camera}
      viewport={ctx.viewport}
      cancel="Cancelar"
      onPick={(id) => send({ type: 'pick', id })}
      onCancel={() => send({ type: 'escape' })}
    />
  )
}

/** The removal question is 260 px wide and about 160 px tall; it stays this far from the viewport's edges. */
const QUESTION = { w: 260, h: 160, margin: 16 }

/** Beside its member, kept inside the viewport: a member at an edge still shows its buttons. */
function questionAt(at: Point, camera: Camera, viewport: Size) {
  const { left, top } = onScreen(at, camera)
  const { margin } = QUESTION
  return {
    left: Math.min(Math.max(margin, left), Math.max(margin, viewport.w - QUESTION.w - margin)),
    top: Math.min(Math.max(margin, top), Math.max(margin, viewport.h - QUESTION.h - margin)),
  }
}

/** Rule 7: "Excluir" removes the member and its connections; Cancelar, Esc or a press on the wall keeps it. */
function Removing({ ctx, send }: Props) {
  const note = ctx.confirm == null ? undefined : ctx.notes[ctx.confirm]
  if (note == null) return null
  return (
    <div className="float choice-panel" role="dialog" aria-label="Excluir membro" style={questionAt(beside(note), ctx.camera, ctx.viewport)}>
      <p className="choice-title">Excluir este membro e as conexões dele?</p>
      <div className="choice-foot">
        <span>Enter exclui · Esc cancela</span>
        <div className="choice-buttons">
          <button type="button" className="choice-cancel" onClick={() => send({ type: 'escape' })}>Cancelar</button>
          <button type="button" className="choice-danger" onClick={() => send({ type: 'confirmRemove' })}>Excluir</button>
        </div>
      </div>
    </div>
  )
}

/** The notation of the diagram whose panel is open, if it still exists. */
function Notation({ ctx, send }: Props) {
  const diagram = frameOf(ctx.diagrams, ctx.notation)
  if (diagram == null) return null
  return (
    <NotationPanel
      diagram={diagram}
      usage={usageOf(diagram, ctx.notes)}
      onChange={(change) => send({ type: 'notationChange', diagram: diagram.id, change })}
      onRename={(title) => send({ type: 'renameDiagram', diagram: diagram.id, title })}
      onClose={() => send({ type: 'notation', diagram: null })}
    />
  )
}

/** The form that makes a new diagram, while it is open. */
function Creation({ ctx, send }: Props) {
  if (ctx.creating == null) return null
  return (
    <CreateDiagram form={ctx.creating} onChange={(patch) => send({ type: 'editDiagramForm', patch })}
      onSubmit={() => send({ type: 'createDiagram', covered: coveredByMenu() })} onCancel={() => send({ type: 'cancelDiagram' })} />
  )
}

/** The floating panels of the diagrams: the form for a new one, the chooser, the connection panel, the removal question and the notation panel. */
export function DiagramPanels(props: Props) {
  return (
    <>
      <Creation {...props} />
      <Chooser {...props} />
      <Connecting {...props} />
      <Removing {...props} />
      <Notation {...props} />
    </>
  )
}

