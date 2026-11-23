// The Connection tool (#156): presses become connector drags, pointer points become ends. No DOM:
// the board is a scene store with two items of the Summer sale launch board.
import { describe, expect, it } from 'vitest'
import { createActor } from 'xstate'
import { createBoardView } from '../boardView'
import { connectionsMachine, type Emitted } from '../connections'
import type { OpenBoard } from '../openBoard'
import type { Hit } from '../render/hit'
import { createSceneStore } from '../scene/store'
import { selectionMachine } from '../selection'
import { viewportMachine, type Tool } from '../viewport'
import { connectorTool } from './connectorTool'
import { NO_KEYS, type ToolPoint } from './contract'

function launchBoard(): OpenBoard {
  const scene = createSceneStore({ write: () => new Promise(() => undefined) })
  scene.load({
    b1: { type: 'board', title: 'Summer sale launch' },
    n1: { type: 'node', kind: 'doc', content_id: 'c-checklist', x: 0, y: 0, w: 200, h: 100, mode: 'minimized', z: 'a0' },
    s1: { type: 'shape', shape: 'diamond', x: 400, y: 0, w: 160, h: 120, z: 'a1', text: 'Paid?' },
    e1: { type: 'connector', from: { id: 'n1' }, to: { id: 's1' }, routing: 'elbow', label: 'pay' },
  }, 0)
  return { id: 'b1', scene, view: createBoardView(scene, 'b1') } as unknown as OpenBoard
}

const at = (x: number, y: number): ToolPoint => ({ screen: { x, y }, world: { x, y } })

function setup(tool: Tool) {
  const viewport = createActor(viewportMachine, { input: { view: { x: 0, y: 0, scale: 1 } } }).start()
  viewport.send({ type: 'SELECT_TOOL', tool })
  const selection = createActor(selectionMachine).start()
  const connections = createActor(connectionsMachine).start()
  const written: Emitted[] = []
  connections.on('createConnection', (event) => written.push(event))
  connections.on('updateConnector', (event) => written.push(event))
  const actor = createActor(connectorTool, { input: { connections, selection, viewport, board: launchBoard() } }).start()
  const drag = (hit: Hit, from: ToolPoint, to: ToolPoint) => {
    actor.send({ type: 'tool.down', at: from, hit, keys: NO_KEYS })
    actor.send({ type: 'tool.move', at: to, keys: NO_KEYS })
    actor.send({ type: 'tool.up', at: to, hit: { kind: 'canvas' }, keys: NO_KEYS })
  }
  return { actor, connections, written, drag }
}

describe('Connection tool (#156)', () => {
  it('draws from an item to the nearest side of the item under the release', () => {
    const { written, drag } = setup('connection')
    drag({ kind: 'node', id: 'n1' }, at(100, 50), at(415, 60))
    expect(written).toEqual([{ type: 'createConnection', from: { id: 'n1' }, to: { id: 's1', anchor: 'left' } }])
  })

  it('leaves a free end on empty canvas, and starts free from empty canvas', () => {
    const { written, drag } = setup('connection')
    drag({ kind: 'node', id: 'n1' }, at(100, 50), at(250.4, 400.6))
    drag({ kind: 'canvas' }, at(-300, -300), at(20, 50))
    expect(written).toEqual([
      { type: 'createConnection', from: { id: 'n1' }, to: { x: 250, y: 401 } },
      { type: 'createConnection', from: { x: -300, y: -300 }, to: { id: 'n1', anchor: 'left' } },
    ])
  })

  it('starts from a Pointer anchor dot, shows the draft and the drop target while dragging', () => {
    const { actor, connections, written } = setup('pointer')
    actor.send({ type: 'tool.down', at: at(214, 50), hit: { kind: 'anchor', id: 'n1', side: 'right' }, keys: NO_KEYS })
    actor.send({ type: 'tool.move', at: at(215, 50), keys: NO_KEYS })
    expect(connections.getSnapshot().context.drag).toMatchObject({ kind: 'new', moved: false })
    actor.send({ type: 'tool.move', at: at(480, 10), keys: NO_KEYS })
    expect(connections.getSnapshot().context.drag).toMatchObject({ kind: 'new', target: 's1', to: { id: 's1', anchor: 'top' } })
    actor.send({ type: 'tool.up', at: at(480, 10), hit: { kind: 'canvas' }, keys: NO_KEYS })
    expect(written).toEqual([{ type: 'createConnection', from: { id: 'n1', anchor: 'right' }, to: { id: 's1', anchor: 'top' } }])
  })

  it('a click without a drag writes nothing; a cancel drops the draft', () => {
    const { actor, connections, written } = setup('connection')
    actor.send({ type: 'tool.down', at: at(100, 50), hit: { kind: 'node', id: 'n1' }, keys: NO_KEYS })
    actor.send({ type: 'tool.move', at: at(101, 50), keys: NO_KEYS })
    actor.send({ type: 'tool.up', at: at(101, 50), hit: { kind: 'canvas' }, keys: NO_KEYS })
    actor.send({ type: 'tool.down', at: at(100, 50), hit: { kind: 'node', id: 'n1' }, keys: NO_KEYS })
    actor.send({ type: 'tool.move', at: at(300, 300), keys: NO_KEYS })
    actor.send({ type: 'tool.cancel' })
    expect(connections.getSnapshot().context.drag).toBeNull()
    expect(written).toEqual([])
  })

  it('drags a selected connector’s end, elbow and label', () => {
    const { written, drag } = setup('pointer')
    drag({ kind: 'connector', id: 'e1', part: 'to' }, at(400, 60), at(900, 900))
    drag({ kind: 'connector', id: 'e1', part: 'bend' }, at(300, 50), at(330, 80))
    drag({ kind: 'connector', id: 'e1', part: 'label' }, at(300, 50), at(210, 50))
    expect(written).toEqual([
      { type: 'updateConnector', id: 'e1', set: { to: { x: 900, y: 900 } } },
      { type: 'updateConnector', id: 'e1', set: { bend: 30 } },
      { type: 'updateConnector', id: 'e1', set: { label_at: expect.any(Number) } },
    ])
    const label = written[2]
    expect(label.type === 'updateConnector' && Number(label.set.label_at)).toBeLessThan(0.2)
  })

  it('ignores presses that start nothing', () => {
    const { written, drag } = setup('pointer')
    drag({ kind: 'node', id: 'n1' }, at(100, 50), at(470, 60))
    drag({ kind: 'connector', id: 'missing', part: 'to' }, at(0, 0), at(50, 50))
    drag({ kind: 'edge', id: 'e1' }, at(0, 0), at(50, 50))
    expect(written).toEqual([])
  })
})
