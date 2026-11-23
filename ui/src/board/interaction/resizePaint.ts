// A resize in progress on mounted components (#152, #158): the canvas reads the scene's preview, but a
// DOM component shows its previewed box through CSS variables on its element (NodeView.tsx). The
// painter sets them for every resized item each frame and clears them when the gesture ends.
import type { ResizedBox } from '../selection'

const SIDES = ['x', 'y', 'w', 'h'] as const

function paintBox(node: HTMLElement | null, box: ResizedBox) {
  for (const side of SIDES) node?.style.setProperty(`--node-preview-${side}`, `${box[side]}px`)
}

function clearBox(node: HTMLElement | null) {
  for (const side of SIDES) node?.style.removeProperty(`--node-preview-${side}`)
}

const sameItems = (a: readonly ResizedBox[] | null, b: readonly ResizedBox[] | null) =>
  a !== null && b !== null && a.length === b.length && a.every((box, i) => box.id === b[i].id)

/** Returns the painter: call it with the selection's resize preview on every paint. */
export function resizePainter(world: HTMLElement): (resize: readonly ResizedBox[] | null) => void {
  let painted: readonly ResizedBox[] | null = null
  let nodes: (HTMLElement | null)[] = []
  return (resize) => {
    if (resize === painted) return
    if (!sameItems(painted, resize)) {
      for (const node of nodes) clearBox(node)
      nodes = resize?.map((box) => world.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(box.id)}"]`)) ?? []
    }
    painted = resize
    resize?.forEach((box, i) => paintBox(nodes[i], box))
  }
}
